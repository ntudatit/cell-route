import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { randomUUID, randomBytes } from "node:crypto";

const result = await fetch("http://127.0.0.1:18227", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    id: 1,
    jsonrpc: "2.0",
    method: "node_info",
    params: [],
  }),
}).then((r) => r.json());
const hub = result.result;
const addr = hub.addresses.find((a) =>
  a.startsWith("/ip4/127.0.0.1/tcp/18229/ws/p2p/"),
);
if (
  !addr ||
  hub.chain_hash !==
    "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"
)
  throw Error("Pudge loopback hub required");
process.env.VITE_FIBER_HUB_MULTIADDR = addr;
process.env.VITE_FIBER_HUB_PUBKEY = hub.pubkey;
const server = await createServer({
  server: { host: "127.0.0.1", port: 5193, strictPort: true },
  cacheDir: "node_modules/.vite-fiber-check",
});
await server.listen();
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  const id = randomUUID(),
    lock = "0x" + randomBytes(32).toString("hex");
  page.on("pageerror", (e) => console.log(e.message.slice(0, 140)));
  await page.goto(
    "http://127.0.0.1:5193/fibercircle-runtime.html#id=" + id + "&lock=" + lock,
  );
  const ready = () =>
    expect(page.locator("#runtime-status")).toHaveText("Connected", {
      timeout: 45000,
    });
  await ready();
  const call = (method, input) =>
    page.evaluate(
      ({ id, method, input }) =>
        new Promise((resolve, reject) => {
          const channel = new BroadcastChannel("fibercircle-payment:" + id);
          const request = { id: crypto.randomUUID(), method, input };
          const timer = setTimeout(
            () => reject(Error(method + " timeout")),
            15000,
          );
          channel.onmessage = (e) => {
            if (e.data.id !== request.id || !e.data.reply) return;
            clearTimeout(timer);
            channel.close();
            if (e.data.ok) resolve(e.data.result);
            else reject(Error(method + " failed"));
          };
          channel.postMessage(request);
        }),
      { id, method, input },
    );
  const input = {
    asset: "0x" + "0".repeat(64),
    amount: "100000000",
    seconds: 600,
    scope: randomUUID(),
  };
  const { hash } = await call("create", input);
  console.log("Testnet hold invoice created");
  await page.reload();
  await ready();
  expect((await call("create", input)).hash).toBe(hash);
  expect((await call("observe", { hashes: [hash] }))[hash]).toBe("Open");
  expect(await call("refund", { hash, wasHeld: false })).toBe("cancelled");
  expect((await call("observe", { hashes: [hash] }))[hash]).toBe("Cancelled");
  console.log(
    "PASS browser reload, invoice recovery and cancellation without payment",
  );
} finally {
  await browser.close();
  await server.close();
}
