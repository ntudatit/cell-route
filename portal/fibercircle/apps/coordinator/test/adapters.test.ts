import { Buffer } from "node:buffer";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import { ccc } from "@ckb-ccc/shell";
import { afterEach, expect, it, vi } from "vitest";
import {
  circleIndexer,
  decodeCircleCell,
  reconcile,
  walletVerifier,
} from "../src/chain.js";
import { fiberInvoiceVerifier } from "../src/invoice.js";
import { ckbAsset, type Circle } from "../src/model.js";
import { applyEvent } from "@fibercircle/rules";

const url = "http://127.0.0.1:18114";
const hex = (byte: number) => ccc.hexFrom(Buffer.alloc(32, byte));

afterEach(() => vi.unstubAllGlobals());

it("binds production CCC native and JoyID signatures to the actual Testnet lock", async () => {
  const owner = ccc.ClientPublicTestnet.open({ urls: [url] });
  try {
    const verifier = walletVerifier(owner.value);
    const message = "Disposable Phase 04 authentication fixture";
    const a = new ccc.SignerCkbPrivateKey(owner.value, randomBytes(32));
    const b = new ccc.SignerCkbPrivateKey(owner.value, randomBytes(32));
    const walletA = (await verifier.resolve(await a.getRecommendedAddress()))!;
    const walletB = (await verifier.resolve(await b.getRecommendedAddress()))!;
    const signature = await a.signMessage(message);
    expect(await verifier.verify(message, signature, walletA)).toBe(true);
    expect(await verifier.verify(message, signature, walletB)).toBe(false);

    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const { x, y } = pair.publicKey.export({ format: "jwk" });
    const key = Buffer.concat([
      Buffer.from(x!, "base64url"),
      Buffer.from(y!, "base64url"),
    ]).toString("hex");
    const args = "0x0001" + ccc.hashCkb("0x" + key).slice(2, 42);
    const script = await ccc.Script.fromKnownScript(
      owner.value,
      ccc.KnownScript.JoyId,
      args,
    );
    const joy = (await verifier.resolve(
      ccc.Address.fromScript(script, owner.value).toString(),
    ))!;
    const authData = Buffer.alloc(37);
    const clientData = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: Buffer.from(message).toString("base64url"),
        origin: "https://testnet.joyid.dev",
      }),
    );
    const base = Buffer.concat([
      authData,
      createHash("sha256").update(clientData).digest(),
    ]);
    const passkey = {
      signType: "JoyId",
      identity: JSON.stringify({ publicKey: key, keyType: "main_key" }),
      signature: JSON.stringify({
        signature: sign("sha256", base, pair.privateKey).toString("base64url"),
        alg: -7,
        message: Buffer.concat([authData, clientData]).toString("base64url"),
      }),
    };
    expect(await verifier.verify(message, passkey, joy)).toBe(true);
    expect(await verifier.verify("Wrong challenge", passkey, joy)).toBe(false);
    expect(await verifier.verify(message, passkey, walletA)).toBe(false);
  } finally {
    await owner.dispose();
  }
});

it("checks the Fiber v0.10.1 parse response before relaying Testnet invoices", async () => {
  const encoded = "fibt1invoicefixture";
  const payee = "02" + hex(5).slice(2);
  const hash = hex(6);
  const rpc = {
    currency: "Fibt",
    signature: "signed-fixture",
    amount: "0x14",
    data: {
      timestamp: "0x2710",
      payment_hash: hash,
      attrs: [{ payee_public_key: payee }, { expiry_time: "0xa" }],
    },
  };
  const fetcher = vi.fn(async () =>
    Response.json({ result: { invoice: rpc } }),
  );
  vi.stubGlobal("fetch", fetcher);
  const verifier = fiberInvoiceVerifier(url);
  const input = { memberIndex: 2, invoice: encoded, hash };
  const terms = { amount: 20n, asset: ckbAsset, payee, deadline: 20 };
  await expect(verifier(input, terms)).resolves.toBeUndefined();
  expect(fetcher).toHaveBeenCalledWith(
    url,
    expect.objectContaining({
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "parse_invoice",
        params: [{ invoice: encoded }],
      }),
    }),
  );
  await expect(
    verifier(input, { ...terms, payee: "03" + payee.slice(2) }),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    verifier(input, { ...terms, asset: hex(7) }),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    verifier(input, { ...terms, deadline: 21 }),
  ).rejects.toMatchObject({ status: 400 });
  rpc.currency = "Fibb";
  await expect(verifier(input, terms)).rejects.toMatchObject({ status: 400 });
});

