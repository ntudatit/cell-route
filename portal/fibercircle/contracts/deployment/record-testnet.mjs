import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { ccc } from "@ckb-ccc/shell";

export function deploymentRecord(tx, cell, index, binary, expectedTypeId) {
  if (tx?.status !== "committed")
    throw new Error("Deployment must be committed");
  if (!cell) throw new Error("Deployment output must be a live code cell");
  const type = cell.cellOutput.type;
  if (
    !type ||
    !type.eq(expectedTypeId) ||
    type.args !== ccc.hashTypeId(tx.transaction.inputs[0], index)
  ) {
    throw new Error("Deployment output does not have the expected Type ID");
  }
  if (!binary.equals(Buffer.from(ccc.bytesFrom(cell.outputData)))) {
    throw new Error("Live code does not match the reviewed binary");
  }
  return {
    network: "pudge-testnet",
    txHash: cell.outPoint.txHash,
    outputIndex: index,
    typeId: type.args,
    codeHash: type.hash(),
    hashType: "type",
    binarySha256: createHash("sha256").update(binary).digest("hex"),
  };
}

export async function recordDeployment(rpcUrl, txHash, outputIndex, binary) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash) || !/^\d{1,10}$/.test(outputIndex)) {
    throw new Error("Use a public transaction hash and decimal output index");
  }
  const index = Number(outputIndex);
  if (index > 0xffffffff) throw new Error("Invalid output index");
  const owner = ccc.ClientPublicTestnet.open({ urls: [rpcUrl], timeout: 8000 });
  try {
    const client = owner.value;
    const tx = await client.getTransaction(txHash);
    if (tx?.status !== "committed")
      throw new Error("Deployment must be committed");
    const cell = await client.getCellLive({ txHash, index }, true);
    const expected = await ccc.Script.fromKnownScript(
      client,
      ccc.KnownScript.TypeId,
      ccc.hashTypeId(tx.transaction.inputs[0], index),
    );
    const data = deploymentRecord(tx, cell, index, binary, expected);
    const directory = new URL("../../deployments/", import.meta.url);
    mkdirSync(directory, { recursive: true });
    const manifest = JSON.stringify(data, null, 2) + "\n";
    writeFileSync(new URL("testnet.json", directory), manifest);
    process.stdout.write(manifest);
  } finally {
    await owner.dispose();
  }
}
