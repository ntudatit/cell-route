// Check a historical receipt offline. No wallet, network access or signing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const file =
  process.argv[2] ??
  new URL("./deployments/browser-cycle.json", import.meta.url);
const receipt = JSON.parse(readFileSync(file, "utf8"));
const unit = 100_000_000n;
const members = [0, 1, 2, 3, 4];
const hashes = new Set();
const balances = members.map(() => 0n);
let fees = 0n;

assert.equal(receipt.network, "CKB Pudge Testnet");
assert.equal(receipt.status, "closed");
assert.equal(receipt.unit, "shannon");
assert.equal(receipt.contractCollateral, false);
assert.match(receipt.fundingTransaction, /^0x[0-9a-f]{64}$/);
assert.deepEqual(
  receipt.rounds.map((r) => r.winner),
  members,
);
for (const [index, round] of receipt.rounds.entries()) {
  assert.equal(round.number, index + 1);
  assert.deepEqual(
    round.contributions.map((p) => p.from).sort(),
    members.filter((i) => i !== round.winner),
  );
  for (const p of round.contributions) {
    assert.equal(p.to, round.winner);
    assert.match(p.hash, /^0x[0-9a-f]{64}$/);
    assert(!hashes.has(p.hash), "Duplicate payment hash");
    hashes.add(p.hash);
    assert.equal(p.sender, "Success");
    assert.equal(p.receiver, "Paid");
    assert.equal(BigInt(p.amount), unit);
    assert.equal(BigInt(p.fee), 100_000n);
    balances[p.from] -= unit + BigInt(p.fee);
    balances[p.to] += unit;
    fees += BigInt(p.fee);
  }
}
assert.equal(hashes.size, 20);
assert.deepEqual(
  receipt.channels.map((c) => c.member),
  members,
);
assert.equal(new Set(receipt.channels.map((c) => c.channelOutPoint)).size, 5);
let funding = BigInt(receipt.distributionFee);
for (const c of receipt.channels) {
  assert.match(c.channelOutPoint, /^0x[0-9a-f]{72}$/);
  assert.equal(c.fundingStatus, "committed");
  assert.equal(BigInt(c.localBefore), 400n * unit);
  assert.equal(
    BigInt(c.localAfter),
    BigInt(c.localBefore) + balances[c.member],
  );
  assert.equal(
    BigInt(c.channelFundingFee) + BigInt(c.fundingWalletChange),
    62n * unit,
  );
  funding += BigInt(c.channelFundingFee);
}
assert.equal(funding, 20_320n);
assert.equal(funding, BigInt(receipt.totalFundingFees));
assert.equal(fees, BigInt(receipt.totalRoutingFees));
assert.equal(fees + funding, BigInt(receipt.totalFees));
console.log(
  "Receipt consistent: 5 rounds, 20 unique payments, 20 Testnet CKB, 2,020,320 shannons in fees. All five balances reconcile.",
);
