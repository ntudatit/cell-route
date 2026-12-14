import { ccc } from "@ckb-ccc/shell";
import { expect, it } from "vitest";
import { deploymentRecord } from "./record-testnet.mjs";

const owner = ccc.ClientPublicTestnet.open();
const range = "0x" + "12".repeat(32);
const index = 2;
const transaction = {
  inputs: [{ previousOutput: { txHash: range, index: 0 }, since: 0 }],
};
const binary = Buffer.from([0, 1, 2]);
const tx = { status: "committed", transaction };

async function codeCell() {
  const id = ccc.hashTypeId(transaction.inputs[0], index);
  const type = await ccc.Script.fromKnownScript(
    owner.value,
    ccc.KnownScript.TypeId,
    id,
  );
  return {
    outPoint: { txHash: range, index },
    cellOutput: { type },
    outputData: ccc.hexFrom(binary),
  };
}

it("records the initial Type ID and its separate script hash", async () => {
  const cell = await codeCell();
  expect(
    deploymentRecord(tx, cell, index, binary, cell.cellOutput.type),
  ).toMatchObject({
    network: "pudge-testnet",
    txHash: range,
    outputIndex: index,
    typeId: cell.cellOutput.type.args,
    codeHash: cell.cellOutput.type.hash(),
    hashType: "type",
  });
});

it("rejects an unconfirmed, spent, mismatched or incorrectly indexed code cell", async () => {
  const cell = await codeCell();
  const type = cell.cellOutput.type;
  expect(() =>
    deploymentRecord({ ...tx, status: "pending" }, cell, index, binary, type),
  ).toThrow("committed");
  expect(() => deploymentRecord(tx, undefined, index, binary, type)).toThrow(
    "live",
  );
  expect(() =>
    deploymentRecord(tx, cell, index, Buffer.from([1]), type),
  ).toThrow("reviewed binary");
  expect(() => deploymentRecord(tx, cell, 0, binary, type)).toThrow("Type ID");
});