function formingCell(poolAmount: bigint) {
  // Phase 03 Circle v1 fixture with no members, payments or defaults.
  const rules = Buffer.alloc(215);
  Buffer.alloc(32, 1).copy(rules, 0);
  Buffer.alloc(32, 2).copy(rules, 32);
  Buffer.alloc(32, 3).copy(rules, 64);
  rules[128] = 5;
  rules.writeBigUInt64LE(20n, 129);
  rules.writeBigUInt64LE(40n, 145);
  rules.writeBigUInt64LE(12n, 177);
  rules.writeBigUInt64LE(10n, 185);
  rules.writeBigUInt64LE(3n, 193);
  rules.writeBigUInt64LE(100_000_000n, 201);
  rules.writeUInt16LE(1000, 209);
  rules.writeUInt16LE(5000, 211);
  rules.writeUInt16LE(2000, 213);
  const round = Buffer.alloc(14);
  round[0] = 1;
  round[3] = round[12] = 255;
  const bond = Buffer.alloc(16);
  bond.writeBigUInt64LE(100n);
  const pool = Buffer.alloc(16);
  pool.writeBigUInt64LE(poolAmount);
  const fields = [
    Buffer.of(1),
    rules,
    round,
    bond,
    pool,
    Buffer.alloc(4),
    Buffer.alloc(4),
    Buffer.alloc(4),
    Buffer.of(5, 0, 0, 0, 0, 1, 2, 3, 4),
  ];
  const header = Buffer.alloc(40);
  let offset = header.length;
  for (const [index, field] of fields.entries()) {
    header.writeUInt32LE(offset, (index + 1) * 4);
    offset += field.length;
  }
  header.writeUInt32LE(offset);
  return ccc.hexFrom(Buffer.concat([header, ...fields]));
}

it("reads the exact live circle type through the CCC indexer and surfaces divergence", async () => {
  const codeHash = hex(8);
  const circleId = hex(1);
  const scripts = {
    code_hash: codeHash,
    hash_type: "type",
    args: `0x00${circleId.slice(2)}`,
  };
  let data = formingCell(1n);
  const getCells = vi.fn(async (_url: unknown, options: RequestInit) => {
    const request = JSON.parse(String(options.body));
    expect(request.method).toBe("get_cells");
    expect(request.params[0]).toMatchObject({
      script: scripts,
      script_type: "type",
      script_search_mode: "exact",
      with_data: true,
    });
    return Response.json({
      jsonrpc: "2.0",
      id: request.id,
      result: {
        last_cursor: "0x00",
        objects: [
          {
            block_number: "0x1",
            tx_index: "0x0",
            output: { capacity: "0x174876e800", type: scripts, lock: scripts },
            out_point: { index: "0x0", tx_hash: hex(9) },
            output_data: data,
          },
        ],
      },
    });
  });
  vi.stubGlobal("fetch", getCells);
  const client = ccc.ClientPublicTestnet.open({ urls: [url] });
  try {
    const indexed = circleIndexer(client.value, codeHash);
    const params = {
      n: 5,
      contribution: 20n,
      baseDeposit: 40n,
      commission: 0n,
      window: 10n,
      challengeWindow: 3n,
      feeRateBp: 1000,
      lpShareBp: 2000,
      depositShareBp: 5000,
    };
    const state = await applyEvent(null, {
      type: "create",
      params,
      bond: 100n,
      organiserBalance: 100n,
      members: Array.from({ length: 5 }, () => ({
        balance: 1000n,
        vouched: false,
      })),
      fallbackOrder: [0, 1, 2, 3, 4],
    });
    const circle: Circle = {
      id: "fixture",
      name: "Test",
      revision: 1,
      state,
      usedInvoiceHashes: [],
      round: null,
      organiser: { address: "test", lockHash: hex(2) },
      liquidityProvider: hex(3),
      asset: ckbAsset,
      chainId: circleId,
      period: 12,
      requestWindow: 2,
      applicants: [],
      invite: null,
      nextRequestsAt: null,
    };
    expect(await reconcile(circle)).toEqual({
      status: "pending",
      differences: [],
    });
    expect(await reconcile(circle, indexed)).toMatchObject({
      status: "mismatch",
      differences: ["pool"],
      state: { pool: "1" },
      outPoint: { txHash: hex(9), index: "0" },
    });
    data = formingCell(0n);
    expect(await reconcile(circle, indexed)).toMatchObject({
      status: "matched",
      differences: [],
    });
    const inner = Buffer.from(data.slice(2), "hex");
    const header = Buffer.alloc(12);
    header.writeUInt32LE(12 + inner.length + 96, 0);
    header.writeUInt32LE(12, 4);
    header.writeUInt32LE(12 + inner.length, 8);
    const anchor = Buffer.from(
      hex(22).slice(2) + ckbAsset.repeat(2).replaceAll("0x", ""),
      "hex",
    );
    data = `0x${Buffer.concat([header, inner, anchor]).toString("hex")}`;
    expect(await reconcile(circle, indexed)).toMatchObject({
      status: "matched",
      state: {
        draw: { commitment: hex(22), seed: ckbAsset, transcript: ckbAsset },
      },
    });
    expect(() => decodeCircleCell("0x04000000")).toThrow(
      "Invalid circle table",
    );
  } finally {
    await client.dispose();
  }
});
