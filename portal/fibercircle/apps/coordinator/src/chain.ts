import { ccc } from "@ckb-ccc/shell";
import { type Circle, type WalletVerifier } from "./model.js";

export function walletVerifier(client: ccc.Client): WalletVerifier {
  return {
    async resolve(address) {
      try {
        const decoded = await ccc.Address.fromString(address, client);
        return { address: decoded.toString(), lockHash: decoded.script.hash() };
      } catch {
        return null;
      }
    },
    async verify(message, signature, wallet) {
      try {
        const { script } = await ccc.Address.fromString(wallet.address, client);
        if (script.hash() !== wallet.lockHash) return false;
        const { identity, signType } = signature;
        let expected: ccc.Script;
        if (signType === ccc.SignerSignType.CkbSecp256k1) {
          if (
            !/^0x(?:02|03)[0-9a-f]{64}$/i.test(identity) ||
            !/^0x[0-9a-f]{130}$/i.test(signature.signature)
          )
            return false;
          expected = await ccc.Script.fromKnownScript(
            client,
            ccc.KnownScript.Secp256k1Blake160,
            ccc.hashCkb(identity).slice(0, 42),
          );
        } else if (signType === ccc.SignerSignType.JoyId) {
          const proof = JSON.parse(identity) as {
            publicKey: string;
            keyType: unknown;
          };
          const signed = JSON.parse(signature.signature) as {
            signature: unknown;
            message: unknown;
            alg?: unknown;
          };
          if (
            proof.keyType !== "main_key" ||
            !/^[0-9a-f]{128}$/i.test(proof.publicKey) ||
            Object.keys(proof).length !== 2 ||
            Object.keys(signed).some(
              (key) => !["signature", "message", "alg"].includes(key),
            ) ||
            (signed.alg !== undefined && signed.alg !== -7) ||
            typeof signed.signature !== "string" ||
            typeof signed.message !== "string"
          )
            return false;
          const args =
            "0x0001" + ccc.hashCkb("0x" + proof.publicKey).slice(2, 42);
          expected = await ccc.Script.fromKnownScript(
            client,
            ccc.KnownScript.JoyId,
            args,
          );
        } else {
          return false;
        }
        // CCC verifies the public key. Bind that key to the challenge's exact wallet lock.
        return (
          expected.hash() === wallet.lockHash &&
          (await ccc.Signer.verifyMessage(message, { ...signature, signType }))
        );
      } catch {
        return false;
      }
    },
  };
}

function hash(bytes: Buffer, offset: number): string {
  return "0x" + bytes.subarray(offset, offset + 32).toString("hex");
}

function u128(bytes: Buffer, offset: number): string {
  return (
    (bytes.readBigUInt64LE(offset + 8) << 64n) +
    bytes.readBigUInt64LE(offset)
  ).toString();
}

function fixedVector<T>(
  bytes: Buffer,
  size: number,
  decode: (entry: Buffer) => T,
): T[] {
  const count = bytes.readUInt32LE(0);
  if (bytes.length !== 4 + count * size)
    throw new Error("Invalid circle vector");
  return Array.from({ length: count }, (_, index) =>
    decode(bytes.subarray(4 + index * size, 4 + (index + 1) * size)),
  );
}

// The v1 Circle table contains four fixed structs/amounts and four fixed-width vectors.
export function decodeCircleCell(data: ccc.Hex) {
  const raw = Buffer.from(ccc.bytesFrom(data));
  const wrapped = raw.length >= 12 && raw.readUInt32LE(4) === 12;
  const anchorOffset = wrapped ? raw.readUInt32LE(8) : 0;
  if (
    wrapped &&
    (raw.readUInt32LE(0) !== raw.length ||
      anchorOffset < 12 ||
      anchorOffset + 96 !== raw.length)
  )
    throw new Error("Invalid anchored circle table");
  const bytes = wrapped ? raw.subarray(12, anchorOffset) : raw;
  const fieldSizes = [1, 215, 14, 16, 16];
  const headerSize = 4 * 10;
  if (
    bytes.length < headerSize ||
    bytes.readUInt32LE(0) !== bytes.length ||
    bytes.readUInt32LE(4) !== headerSize
  )
    throw new Error("Invalid circle table");
  const fields = Array.from({ length: 9 }, (_, index) => {
    const start = bytes.readUInt32LE(4 + index * 4);
    const end = index === 8 ? bytes.length : bytes.readUInt32LE(8 + index * 4);
    if (
      start < headerSize ||
      start >= end ||
      end > bytes.length ||
      (fieldSizes[index] !== undefined && end - start !== fieldSizes[index])
    )
      throw new Error("Invalid circle field size");
    return bytes.subarray(start, end);
  });
  const [
    version,
    rules,
    round,
    bond,
    pool,
    members,
    payments,
    defaults,
    order,
  ] = fields as [
    Buffer,
    Buffer,
    Buffer,
    Buffer,
    Buffer,
    Buffer,
    Buffer,
    Buffer,
    Buffer,
  ];
  const status = (["forming", "active", "closed"] as const)[round[1]!];
  const phase = (["idle", "open", "retry"] as const)[round[2]!];
  if (version[0] !== 1 || !status || !phase)
    throw new Error("Unsupported circle state");
  return {
    draw: wrapped
      ? {
          commitment: hash(raw, anchorOffset),
          seed: hash(raw, anchorOffset + 32),
          transcript: hash(raw, anchorOffset + 64),
        }
      : null,
    id: hash(rules, 0),
    organiser: hash(rules, 32),
    liquidityProvider: hash(rules, 64),
    asset: hash(rules, 96),
    params: {
      n: rules[128]!,
      contribution: u128(rules, 129),
      baseDeposit: u128(rules, 145),
      commission: u128(rules, 161),
      period: rules.readBigUInt64LE(177).toString(),
      window: rules.readBigUInt64LE(185).toString(),
      challengeWindow: rules.readBigUInt64LE(193).toString(),
      reserve: rules.readBigUInt64LE(201).toString(),
      feeRateBp: rules.readUInt16LE(209),
      depositShareBp: rules.readUInt16LE(211),
      lpShareBp: rules.readUInt16LE(213),
    },
    status,
    phase,
    number: round[0]!,
    winner: round[3] === 255 ? null : round[3]!,
    deadline: round.readBigUInt64LE(4).toString(),
    claim: round[12] === 255 ? null : round[12]!,
    bond: u128(bond, 0),
    pool: u128(pool, 0),
    members: fixedVector(members, 99, (entry) => ({
      lockHash: hash(entry, 0),
      fiberKey: entry.subarray(32, 65).toString("hex"),
      vouched: entry[65] === 1,
      received: entry[66] === 1,
      deposit: u128(entry, 67),
      owed: u128(entry, 83),
    })),
    payments: fixedVector(payments, 33, (entry) => ({
      memberIndex: entry[0]!,
      hash: hash(entry, 1),
    })),
    defaults: fixedVector(defaults, 3, (entry) => ({
      round: entry[0]!,
      memberIndex: entry[1]!,
      credited: entry[2] === 1,
    })),
    fallbackOrder: fixedVector(order, 1, (entry) => entry[0]!),
  };
}

