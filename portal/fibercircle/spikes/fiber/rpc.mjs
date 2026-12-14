import { setTimeout } from "node:timers/promises";

export const nodeNames = ["hub", "winner", "payer-a", "payer-b", "payer-c"];
export const shannons = 100_000_000n;
export const hex = (value) => "0x" + BigInt(value).toString(16);
export const rusd = {
  code_hash:
    "0x1142755a044bf2ee358cba9f2da187ce928c91cd4dc8692ded0337efa677d21a",
  hash_type: "type",
  args: "0x878fcc6f1f08d48e87bb1c3b3d5083f23f8a39c5d5c764f253b55b998526439b",
};

export async function rpc(url, method, params = []) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(method + " HTTP " + response.status);
  const { result, error } = await response.json();
  if (error) {
    const message = ["new_invoice", "settle_invoice"].includes(method)
      ? "sensitive request rejected"
      : error.message;
    throw new Error(method + " RPC " + error.code + " " + message);
  }
  return result;
}

export function nodeRpc(name) {
  const index = nodeNames.indexOf(name);
  if (index < 0) throw new Error("Unknown node " + name);
  return "http://127.0.0.1:" + (18227 + index * 10);
}

export async function waitFor(label, check, timeoutMs, intervalMs = 500) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const result = await check();
    if (result) return result;
    await setTimeout(intervalMs);
  }
  throw new Error("Timed out waiting for " + label);
}

// RFC 0021 full payload for the funding lock reported by the testnet node.
export function fundingAddress({ code_hash, hash_type, args }) {
  if (hash_type !== "type")
    throw new Error("Expected a type-hash funding lock");
  const payload = Buffer.from(
    "00" + code_hash.slice(2) + "01" + args.slice(2),
    "hex",
  );
  const words = [];
  let bits = 0;
  let accumulator = 0;
  for (const byte of payload) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((accumulator >>> bits) & 31);
    }
  }
  if (bits) words.push((accumulator << (5 - bits)) & 31);
  const hrp = [99, 107, 116];
  const generators = [
    0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3,
  ];
  let checksum = 1;
  for (const value of [
    ...hrp.map((c) => c >> 5),
    0,
    ...hrp.map((c) => c & 31),
    ...words,
    0,
    0,
    0,
    0,
    0,
    0,
  ]) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (const [index, generator] of generators.entries()) {
      if ((top >>> index) & 1) checksum ^= generator;
    }
  }
  checksum ^= 0x2bc830a3;
  for (let shift = 25; shift >= 0; shift -= 5) {
    words.push((checksum >>> shift) & 31);
  }
  const alphabet = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  return "ckt1" + words.map((word) => alphabet[word]).join("");
}
