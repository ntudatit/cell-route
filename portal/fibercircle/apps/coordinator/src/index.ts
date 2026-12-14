import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ccc } from "@ckb-ccc/shell";
import { circleIndexer, walletVerifier } from "./chain.js";
import { Coordinator } from "./coordinator.js";
import { createCoordinatorServer } from "./http.js";
import { fiberInvoiceVerifier } from "./invoice.js";
import { PostgresStore } from "./postgres.js";
import { Store } from "./store.js";

function httpUrl(value: string): string {
  const url = new URL(value);
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password
  ) {
    throw new Error("Expected an HTTP endpoint without credentials");
  }
  return url.toString();
}

if ((process.env.CKB_NETWORK || "testnet") !== "testnet")
  throw new Error("Coordinator requires Pudge Testnet");
const port = Number(process.env.COORDINATOR_PORT ?? process.env.PORT ?? 8081);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid coordinator port");
const host = process.env.COORDINATOR_HOST || "127.0.0.1";
const origin = new URL(
  httpUrl(process.env.COORDINATOR_WEB_ORIGIN || "http://localhost:5173"),
).origin;
const dbPath = process.env.COORDINATOR_DB_PATH || "./data/coordinator.sqlite";
const codeHash = process.env.CKB_CIRCLE_CODE_HASH || undefined;
if (codeHash && !/^0x[0-9a-f]{64}$/.test(codeHash))
  throw new Error("Expected a deployed Type ID script hash");
const fiberUrl = process.env.FIBER_INVOICE_RPC_URL
  ? httpUrl(process.env.FIBER_INVOICE_RPC_URL)
  : undefined;
const client = ccc.ClientPublicTestnet.open({
  urls: [httpUrl(process.env.CKB_RPC_URL || "https://testnet.ckbapp.dev/")],
  timeout: 5000,
});
if (!process.env.DATABASE_URL && dbPath !== ":memory:")
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
if (process.env.RENDER && !process.env.DATABASE_URL)
  throw Error("DATABASE_URL required on Render");
const store = process.env.DATABASE_URL
  ? await PostgresStore.open(process.env.DATABASE_URL)
  : new Store(dbPath);
const localBinary =
  "./infra/invoice/target/debug/circle-invoice" +
  (process.platform === "win32" ? ".exe" : "");
const binary =
  process.env.FIBER_INVOICE_BINARY ||
  (!fiberUrl && existsSync(localBinary) ? localBinary : undefined);
if (binary && !existsSync(binary))
  throw new Error("Invoice verifier binary missing");
const service = new Coordinator(
  store,
  walletVerifier(client.value),
  fiberInvoiceVerifier(fiberUrl, binary),
  () => Math.floor(Date.now() / 1000),
);
const server = createCoordinatorServer(
  service,
  origin,
  codeHash ? circleIndexer(client.value, codeHash) : undefined,
);

let pendingTick: Promise<void> | undefined;
function tick() {
  pendingTick ??= service
    .tick()
    .catch(() => console.error("Coordinator scheduler tick failed"))
    .finally(() => {
      pendingTick = undefined;
    });
}
const timer = setInterval(tick, process.env.DATABASE_URL ? 5000 : 1000);
server.listen(port, host, () => {
  console.log(`FiberCircle coordinator on ${host}:${port} (Pudge Testnet)`);
  tick();
});

function stop() {
  clearInterval(timer);
  server.close(() => {
    void Promise.resolve(pendingTick).finally(async () => {
      await store.close();
      await client.dispose();
    });
  });
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
