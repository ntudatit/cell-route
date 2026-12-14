import { ccc } from "@ckb-ccc/core";
import { Fiber, randomSecretKey } from "@nervosnetwork/fiber-js";
import { copy, type Locale } from "./i18n";
import { CKB, RUSD, hexBytes, rusdScript } from "./model";
import {
  routingFeeCap,
  type Connection,
  type PaymentCommands,
} from "./payment";
import "./styles.css";

const params = new URLSearchParams(location.hash.slice(1));
const locale: Locale = params.get("locale") === "vi" ? "vi" : "en";
const t = copy[locale];
const id = params.get("id");
const lock = params.get("lock");
const hubAddress = import.meta.env.VITE_FIBER_HUB_MULTIADDR as
  string | undefined;
const hubPublicKey =
  (import.meta.env.VITE_FIBER_HUB_PUBKEY as string | undefined)
    ?.trim()
    .replace(/^0x/, "")
    .toLowerCase() || undefined;
const rpcUrl =
  import.meta.env.VITE_CKB_RPC_URL || "https://testnet.ckbapp.dev/";
const ethereumStyleHex = (bytes: Uint8Array) =>
  "0x" +
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const asHex = (value: bigint): ccc.Hex => `0x${value.toString(16)}`;
function wireHash(hash: string): ccc.Hex {
  if (!/^0x[0-9a-f]{64}$/.test(hash)) throw new Error("Invalid payment hash");
  return `0x${hash.slice(2)}`;
}
const cleanKey = (key: string) => key.replace(/^0x/, "").toLowerCase();
const status = document.querySelector("#runtime-status")!;
const heading = document.querySelector("#runtime-heading")!;
heading.textContent = t.localRuntime;
document.documentElement.lang = locale;
document.title = `${t.localRuntime} · FiberCircle`;
document.querySelector("#runtime-note")!.textContent = t.keepOpen;
status.textContent = t.connecting;

const rusd = {
  code_hash: rusdScript.codeHash,
  hash_type: rusdScript.hashType,
  args: rusdScript.args,
};
function tokenScript(asset: string) {
  if (asset === RUSD) return rusd;
  if (asset === CKB) return undefined;
  throw new Error("Unsupported asset");
}
function walletScript(script: {
  code_hash: string;
  hash_type: string;
  args: string;
}) {
  return ccc.Script.from({
    codeHash: script.code_hash,
    hashType: script.hash_type as ccc.HashType,
    args: script.args,
  });
}
function storageKey(prefix: string, label: string): Uint8Array {
  const name = `${prefix}:${label}`;
  const existing = localStorage.getItem(name);
  if (existing) return hexBytes(existing);
  const key = randomSecretKey();
  localStorage.setItem(name, ethereumStyleHex(key));
  return key;
}

