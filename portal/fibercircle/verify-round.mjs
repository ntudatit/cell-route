// Read-only replay of the public Pudge transaction history. Does not require any wallets.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { ccc } from "@ckb-ccc/shell";
import { decodeCircleCell } from "./apps/coordinator/dist/chain.js";

const read = (name) =>
  JSON.parse(
    readFileSync(new URL("./deployments/" + name + ".json", import.meta.url)),
  );
const dep = read("testnet"),
  run = read("round-1");
const owner = ccc.ClientPublicTestnet.open({
  urls: ["https://testnet.ckbapp.dev/"],
  timeout: 20000,
});
const client = owner.value;
try {
  assert.equal(
    (await client.getHeaderByNumber(0))?.hash,
    "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
  );
  const cell = await client.getCellLive(
    { txHash: dep.txHash, index: dep.outputIndex },
    true,
  );
  assert.equal(cell?.cellOutput.type?.hash(), dep.codeHash);
  assert.equal(
    createHash("sha256").update(ccc.bytesFrom(cell.outputData)).digest("hex"),
    dep.binarySha256,
  );
  const actions = [
    "create",
    "join",
    "join",
    "join",
    "join",
    "join",
    "start",
    "commit",
    "open",
    "close",
  ];
  assert.deepEqual(
    run.txs.map((t) => t.action),
    actions,
  );
  for (const [n, { hash, action }] of run.txs.entries()) {
    const result = await client.getTransaction(hash);
    assert.equal(result?.status, "committed");
    const tx = result.transaction;
    assert.equal(tx.hash(), hash);
    assert.equal(tx.outputs[0].type.codeHash, dep.codeHash);
    assert.equal(tx.outputs[0].type.args, "0x00" + run.chainId.slice(2));
    if (n === 0) assert.equal(ccc.hashTypeId(tx.inputs[0], 0), run.chainId);
    else
      assert(
        tx.inputs.some(
          (i) =>
            i.previousOutput.txHash === run.txs[n - 1].hash &&
            i.previousOutput.index === 0n,
        ),
      );
    const s = decodeCircleCell(tx.outputsData[0]);
    assert.equal(s.id, run.chainId);
    assert.equal(s.params.n, 5);
    assert.equal(s.params.contribution, "100000000");
    assert.equal(s.members.length, Math.min(n, 5));
    assert.equal(s.number, n === 9 ? 2 : 1);
    if (n === 7) assert.notEqual(s.draw.commitment, "0x" + "0".repeat(64));
    if (n === 8) {
      assert.equal(s.phase, "open");
      assert.equal(s.winner, 0);
      assert.equal(s.payments.length, 4);
      assert.deepEqual(s.payments, run.payments);
    }
    if (n === 9) {
      assert.equal(s.phase, "idle");
      assert.deepEqual(
        s.members.map((m) => m.received),
        [true, false, false, false, false],
      );
      assert.equal(s.members[0].owed, "400000000");
    }
    console.log(action, result.blockNumber.toString(), hash);
  }
  console.log(
    "Pudge history verified. Fiber settlement is checked separately on participant nodes.",
  );
} finally {
  await owner.dispose();
}