export interface IndexedCircle {
  outPoint: { txHash: string; index: string };
  state: ReturnType<typeof decodeCircleCell>;
}

export type FindCircle = (id: string) => Promise<IndexedCircle | null>;

type Reconciliation =
  | { status: "pending" | "missing" | "unavailable"; differences: string[] }
  | ({ status: "matched" | "mismatch"; differences: string[] } & IndexedCircle);

export function circleIndexer(
  client: ccc.Client,
  codeHash: string,
): FindCircle {
  return async (id) => {
    const type = {
      codeHash,
      hashType: "type" as const,
      args: "0x00" + id.slice(2),
    };
    const cell = await client.findSingletonCellByType(type, true);
    if (!cell) return null;
    const state = decodeCircleCell(cell.outputData);
    if (state.id !== id)
      throw new Error("Circle ID in cell data does not match its type args");
    return {
      outPoint: {
        txHash: cell.outPoint.txHash,
        index: cell.outPoint.index.toString(),
      },
      state,
    };
  };
}

export async function reconcile(
  circle: Circle,
  lookup?: FindCircle,
): Promise<Reconciliation> {
  if (!lookup || !circle.chainId) return { status: "pending", differences: [] };
  try {
    const indexed = await lookup(circle.chainId);
    if (!indexed)
      return { status: "missing", differences: ["Live circle cell not found"] };
    const local = circle.state;
    const chain = indexed.state;
    const compare = {
      id: circle.chainId,
      organiser: circle.organiser.lockHash,
      liquidityProvider: circle.liquidityProvider,
      asset: circle.asset,
      status: local.status,
      number: local.round,
      phase: local.currentRound
        ? "open"
        : local.retryWinner !== null
          ? "retry"
          : "idle",
      winner: local.currentRound?.winner ?? local.retryWinner,
      bond: local.bond.toString(),
      pool: local.pool.toString(),
      fallbackOrder: local.fallbackOrder,
      members: local.members.flatMap((member, index) => {
        const applicant = circle.applicants.find(
          (item) => item.index === index,
        );
        return applicant
          ? [
              {
                lockHash: applicant.lockHash,
                fiberKey: applicant.fiberKey,
                vouched: member.vouched,
                received: member.received,
                deposit: member.deposit.toString(),
                owed: member.owed.toString(),
              },
            ]
          : [];
      }),
      payments: (local.currentRound?.paymentHashes ?? []).toSorted(
        (a, b) => a.memberIndex - b.memberIndex,
      ),
      defaults: local.defaults.map(({ round, memberIndex, credited }) => ({
        round,
        memberIndex,
        credited,
      })),
    };
    const differences = (Object.keys(compare) as (keyof typeof compare)[])
      .filter(
        (key) => JSON.stringify(compare[key]) !== JSON.stringify(chain[key]),
      )
      .map(String);
    const round = circle.round;
    if (
      round?.drawId &&
      (local.currentRound || local.retryWinner !== null) &&
      (chain.draw?.commitment !== round.commit ||
        chain.draw.seed !== "0x" + round.seed ||
        chain.draw.transcript !== round.drawTranscript)
    )
      differences.push("draw");
    const localParams = {
      ...local.params,
      contribution: local.params.contribution.toString(),
      baseDeposit: local.params.baseDeposit.toString(),
      commission: local.params.commission.toString(),
      period: circle.period.toString(),
      window: local.params.window.toString(),
      challengeWindow: local.params.challengeWindow.toString(),
    };
    for (const key of Object.keys(
      localParams,
    ) as (keyof typeof localParams)[]) {
      if (localParams[key] !== chain.params[key])
        differences.push(`params.${key}`);
    }
    return {
      status: differences.length ? "mismatch" : "matched",
      differences,
      ...indexed,
    };
  } catch {
    return { status: "unavailable", differences: [] };
  }
}
