// Run against a loopback Vite server. The key never leaves Chromium.
// Use a synthetic outpoint so the signature cannot spend a live cell.
import { chromium, expect } from "@playwright/test";
const origin = new URL(
  process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:5174",
).origin;
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw Error("Use a loopback Vite dev server");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await page.goto(origin + "/fibercircle/new");
  const signed = await page.evaluate(async () => {
    const { ccc } = await import(
      performance
        .getEntriesByType("resource")
        .find((e) => e.name.includes("/@ckb-ccc_connector-react.js")).name
    );
    const { prepareCircle } =
      await import("/fibercircle/apps/web/src/circle-tx.ts");
    const { makeSample } = await import("/fibercircle/apps/web/src/sample.ts");
    const client = new ccc.ClientPublicTestnet();
    const signer = new ccc.SignerCkbPrivateKey(
      client,
      crypto.getRandomValues(new Uint8Array(32)),
    );
    const wallet = await signer.getRecommendedAddressObj();
    const zero = "0x" + "00".repeat(32);
    const code = ccc.Script.from({
      codeHash: zero,
      hashType: "type",
      args: "0x",
    });
    const funding = ccc.Cell.from({
      outPoint: { txHash: "0x" + "ff".repeat(32), index: 0 },
      cellOutput: { lock: wallet.script, capacity: 500000000000n },
      outputData: "0x",
    });
    client.getHeaderByNumber = async () => ({
      hash: "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
    });
    client.getFeeRate = async () => 1000n;
    client.getCellLive = async () => ({ cellOutput: { type: code } });
    client.getCell = async () => funding;
    signer.findCells = async function* () {
      yield funding;
    };
    const c = await makeSample();
    Object.assign(c, {
      asset: zero,
      roundNumber: 1,
      status: "forming",
      round: null,
      pool: "0",
      applicants: [],
      organiser: { address: wallet.toString(), lockHash: wallet.script.hash() },
    });
    c.params.feeRateBp = 0;
    const { tx } = await prepareCircle(signer, c, "create", {
      txHash: zero,
      index: 0,
      codeHash: code.hash(),
    });
    const unsignedHash = tx.hash();
    const signed = await signer.signOnlyTransaction(tx);
    const lock = signed.getWitnessArgs(0).lock;
    return (
      unsignedHash === signed.hash() &&
      /^0x[a-f0-9]{130}$/.test(lock) &&
      BigInt(lock) !== 0n &&
      signed.outputs.length === 4
    );
  });
  expect(signed).toBe(true);
  console.log(
    "PASS isolated Chrome CKB circle creation and secp256k1 signing, no broadcast",
  );
} finally {
  await browser.close();
}
