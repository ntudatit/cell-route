import { expect } from "vitest";
import {
  applyEvent,
  owed,
  uncovered,
  type CircleEvent,
  type CircleParams,
  type CircleState,
} from "../src/index.js";

export const baseParams: CircleParams = {
  n: 5,
  contribution: 20n,
  baseDeposit: 40n,
  feeRateBp: 1_000,
  lpShareBp: 2_000,
  depositShareBp: 5_000,
  commission: 0n,
  window: 10n,
  challengeWindow: 5n,
};

export const starting = 10_000n;

export function total(state: CircleState) {
  return state.members.reduce(
    (sum, member) => sum + member.balance + member.deposit,
    state.organiserBalance + state.lpBalance + state.bond + state.pool,
  );
}

export function checkState(state: CircleState) {
  expect(total(state)).toBe(starting * BigInt(state.params.n + 1));
  const reserved = state.retryWinner ?? state.currentRound?.winner;
  const remaining = state.members.filter(
    (member) => member.joined && !member.left && !member.received,
  ).length;
  const exposure = state.members.reduce(
    (sum, member, index) =>
      sum +
      uncovered({
        deposit: member.deposit,
        owed:
          reserved === index ? owed(state.params, remaining - 1) : member.owed,
      }),
    0n,
  );
  expect(exposure).toBeLessThanOrEqual(state.bond);
  expect(
    [state.bond, state.pool, state.lpBalance, state.organiserBalance].every(
      (amount) => amount >= 0n,
    ),
  ).toBe(true);
  expect(
    state.members.every(
      (member) =>
        member.balance >= 0n && member.deposit >= 0n && member.owed >= 0n,
    ),
  ).toBe(true);
}

export async function transition(state: CircleState, event: CircleEvent) {
  const next = await applyEvent(state, event);
  checkState(next);
  expect(
    next.members.filter((member) => member.received).length -
      state.members.filter((member) => member.received).length,
  ).toBe(event.type === "closeRound" ? 1 : 0);
  expect(
    state.members.every(
      (member, index) => !member.received || next.members[index]?.received,
    ),
  ).toBe(true);
  return next;
}

export function indices(n: number): number[] {
  return Array.from({ length: n }, (_, index) => index);
}

export async function active(
  params: CircleParams = baseParams,
  bond = 5_000n,
  vouched = indices(params.n).map(() => true),
) {
  let state = await applyEvent(null, {
    type: "create",
    params,
    members: vouched.map((flag) => ({ balance: starting, vouched: flag })),
    bond,
    organiserBalance: starting,
    fallbackOrder: indices(params.n),
  });
  checkState(state);
  for (const memberIndex of indices(params.n)) {
    state = await transition(state, { type: "join", memberIndex });
    expect(state.members[memberIndex]?.deposit).toBe(params.baseDeposit);
  }
  return transition(state, { type: "start" });
}

export function payerIndices(state: CircleState, winner: number) {
  return indices(state.params.n).filter((index) => {
    const member = state.members[index];
    return (
      index !== winner &&
      member &&
      !member.left &&
      !state.defaults.some(
        (record) =>
          record.round === state.round &&
          record.memberIndex === index &&
          record.credited,
      )
    );
  });
}

export function opening(
  state: CircleState,
  winner: number,
  now = BigInt(state.round * 100),
) {
  return {
    type: "openRound" as const,
    winner,
    now,
    organiserSigned: true,
    organiserSignatureDeadline: now + 1n,
    paymentHashes: payerIndices(state, winner).map((memberIndex) => ({
      memberIndex,
      hash:
        "0x" + (now * 32n + BigInt(memberIndex)).toString(16).padStart(64, "0"),
    })),
  };
}

export async function miss(state: CircleState, memberIndex: number) {
  const round = state.currentRound;
  if (!round) throw new Error("Test needs an open round");
  const { winner, deadline } = round;
  const claim = await transition(state, {
    type: "claimDefault",
    memberIndex,
    winner,
    now: deadline,
  });
  return transition(claim, {
    type: "settleDefault",
    memberIndex,
    winner,
    now: deadline + state.params.challengeWindow,
  });
}
