// Read-only verification with the original two Testnet nodes. Never pays an invoice.
import assert from "node:assert/strict";
import { rpc } from "./spikes/fiber/rpc.mjs";
import { fiberInvoiceVerifier } from "./apps/coordinator/dist/invoice.js";
import receipt from "./deployments/public-router.json" with { type: "json" };
import routers from "./apps/web/src/routers.json" with { type: "json" };
const peer = routers.find((r) => r.name === receipt.router);
const payer = "http://127.0.0.1:18247";
const recipient = "http://127.0.0.1:18237";
const hash = receipt.paymentHash;
const input = [{ payment_hash: hash }];
const invoice = await rpc(recipient, "get_invoice", input);
const payment = await rpc(payer, "get_payment", input);
assert.equal(invoice.status, "Paid");
assert.equal(payment.status, "Success");
assert.equal(BigInt(payment.fee), BigInt(receipt.fee));
for (const [url, outpoint] of [
  [payer, receipt.senderChannel],
  [recipient, receipt.receiverChannel],
]) {
  const { channels } = await rpc(url, "list_channels", [
    { include_closed: true },
  ]);
  assert(
    channels.some(
      (c) => c.channel_outpoint === outpoint && c.pubkey === peer.pubkey,
    ),
  );
}
const binary =
  process.env.FIBER_INVOICE_BINARY ||
  "./infra/invoice/target/debug/circle-invoice" +
    (process.platform === "win32" ? ".exe" : "");
const verify = fiberInvoiceVerifier(undefined, binary);
const item = { invoice: invoice.invoice_address, hash, memberIndex: 1 };
const terms = {
  payee: (await rpc(recipient, "node_info")).pubkey,
  asset: "0x" + "00".repeat(32),
  deadline: Number(BigInt(invoice.invoice.data.timestamp) / 1000n) + 3600,
  amount: BigInt(receipt.amount),
};
await verify(item, terms);
await assert.rejects(
  verify({ ...item, invoice: item.invoice.slice(0, -1) + "!" }, terms),
  { status: 400 },
);
await assert.rejects(verify(item, { ...terms, amount: 1n }), { status: 400 });
await assert.rejects(verify(item, { ...terms, payee: peer.pubkey }), {
  status: 400,
});
console.log(
  "Verified signed Testnet invoice, both Bracer channels, sender Success, recipient Paid and fee. Balance snapshots are historical observations.",
);
