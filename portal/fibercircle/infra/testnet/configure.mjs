import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const deployment = JSON.parse(
  readFileSync(join(root, "deployments/testnet.json"), "utf8"),
);
const genesis =
  "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const origin = process.env.PORTAL_ORIGIN || "https://cellroute.vercel.app";
const host = process.env.FIBERCIRCLE_TESTNET_HOST;
assert(
  host && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host),
  "Set FIBERCIRCLE_TESTNET_HOST to the public DNS hostname",
);
assert(
  new URL(origin).origin === origin && origin.startsWith("https://"),
  "Set PORTAL_ORIGIN to an HTTPS origin without a path",
);
assert(
  deployment.network === "pudge-testnet" && deployment.hashType === "type",
);
assert(
  [deployment.txHash, deployment.codeHash].every((h) =>
    /^0x[a-f0-9]{64}$/.test(h),
  ),
);
assert(
  Number.isSafeInteger(deployment.outputIndex) && deployment.outputIndex >= 0,
);

const directory = join(root, "data", "hosting");
const save = (name, values) => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, name),
    Object.entries(values)
      .map(([key, value]) => key + "=" + value + "\n")
      .join(""),
    { mode: 0o600 },
  );
  console.log("Wrote", name);
};
const managed = process.argv.includes("--managed");
if (managed || process.argv.includes("--check")) {
  const base = "https://" + host;
  const get = async (path) => {
    const r = await fetch(base + path, {
      headers: { Origin: origin },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    assert(
      r.ok && r.headers.get("content-type")?.includes("application/json"),
      path + " must return JSON",
    );
    assert.equal(r.headers.get("access-control-allow-origin"), origin);
    return r.json();
  };
  const health = await get("/health");
  assert(health.ok && health.network === "testnet");
  assert(Array.isArray((await get("/v1/public-circles")).items));
  const preflight = await fetch(base + "/v1/auth/challenge", {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,authorization",
    },
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  if (managed) {
    save("portal.env", {
      VITE_CKB_NETWORK: "testnet",
      VITE_COORDINATOR_URL: base,
      VITE_CKB_CIRCLE_CODE_HASH: deployment.codeHash,
      VITE_CIRCLE_TX_HASH: deployment.txHash,
      VITE_CIRCLE_OUTPUT_INDEX: deployment.outputIndex,
    });
    console.log(
      "Testnet API, CORS and directory verified. Leave both VITE_FIBER_HUB overrides unset for Bracer.",
    );
    process.exit(0);
  }
  await new Promise((resolve, reject) => {
    const socket = new WebSocket("wss://" + host + "/");
    const timer = setTimeout(() => {
      socket.close();
      reject(Error("WSS timeout"));
    }, 10000);
    socket.onopen = () => {
      clearTimeout(timer);
      socket.close();
      resolve();
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(Error("WSS handshake failed"));
    };
  });
  console.log("Public Testnet API, directory, CORS and WSS handshake passed.");
} else {
  const rpc = async (method) => {
    const r = await fetch("http://127.0.0.1:8227/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: method === "list_channels" ? [{}] : [],
      }),
      signal: AbortSignal.timeout(5000),
    });
    return (await r.json()).result;
  };
  const info = await rpc("node_info");
  assert.equal(info.chain_hash, genesis, "Expected Pudge Testnet");
  const peer = info.addresses
    .find((a) => a.startsWith("/ip4/127.0.0.1/tcp/8229/ws/p2p/"))
    ?.split("/")
    .at(-1);
  assert(
    peer && /^[a-zA-Z0-9]+$/.test(peer),
    "Missing loopback WS listener on port 8229",
  );
  assert(/^(?:0x)?0[23][a-f0-9]{64}$/i.test(info.pubkey));
  const { channels } = await rpc("list_channels");
  console.log(
    "Ready CKB channels",
    channels.filter(
      (c) =>
        c.enabled &&
        !c.funding_udt_type_script &&
        c.state.state_name === "ChannelReady",
    ).length,
  );
  save("server.env", {
    FIBERCIRCLE_TESTNET_HOST: host,
    COORDINATOR_WEB_ORIGIN: origin,
    CKB_CIRCLE_CODE_HASH: deployment.codeHash,
  });
  save("portal.env", {
    VITE_CKB_NETWORK: "testnet",
    VITE_COORDINATOR_URL: "https://" + host,
    VITE_FIBER_HUB_MULTIADDR: "/dns4/" + host + "/tcp/443/wss/p2p/" + peer,
    VITE_FIBER_HUB_PUBKEY: info.pubkey,
    VITE_CKB_CIRCLE_CODE_HASH: deployment.codeHash,
    VITE_CIRCLE_TX_HASH: deployment.txHash,
    VITE_CIRCLE_OUTPUT_INDEX: deployment.outputIndex,
  });
}