async function runtime(prefix: string, address: string) {
  const node = new Fiber();
  const cfg = node
    .getDefaultConfig("testnet", rpcUrl)
    .replace(
      / {2}bootnode_addrs:\n(?: {4}- [^\n]+\n)+/,
      "  bootnode_addrs: []\n",
    )
    .replace(
      "  announce_listening_addr: true",
      "  announce_listening_addr: false\n  announce_private_addr: true",
    );
  await node.start(
    cfg,
    storageKey(prefix, "node"),
    storageKey(prefix, "funding"),
    undefined,
    "error",
    prefix,
  );
  const transport = address.split("/p2p/")[0];
  const findHub = async () =>
    (await node.listPeers()).peers.find((item) =>
      hubPublicKey
        ? cleanKey(item.pubkey) === hubPublicKey
        : item.address.split("/p2p/")[0] === transport,
    );
  try {
    await node.connectPeer({ address, pubkey: hubPublicKey, save: true });
  } catch (error) {
    if (!(await findHub())) throw error;
  }
  let hub = await findHub();
  for (let attempt = 0; !hub && attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    hub = await findHub();
  }
  if (!hub) throw new Error("Payment hub handshake did not complete");
  const peer = cleanKey(hub.pubkey);
  const client = ccc.ClientPublicTestnet.open({
    urls: [rpcUrl],
    timeout: 7000,
  });
  const info = await node.nodeInfo();
  const publicKey = cleanKey(info.pubkey);
  const fundingAddress = ccc.Address.fromScript(
    walletScript(info.default_funding_lock_script),
    client.value,
  ).toString();
  status.textContent = t.connected;

  const peersFunding = new Set<string>();
  async function connection(asset: string): Promise<Connection> {
    tokenScript(asset);
    const { channels } = await node.listChannels({ pubkey: peer });
    const matching = channels.filter((item) =>
      item.funding_udt_type_script
        ? walletScript(item.funding_udt_type_script).hash() === asset
        : asset === CKB,
    );
    const ready = matching.filter(
      (item) => item.state.state_name === "ChannelReady" && item.enabled,
    );
    if (ready.length) {
      peersFunding.delete(asset);
      return {
        publicKey,
        fundingAddress,
        phase: "ready",
        local: ready
          .reduce((sum, ch) => sum + BigInt(ch.local_balance), 0n)
          .toString(),
        remote: ready
          .reduce((sum, ch) => sum + BigInt(ch.remote_balance), 0n)
          .toString(),
      };
    }
    const opening =
      peersFunding.has(asset) ||
      matching.some(
        (item) =>
          !["Closed", "Abandoned", "Stale"].includes(item.state.state_name),
      );
    return {
      publicKey,
      fundingAddress,
      phase: opening ? "opening" : "connected",
    };
  }

  const secret = (hash: string) => prefix + ":hold:" + hash;
  const refundedKey = (hash: string) => prefix + ":refund:" + hash;
  const actions: {
    [K in keyof PaymentCommands]: (
      input: PaymentCommands[K]["input"],
    ) => Promise<PaymentCommands[K]["output"]>;
  } = {
    status: ({ asset }) => connection(asset),
    async fund({ asset, amount }) {
      const current = await connection(asset);
      if (BigInt(amount) <= 0n)
        throw new Error("Expected a positive funding amount");
      if (current.phase !== "connected") return current;
      peersFunding.add(asset);
      try {
        await node.openChannel({
          pubkey: peer,
          funding_amount: asHex(BigInt(amount)),
          public: true,
          funding_udt_type_script: tokenScript(asset),
        });
      } catch (error) {
        peersFunding.delete(asset);
        throw error;
      }
      return connection(asset);
    },
    async create({ asset, amount, seconds, scope }) {
      const storage = prefix + ":draft:" + scope;
      const prior = localStorage.getItem(storage);
      const now = Math.floor(Date.now() / 1000);
      if (prior) {
        const saved = JSON.parse(prior) as {
          invoice: string;
          hash: string;
          expiry: number;
        };
        if (
          saved.expiry >= now + seconds &&
          localStorage.getItem(secret(saved.hash))
        )
          return { invoice: saved.invoice, hash: saved.hash };
        // A draft that never reached the server may still exist after a page reload.
        const status = (
          await node.getInvoice({ payment_hash: wireHash(saved.hash) })
        ).status;
        if (status === "Received" || status === "Paid")
          throw new Error("Unresolved contribution");
        if (status !== "Cancelled")
          await node.cancelInvoice({ payment_hash: wireHash(saved.hash) });
        localStorage.removeItem(secret(saved.hash));
      }
      const preimage = randomSecretKey();
      const hash = ethereumStyleHex(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", new Uint8Array(preimage)),
        ),
      );
      localStorage.setItem(secret(hash), ethereumStyleHex(preimage));
      // v0.10.1's declaration omits the hash-only overload verified in the Phase 01 browser spike.
      const result = (await node.invokeCommand("new_invoice", [
        {
          currency: "Fibt",
          amount: asHex(BigInt(amount)),
          payment_hash: hash,
          expiry: asHex(BigInt(seconds + 180)),
          hash_algorithm: "sha256",
          udt_type_script: tokenScript(asset),
        },
      ])) as { invoice_address: string };
      const invoice = result.invoice_address;
      localStorage.setItem(
        storage,
        JSON.stringify({ invoice, hash, expiry: now + seconds + 180 }),
      );
      return { invoice, hash };
    },
    async createCommission({ asset, amount }) {
      const result = (await node.invokeCommand("new_invoice", [
        {
          currency: "Fibt",
          amount: asHex(BigInt(amount)),
          expiry: asHex(86_400n),
          udt_type_script: tokenScript(asset),
        },
      ])) as {
        invoice_address: string;
        invoice: { data: { payment_hash: string } };
      };
      return {
        invoice: result.invoice_address,
        hash: result.invoice.data.payment_hash,
        payee: publicKey,
      };
    },
    async pay({ asset, amount, invoice, hash, payee }) {
      const parsed = (await node.invokeCommand("parse_invoice", [
        { invoice },
      ])) as {
        invoice: {
          currency: string;
          amount?: string;
          signature: string | null;
          data: { payment_hash: string; attrs: Record<string, unknown>[] };
        };
      };
      const data = parsed.invoice;
      const attrs = Object.assign({}, ...data.data.attrs) as {
        payee_public_key?: string;
        udt_script?: string;
        fallback_addr?: string;
      };
      const invoiceAsset = attrs.udt_script
        ? ccc.Script.fromBytes(attrs.udt_script).hash()
        : CKB;
      if (
        data.currency !== "Fibt" ||
        !data.signature ||
        data.data.payment_hash !== hash ||
        BigInt(data.amount ?? 0) !== BigInt(amount) ||
        invoiceAsset !== asset ||
        cleanKey(attrs.payee_public_key ?? "") !== cleanKey(payee) ||
        attrs.fallback_addr
      ) {
        throw new Error("Payment terms changed");
      }
      try {
        const prior = await node.getPayment({ payment_hash: wireHash(hash) });
        if (
          prior.status === "Inflight" ||
          prior.status === "Success" ||
          prior.status === "Created"
        )
          return true;
      } catch {
        // A fresh hash has no local payment record.
      }
      const sent = await node.sendPayment({
        invoice,
        max_fee_amount: asHex(routingFeeCap),
      });
      return sent.status !== "Failed" && sent.payment_hash === hash;
    },
    async observe({ hashes }) {
      const results = await Promise.all(
        hashes.map(async (hash) => {
          try {
            return [
              hash,
              (await node.getInvoice({ payment_hash: wireHash(hash) })).status,
            ] as const;
          } catch {
            return null;
          }
        }),
      );
      return Object.fromEntries(results.filter((item) => item !== null));
    },
    async retireCommission({ hash }) {
      const payment_hash = wireHash(hash);
      const { status } = await node.getInvoice({ payment_hash });
      if (status === "Cancelled") return true;
      if (status !== "Expired") return false;
      return (
        (await node.cancelInvoice({ payment_hash })).status === "Cancelled"
      );
    },
    async settle({ hash }) {
      const current = (await node.getInvoice({ payment_hash: wireHash(hash) }))
        .status;
      if (current === "Paid") return true;
      const payment_preimage = localStorage.getItem(secret(hash));
      if (current !== "Received" || !payment_preimage) return false;
      await node.invokeCommand("settle_invoice", [
        { payment_hash: hash, payment_preimage },
      ]);
      const paid =
        (await node.getInvoice({ payment_hash: wireHash(hash) })).status ===
        "Paid";
      if (paid) localStorage.removeItem(secret(hash));
      return paid;
    },
    async refund({ hash, wasHeld }) {
      const current = (await node.getInvoice({ payment_hash: wireHash(hash) }))
        .status;
      if (current === "Paid") return "settled";
      const held =
        wasHeld ||
        current === "Received" ||
        localStorage.getItem(refundedKey(hash)) === "true";
      localStorage.setItem(refundedKey(hash), String(held));
      if (current !== "Cancelled")
        await node.cancelInvoice({ payment_hash: wireHash(hash) });
      if (
        (await node.getInvoice({ payment_hash: wireHash(hash) })).status !==
        "Cancelled"
      )
        throw new Error("Return is pending");
      localStorage.removeItem(secret(hash));
      return held ? "refunded" : "cancelled";
    },
  };
  return actions;
}

