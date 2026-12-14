import { requireThat } from "./money.js";

export interface DrawRequest {
  readonly memberIndex: number;
  readonly signature: string;
}

export async function commit(seed: Uint8Array): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", Uint8Array.from(seed)),
  );
  return (
    "0x" +
    Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
}

function uint8(value: number): Uint8Array {
  requireThat(
    Number.isInteger(value) && value >= 0 && value <= 255,
    "Value must fit in one byte",
  );
  return Uint8Array.of(value);
}

function lengthPrefixed(bytes: Uint8Array): Uint8Array {
  const field = new Uint8Array(4 + bytes.length);
  new DataView(field.buffer).setUint32(0, bytes.length);
  field.set(bytes, 4);
  return field;
}

/** Return the winner's member index. A null result tells the caller to use its fallback order. */
export async function draw(
  seed: Uint8Array,
  circleId: string,
  round: number,
  requests: readonly DrawRequest[],
): Promise<number | null> {
  requireThat(round > 0, "Round numbers start at one");
  const roundBytes = uint8(round);
  if (requests.length === 0) return null;
  const sorted = requests.toSorted(
    (left, right) => left.memberIndex - right.memberIndex,
  );
  const utf8 = new TextEncoder();
  // Prefix each variable-length field with a big-endian u32 byte count.
  const fields = [
    lengthPrefixed(seed),
    lengthPrefixed(utf8.encode(circleId)),
    roundBytes,
    uint8(sorted.length),
  ];
  for (const [index, request] of sorted.entries()) {
    requireThat(
      request.memberIndex !== sorted[index - 1]?.memberIndex,
      "Duplicate draw request",
    );
    requireThat(request.signature.length > 0, "Empty draw signature");
    fields.push(
      uint8(request.memberIndex),
      lengthPrefixed(utf8.encode(request.signature)),
    );
  }
  const bytes = new Uint8Array(
    fields.reduce((size, field) => size + field.length, 0),
  );
  let offset = 0;
  for (const field of fields) {
    bytes.set(field, offset);
    offset += field.length;
  }
  const winner =
    sorted[Number(BigInt(await commit(bytes)) % BigInt(sorted.length))];
  requireThat(winner, "Missing draw winner");
  return winner.memberIndex;
}

/** Canonical proof suffix for an anchored Open action and its public draw result. */
export async function anchoredDraw(
  seed: Uint8Array,
  chainId: string,
  round: number,
  requests: readonly DrawRequest[],
) {
  requireThat(
    seed.length === 32 && /^0x[0-9a-f]{64}$/.test(chainId),
    "Invalid draw identity",
  );
  requireThat(
    round > 0 && requests.length <= 20,
    "Invalid draw round or request count",
  );
  const sorted = requests.toSorted(
    (left, right) => left.memberIndex - right.memberIndex,
  );
  const proof = new Uint8Array(33 + sorted.length * 33);
  proof.set(seed);
  proof[32] = sorted.length;
  const encoder = new TextEncoder();
  for (const [index, request] of sorted.entries()) {
    requireThat(
      request.memberIndex !== sorted[index - 1]?.memberIndex,
      "Duplicate draw request",
    );
    requireThat(
      request.memberIndex < 20 && request.signature.length > 0,
      "Invalid draw request",
    );
    const start = 33 + index * 33;
    proof.set(uint8(request.memberIndex), start);
    const fingerprint = await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(request.signature),
    );
    proof.set(new Uint8Array(fingerprint), start + 1);
  }
  const transcriptBytes = new Uint8Array(33 + proof.length);
  transcriptBytes.set(seed);
  for (let index = 0; index < 32; index++) {
    transcriptBytes[32 + index] = Number.parseInt(
      chainId.slice(2 + index * 2, 4 + index * 2),
      16,
    );
  }
  transcriptBytes.set(uint8(round), 64);
  transcriptBytes.set(proof.subarray(32), 65);
  const transcript = await commit(transcriptBytes);
  const selected = sorted.length
    ? sorted[Number(BigInt(transcript) % BigInt(sorted.length))]
    : undefined;
  return {
    winner: selected?.memberIndex ?? null,
    proof:
      "0x" +
      Array.from(proof, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    transcript,
  };
}
