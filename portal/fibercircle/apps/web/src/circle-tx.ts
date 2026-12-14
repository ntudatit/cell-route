import { ccc } from "@ckb-ccc/core";
import { owed } from "@fibercircle/rules";
import type { Circle } from "./api";
import { CKB, requestQuote } from "./model";
import type { Action } from "./adapter";
export type { Action } from "./adapter";
const unit = 100000000n;
const reserve = 76n * unit; // capacity + code hash + hash type + 35-byte args
const genesis =
  "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(why);
}
function num(value: number | string | bigint, size = 1) {
  const n = BigInt(value);
  check(n >= 0n && n < 1n << BigInt(size * 8), "Integer out of range");
  return ccc.hexFrom(ccc.numLeToBytes(n, size)).slice(2);
}
function hex(value: string | undefined | null, length = 32) {
  const raw = value?.replace(/^0x/, "");
  check(
    raw && raw.length === length * 2 && /^[a-f0-9]+$/i.test(raw),
    "Invalid circle data",
  );
  return raw.toLowerCase();
}
function table(...fields: string[]) {
  let offset = 4 * (fields.length + 1);
  const offsets = fields.map((f) => {
    const start = offset;
    offset += f.length / 2;
    return num(start, 4);
  });
  return num(offset, 4) + offsets.join("") + fields.join("");
}
function vector(entries: string[]) {
  return num(entries.length, 4) + entries.join("");
}
const roster = (c: Circle) =>
  c.applicants
    .filter((m) => m.decision === "approved")
    .sort((a, b) => a.index! - b.index!);
export function nextAction(c: Circle, lock: string): Action | undefined {
  const owner = c.organiser.lockHash === lock;
  if (
    c.asset !== CKB ||
    c.roundNumber !== 1 ||
    c.params.feeRateBp !== 0 ||
    BigInt(c.params.commission) !== 0n ||
    c.defaults.length
  )
    return;
  if (!c.chainId) return owner && c.status === "forming" ? "create" : undefined;
  const s = c.chain.state;
  if (!s || s.number !== 1) return;
  if (s.status === "forming") {
    const count = s.members?.length;
    if (count === undefined) return;
    const m = roster(c)[count];
    if (count < c.params.n)
      return m?.lockHash === lock && (!m.position?.vouched || owner)
        ? "join"
        : undefined;
    if (owner && c.status === "active") return "start";
  }
  const r = c.round;
  if (!r || r.attempt !== 1 || r.drawId !== c.chainId) return;
  if (
    owner &&
    r.phase === "awaiting-commit" &&
    s.status === "active" &&
    s.draw?.commitment === CKB
  )
    return "commit";
  if (r.winner === null || roster(c)[r.winner]?.lockHash !== lock) return;
  if (
    owner &&
    r.phase === "collecting" &&
    s.phase === "idle" &&
    s.draw?.commitment === r.commit
  )
    return "open";
  if (
    r.phase === "awaiting-close" &&
    s.phase === "open" &&
    c.chain.status === "matched" &&
    r.invoices.length === c.params.n - 1 &&
    r.invoices.every((i) => i.status === "settled")
  )
    return "close";
}