async function start() {
  if (
    !crossOriginIsolated ||
    !navigator.locks ||
    !id ||
    !/^[a-f0-9-]{36}$/.test(id) ||
    !lock ||
    !/^0x[0-9a-f]{64}$/.test(lock) ||
    !hubAddress ||
    !/\/(?:ws|wss)\/p2p\//.test(hubAddress) ||
    (hubPublicKey !== undefined &&
      !/^(02|03)[a-f0-9]{64}$/.test(hubPublicKey)) ||
    (import.meta.env.VITE_CKB_NETWORK &&
      import.meta.env.VITE_CKB_NETWORK !== "testnet")
  ) {
    throw new Error("Testnet payment runtime prerequisites missing");
  }
  const prefix = "fibercircle:phase05:testnet:" + lock;
  const channel = new BroadcastChannel("fibercircle-payment:" + id);
  await navigator.locks.request(
    prefix,
    { ifAvailable: true },
    async (exclusive) => {
      if (!exclusive)
        throw new Error("This wallet already has a payment tab open");
      const actions = runtime(prefix, hubAddress);
      const seen = new Map<
        string,
        Promise<{ reply: true; id: string; ok: boolean; result?: unknown }>
      >();
      channel.onmessage = (
        event: MessageEvent<{
          id: string;
          method: keyof PaymentCommands;
          input: never;
          reply?: boolean;
        }>,
      ) => {
        const request = event.data;
        if (!request || request.reply || typeof request.id !== "string") return;
        let answer = seen.get(request.id);
        if (!answer) {
          answer = actions
            .then(async (methods) => {
              if (!Object.hasOwn(methods, request.method))
                throw new Error("Unknown payment method");
              return {
                reply: true as const,
                id: request.id,
                ok: true,
                result: await methods[request.method](request.input),
              };
            })
            .catch(() => ({ reply: true as const, id: request.id, ok: false }));
          seen.set(request.id, answer);
          if (seen.size > 128) seen.delete(seen.keys().next().value!);
        }
        void answer.then((response) => channel.postMessage(response));
      };
      await actions;
      await new Promise<void>((resolve) =>
        window.addEventListener(
          "pagehide",
          () => {
            channel.close();
            resolve();
          },
          { once: true },
        ),
      );
    },
  );
}

void start().catch(() => {
  status.textContent = t.unavailablePayment;
});
