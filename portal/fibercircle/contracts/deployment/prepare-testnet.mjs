import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

if ((process.env.CKB_NETWORK ?? "testnet") !== "testnet") {
  throw new Error(
    "Contract deployment preparation requires CKB_NETWORK=testnet",
  );
}

const args = process.argv.slice(2);
const record = args[0] === "--record";
if (record && (args.length < 3 || args.length > 4)) {
  throw new Error(
    "Use --record <transaction-hash> <output-index> [reviewed-binary]",
  );
}

const binaryPath = fileURLToPath(
  new URL(
    "../target/riscv64imac-unknown-none-elf/release/circle",
    import.meta.url,
  ),
);
const reviewedBinary = record && args[3] ? args[3] : binaryPath;
const binary = readFileSync(reviewedBinary);
if (
  binary.length < 20 ||
  binary.subarray(0, 4).toString("hex") !== "7f454c46" ||
  binary[4] !== 2 ||
  binary[5] !== 1 ||
  binary.readUInt16LE(18) !== 243
) {
  throw new Error("Build the RISC-V contract before preparing deployment");
}

const rpcUrl = "https://testnet.ckbapp.dev/";
if (record) {
  const { recordDeployment } = await import("./record-testnet.mjs");
  await recordDeployment(rpcUrl, args[1], args[2], binary);
} else if (args.length === 0) {
  // Occupied bytes outside the binary: capacity (8), secp lock (53) and Type ID (65).
  console.log(
    JSON.stringify(
      {
        network: "pudge-testnet",
        rpcUrl,
        binary: binaryPath,
        binaryBytes: binary.length,
        sha256: createHash("sha256").update(binary).digest("hex"),
        minimumCodeCellCapacityCkb: binary.length + 126,
        codeReference: "type",
        submitted: false,
      },
      null,
      2,
    ),
  );
} else {
  const [option, lockArgs] = args;
  if (
    args.length !== 2 ||
    option !== "--lock-args" ||
    !/^0x[0-9a-fA-F]{40}$/.test(lockArgs ?? "") ||
    lockArgs === "0x" + "0".repeat(40)
  ) {
    throw new Error(
      "Use --lock-args with the public 20-byte args of the approved Testnet secp256k1 lock",
    );
  }
  console.log(`[[cells]]
name = "fibercircle-circle"
enable_type_id = true
location = { file = ${JSON.stringify(binaryPath)} }

[lock]
code_hash = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8"
hash_type = "type"
args = "${lockArgs}"
`);
}