// A final vault release needs a separate fee payer. The single-wallet UI
// deliberately exposes only transitions it can fund and sign by itself.
type Stage = Action | "release" | "idle";
export function frame(
  c: Circle,
  action: Stage,
  count: number,
  deadline: bigint,
) {
  const p = c.params,
    r = c.round;
  const opened = action === "open",
    closed = action === "close";
  const release = action === "release";
  const active = action !== "create" && action !== "join";
  const winner = opened || closed ? r?.winner : null;
  check(
    c.asset === CKB &&
      Number.isInteger(c.roundNumber) &&
      c.roundNumber >= 1 &&
      c.roundNumber <= p.n + Number(release || action === "idle") &&
      (!release || c.roundNumber === p.n + 1) &&
      p.n >= 5 &&
      p.n <= 20 &&
      p.feeRateBp === 0 &&
      BigInt(p.commission) === 0n &&
      !c.defaults.length,
    "Unsupported circle terms",
  );
  const people = roster(c).slice(0, count);
  check(
    people.length === count && count <= p.n && (!active || count === p.n),
    "Incomplete roster",
  );
  const rules = [
    hex(c.chainId),
    hex(c.organiser.lockHash),
    hex(c.liquidityProvider),
    hex(c.asset),
    num(p.n),
    num(p.contribution, 16),
    num(p.baseDeposit, 16),
    num(p.commission, 16),
    num(c.period, 8),
    num(p.window, 8),
    num(p.challengeWindow, 8),
    num(reserve, 8),
    num(p.feeRateBp, 2),
    num(p.depositShareBp, 2),
    num(p.lpShareBp, 2),
  ].join("");
  const round =
    num(c.roundNumber + Number(closed)) +
    num(release ? 2 : Number(active)) +
    num(Number(opened)) +
    num(opened ? winner! : 255) +
    num(opened ? deadline : 0, 8) +
    "ff00";
  const vaults = [
    { role: 2, index: 255, amount: BigInt(c.bond) },
    { role: 3, index: 255, amount: 0n },
  ];
  const members = people.map((m, index) => {
    check(m.index === index && m.position, "Missing approved member");
    const won = index === winner;
    const base = BigInt(p.baseDeposit);
    const received = m.position.received;
    let debt = BigInt(m.position.owed);
    let deposit = received ? BigInt(m.position.deposit) : base;
    if (won) {
      check(!received, "Winner already received");
      const required = requestQuote(p, c.roundNumber, m, false).required;
      deposit = required > base ? required : base;
      check(BigInt(m.position.deposit) === deposit, "Deposit mismatch");
    }
    if (closed && (received || won)) {
      const amount = BigInt(p.contribution);
      debt = won
        ? owed({ contribution: amount }, p.n - c.roundNumber)
        : debt - amount;
      check(
        debt >= 0n && debt === amount * BigInt(p.n - c.roundNumber),
        "Unexpected debt",
      );
      const target = requestQuote(p, c.roundNumber, m, false).required;
      if (target < deposit) deposit = target;
    }
    if (release) {
      check(received && debt === 0n, "Outstanding member balance");
      deposit = 0n;
    }
    vaults.push({ role: 1, index, amount: deposit });
    return (
      hex(m.lockHash) +
      hex(m.fiberKey, 33) +
      num(Number(m.position.vouched)) +
      num(Number(received || (closed && won))) +
      num(deposit, 16) +
      num(debt, 16)
    );
  });
  const payments = opened
    ? r!.invoices
        .toSorted((a, b) => a.memberIndex - b.memberIndex)
        .map((i) => num(i.memberIndex) + hex(i.hash))
    : [];
  if (opened)
    check(
      payments.length === p.n - 1 && deadline > 0n,
      "Incomplete payment window",
    );
  const body = table(
    "01",
    rules,
    round,
    num(release ? 0 : c.bond, 16),
    num(0, 16),
    vector(members),
    vector(payments),
    vector([]),
    vector(c.fallbackOrder.map((i) => num(i))),
  );
  const anchor =
    hex(action === "commit" || opened ? r?.commit : CKB) +
    hex(opened ? r?.seed : CKB) +
    hex(opened ? r?.drawTranscript : CKB);
  return {
    data: ccc.hexFrom("0x" + table(body, anchor)),
    vaults: release ? [] : vaults,
  };
}
export function buildTransition(
  c: Circle,
  action: Stage,
  count: number,
  deadline: bigint,
  type: ccc.Script,
) {
  const prev = {
    create: null,
    join: count ? "join" : "create",
    start: "join",
    commit: "start",
    open: "commit",
    close: "open",
    release: "idle",
    idle: null,
  } as const;
  const prior = prev[action];
  function layout(stage: Stage, n: number) {
    const state = frame(c, stage, n, deadline);
    const lock = (role: number, index: number) =>
      ccc.Script.from({
        ...type,
        args: "0x01" + hex(type.hash()) + num(role) + num(index),
      });
    const vaults = state.vaults.map((v) => ({
      lock: lock(v.role, v.index),
      capacity: reserve + v.amount,
    }));
    // Fixed capacity covers the largest anchored state, including one default per payer per round.
    const capacity =
      BigInt(600 + 133 * c.params.n + 3 * c.params.n * c.params.n) * unit;
    return { ...state, vaults, output: { lock: lock(0, 255), type, capacity } };
  }
  const after = layout(action, action === "join" ? count + 1 : count);
  const before = prior ? layout(prior, count) : null;
  const witness =
    action === "release"
      ? "0x09ff"
      : action === "open"
        ? "0x03" + num(c.round!.winner!) + c.round!.drawProof!.slice(2)
        : action === "join"
          ? "0x01" + num(count)
          : action === "start"
            ? "0x02ff"
            : action === "commit"
              ? "0x0bff"
              : "0x04ff";
  const payouts = new Map<string, bigint>();
  if (before && (action === "close" || action === "release")) {
    const members = roster(c);
    before.vaults.forEach((v, i) => {
      const delta = v.capacity - (after.vaults[i]?.capacity ?? 0n);
      check(delta >= 0n, "Unexpected vault debit");
      if (!delta) return;
      const lock = i < 2 ? c.organiser.lockHash : members[i - 2]!.lockHash;
      payouts.set(lock, (payouts.get(lock) ?? 0n) + delta);
    });
  }
  return { before, after, witness, payouts };
}
export async function prepareCircle(
  signer: ccc.Signer,
  c: Circle,
  action: Action,
  dep: { txHash: string; index: number; codeHash: string },
) {
  const client = signer.client;
  check(
    (await client.getHeaderByNumber(0))?.hash === genesis,
    "Pudge required",
  );
  const address = await signer.getRecommendedAddressObj();
  check(
    nextAction(c, address.script.hash()) === action,
    "Refresh circle or switch wallet",
  );
  const outPoint = { txHash: dep.txHash, index: dep.index };
  const code = await client.getCellLive(outPoint, true);
  check(
    code?.cellOutput.type?.hash() === dep.codeHash,
    "Check deployed Circle Type ID",
  );
  const tx = ccc.Transaction.from({
    cellDeps: [{ outPoint, depType: "code" }],
  });
  await tx.completeInputsAtLeastOne(signer);
  const id = c.chainId ?? ccc.hashTypeId(tx.inputs[0]!, 0);
  const type = ccc.Script.from({
    codeHash: dep.codeHash,
    hashType: "type",
    args: "0x00" + hex(id),
  });
  let deadline = BigInt(c.chain.state?.deadline ?? 0);
  if (action === "open") {
    const tip = await client.getTipHeader();
    tx.headerDeps.push(tip.hash);
    deadline = tip.timestamp / 1000n + BigInt(c.params.window);
    check(
      c.round?.deadline &&
        Math.min(Number(deadline), c.round.deadline) > Date.now() / 1000 + 60,
      "Payment window too short",
    );
  }
  const count = c.chain.state?.members?.length ?? 0;
  const { before, after, witness, payouts } = buildTransition(
    { ...c, chainId: id },
    action,
    count,
    deadline,
    type,
  );
  check(!payouts.size, "Release requires a separate fee payer");
  if (before) {
    const state = await client.findSingletonCellByType(type, true);
    check(
      state &&
        state.outputData === before.data &&
        state.cellOutput.capacity === before.output.capacity &&
        state.cellOutput.lock.eq(before.output.lock),
      "Live circle changed",
    );
    const stateIndex = tx.inputs.length;
    tx.addInput(state);
    tx.setWitnessArgsAt(stateIndex, { inputType: witness });
    // Every transition emits state first and all three vault roles in canonical order.
    const vaults = await Promise.all(
      before.vaults.map((_, i) =>
        client.getCellLive(
          { txHash: state.outPoint.txHash, index: i + 1 },
          true,
        ),
      ),
    );
    before.vaults.forEach((v, i) => {
      const cell = vaults[i];
      check(
        cell &&
          cell.cellOutput.lock.eq(v.lock) &&
          !cell.cellOutput.type &&
          cell.outputData === "0x" &&
          cell.cellOutput.capacity === v.capacity,
        "Missing live vault",
      );
      tx.addInput(cell);
    });
  }
  tx.addOutput(after.output, after.data);
  for (const v of after.vaults) tx.addOutput(v);
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer);
  check((await tx.getFee(client)) < unit, "Excessive network fee");
  return { id, tx };
}
