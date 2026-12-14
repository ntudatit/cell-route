import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  applyEvent,
  bondLimitOk,
  bondRequired,
  closeCircle,
  commit,
  depositRequired,
  draw,
  fee,
  leaveBeforeReceiving,
  owed,
  splitSurplus,
} from "../src/index.js";
import {
  active,
  baseParams,
  checkState,
  indices,
  miss,
  opening,
  payerIndices,
  transition,
} from "./fixtures.js";

describe("round rules and rounding", () => {
  it("floors the assessment once and floors only the LP cut", () => {
    const params = {
      ...baseParams,
      contribution: 11n,
      feeRateBp: 3_333,
      lpShareBp: 2_500,
    };
    expect(fee(params, 2)).toEqual({ fee: 7n, lpCut: 1n, poolCut: 6n });
    expect(fee(params, 0)).toEqual({ fee: 0n, lpCut: 0n, poolCut: 0n });
    expect(
      fee({ ...params, contribution: 2n ** 100n, feeRateBp: 10_000 }, 2).fee,
    ).toBe(2n ** 101n);
    expect(() => fee({ ...params, feeRateBp: 1.5 }, 2)).toThrow("basis points");
    expect(() => owed(params, -1)).toThrow("remaining rounds");
  });

  it("ceilings vouched deposits and gives all surplus dust to the LP", () => {
    const params = { ...baseParams, contribution: 11n };
    expect(depositRequired(params, { vouched: true }, 3)).toBe(17n);
    expect(depositRequired(params, { vouched: false }, 3)).toBe(33n);
    expect(splitSurplus(7n, 3)).toEqual({ share: 2n, dust: 1n });
    expect(splitSurplus(7n, 0)).toEqual({ share: 0n, dust: 7n });
  });

  it("rejects a bond breach and permits opening after the organiser tops up", async () => {
    let state = await active(
      { ...baseParams, contribution: 100n, baseDeposit: 200n },
      200n,
    );
    state = await transition(state, opening(state, 0));
    state = await transition(state, {
      type: "closeRound",
      winner: 0,
      paidMembers: [1, 2, 3, 4],
    });
    expect(bondRequired(state, 1)).toBe(350n);
    expect(bondLimitOk(state, 1)).toBe(false);
    const snapshot = structuredClone(state);
    await expect(applyEvent(state, opening(state, 1))).rejects.toThrow(
      "Bond limit",
    );
    expect(state).toEqual(snapshot);
    state = await transition(state, { type: "topUpBond", amount: 150n });
    expect(bondLimitOk(state, 1)).toBe(true);
    expect(bondLimitOk(state, 0)).toBe(false);
    await expect(applyEvent(state, opening(state, 0))).rejects.toThrow(
      "already received",
    );
    await transition(state, opening(state, 1));
  });

  it("spends a partial deposit first, then bond, and carries the credited payment across a retry", async () => {
    const params = {
      ...baseParams,
      contribution: 100n,
      baseDeposit: 30n,
      depositShareBp: 1_000,
      commission: 7n,
    };
    let state = await active(params, 630n);
    state = await transition(state, opening(state, 0));
    state = await transition(state, {
      type: "closeRound",
      winner: 0,
      paidMembers: [1, 2, 3, 4],
    });
    expect(state.members[0]).toMatchObject({ owed: 400n, deposit: 40n });
    expect(bondRequired(state, 1)).toBe(630n);
    state = await transition(state, opening(state, 1));
    const { deadline } = state.currentRound!;
    const winnerBalance = state.members[1]!.balance;
    const organiserBalance = state.organiserBalance;
    state = await miss(state, 0);
    expect(state.defaults[0]).toMatchObject({
      depositUsed: 40n,
      bondUsed: 60n,
      credited: true,
    });
    expect(state.members[0]).toMatchObject({ owed: 300n, deposit: 0n });
    expect(state.bond).toBe(570n);
    expect(bondRequired(state, 1)).toBe(570n);
    state = await transition(state, {
      type: "retryRound",
      winner: 1,
      now: deadline + params.challengeWindow,
    });
    await expect(
      applyEvent(state, opening(state, 2, deadline + 100n)),
    ).rejects.toThrow("retain the winner");
    const open = opening(state, 1, deadline + 100n);
    expect(open.paymentHashes.map(({ memberIndex }) => memberIndex)).toEqual([
      2, 3, 4,
    ]);
    state = await transition(state, open);
    await expect(
      applyEvent(state, {
        type: "closeRound",
        winner: 1,
        paidMembers: [0, 2, 3, 4],
      }),
    ).rejects.toThrow("every outstanding contribution");
    state = await transition(state, {
      type: "closeRound",
      winner: 1,
      paidMembers: [2, 3, 4],
    });
    expect(state.members[0]?.owed).toBe(300n);
    expect(state.members[1]?.balance).toBe(
      winnerBalance + 400n - params.commission,
    );
    expect(state.organiserBalance).toBe(organiserBalance + params.commission);
  });

  it("keeps the winner covered when an unreceived member's penalty needs bond funds", async () => {
    const params = { ...baseParams, contribution: 100n, baseDeposit: 0n };
    let state = await active(params, 200n);
    state = await transition(state, opening(state, 0));
    const deadline = state.currentRound!.deadline;
    state = await transition(state, {
      type: "claimDefault",
      memberIndex: 1,
      winner: 0,
      now: deadline,
    });
    const settlement = {
      type: "settleDefault" as const,
      memberIndex: 1,
      winner: 0,
      now: deadline + params.challengeWindow,
    };
    const snapshot = structuredClone(state);
    await expect(applyEvent(state, settlement)).rejects.toThrow("Bond limit");
    expect(state).toEqual(snapshot);
    state = await transition(state, { type: "topUpBond", amount: 100n });
    state = await transition(state, settlement);
    expect(state.bond).toBe(200n);
    expect(state.defaults[0]).toMatchObject({
      depositUsed: 0n,
      bondUsed: 100n,
      credited: false,
    });
  });

  it("enforces the fallback signature deadline and validates challenges", async () => {
    let state = await active();
    const first = { ...opening(state, 0), organiserSigned: false };
    await expect(applyEvent(state, first)).rejects.toThrow("signature");
    await expect(
      applyEvent(state, {
        ...opening(state, 1),
        organiserSigned: false,
        organiserSignatureDeadline: 0n,
      }),
    ).rejects.toThrow("signature");
    const preimage = Uint8Array.from({ length: 32 }, (_, index) => index);
    const hash = await commit(preimage);
    state = await transition(state, {
      ...first,
      now: first.organiserSignatureDeadline,
      paymentHashes: first.paymentHashes.map((entry) =>
        entry.memberIndex === 1 ? { ...entry, hash } : entry,
      ),
    });
    const { deadline } = state.currentRound!;
    const claim = {
      type: "claimDefault" as const,
      memberIndex: 1,
      winner: 0,
      now: deadline,
    };
    await expect(
      applyEvent(state, { ...claim, now: deadline - 1n }),
    ).rejects.toThrow("after the deadline");
    state = await transition(state, claim);
    await expect(
      applyEvent(state, { ...claim, type: "settleDefault" }),
    ).rejects.toThrow("challenge");
    await expect(
      applyEvent(state, {
        type: "answerClaim",
        memberIndex: 1,
        preimage: new Uint8Array(32),
        now: deadline,
      }),
    ).rejects.toThrow("Preimage");
    state = await transition(state, {
      type: "answerClaim",
      memberIndex: 1,
      preimage,
      now: deadline,
    });
    await expect(applyEvent(state, claim)).rejects.toThrow("Duplicate");
    await expect(
      applyEvent(state, {
        ...claim,
        type: "settleDefault",
        now: deadline + 5n,
      }),
    ).rejects.toThrow("challenge");
    expect(state.defaults).toEqual([]);
    await transition(state, {
      type: "closeRound",
      winner: 0,
      paidMembers: [1, 2, 3, 4],
    });
  });

  it("pre-pays future winners, forfeits a dropped slot and applies both kinds of refund claims", async () => {
    let state = await active();
    state = await transition(state, opening(state, 0));
    state = await transition(state, {
      type: "closeRound",
      winner: 0,
      paidMembers: [1, 2, 3, 4],
    });
    const previous = state;
    state = await transition(state, {
      type: "leaveAfterReceiving",
      memberIndex: 0,
    });
    expect(state.members[0]).toMatchObject({
      left: true,
      owed: 0n,
      deposit: 0n,
    });
    for (const memberIndex of [1, 2, 3, 4]) {
      expect(state.members[memberIndex]?.balance).toBe(
        previous.members[memberIndex]!.balance + baseParams.contribution,
      );
    }
    const forfeited = leaveBeforeReceiving(state, 1);
    expect(forfeited.refundClaims).toEqual([
      { from: 0, to: 1, amount: baseParams.contribution },
      { from: 1, to: 0, amount: baseParams.contribution },
    ]);
    expect(forfeited.state.pool).toBe(state.pool + baseParams.baseDeposit);
    state = await transition(state, {
      type: "leaveBeforeReceiving",
      memberIndex: 1,
    });
    expect(state).toEqual(forfeited.state);
    for (const winner of [2, 3, 4]) {
      expect(payerIndices(state, winner)).not.toContain(0);
      expect(payerIndices(state, winner)).not.toContain(1);
      state = await transition(state, opening(state, winner));
      state = await transition(state, {
        type: "closeRound",
        winner,
        paidMembers: payerIndices(state, winner),
      });
    }
    const payouts = closeCircle(state);
    expect(payouts.members[1]?.surplus).toBe(0n);
    expect(payouts.members[0]?.surplus).toBeGreaterThan(0n);
    state = await transition(state, { type: "closeCircle" });
    expect(state.status).toBe("closed");
    expect(state.refundClaims).toEqual([]);
    expect(state.advancePayments).toEqual([]);
    expect(state.members.every((member) => member.deposit === 0n)).toBe(true);
  });
});

describe("draw", () => {
  it("matches SHA-256 and the public encoding regardless of request arrival order", async () => {
    expect(await commit(new TextEncoder().encode("abc"))).toBe(
      "0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    const requests = [
      { memberIndex: 4, signature: "sig4" },
      { memberIndex: 1, signature: "sig1" },
    ];
    const encoded = Buffer.from(
      "00000002010200000008636972636c652d310302010000000473696731040000000473696734",
      "hex",
    );
    const index = Number(
      BigInt("0x" + createHash("sha256").update(encoded).digest("hex")) % 2n,
    );
    const seed = Uint8Array.of(1, 2);
    expect(await draw(seed, "circle-1", 3, requests)).toBe([1, 4][index]);
    expect(await draw(seed, "circle-1", 3, requests.toReversed())).toBe(
      [1, 4][index],
    );
    expect(await draw(seed, "circle-1", 3, [])).toBeNull();
    await expect(
      draw(seed, "circle-1", 3, [requests[0]!, requests[0]!]),
    ).rejects.toThrow("Duplicate");
  });
});

describe("invariants across generated event sequences", () => {
  it("conserves money, preserves coverage and releases all locks across 128 seeded cycles", async () => {
    let seed = 0x87c3d21;
    const choose = (limit: number) => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) % limit;
    };
    for (let cycle = 0; cycle < 128; cycle++) {
      const n = 5 + choose(16);
      const contribution = BigInt(1 + choose(40));
      const params = {
        ...baseParams,
        n,
        contribution,
        baseDeposit: 2n * contribution,
        feeRateBp: choose(10_001),
        lpShareBp: choose(10_001),
        depositShareBp: choose(10_001),
        commission: BigInt(choose(5)),
      };
      let state = await active(
        params,
        6_000n,
        indices(n).map(() => choose(2) === 1),
      );
      for (;;) {
        const unreceived = indices(n).filter(
          (index) =>
            !state.members[index]!.received && !state.members[index]!.left,
        );
        if (unreceived.length === 0) break;
        const memberIndex = unreceived[choose(unreceived.length)]!;
        if (unreceived.length > 1 && choose(12) === 0) {
          state = await transition(state, {
            type: "leaveBeforeReceiving",
            memberIndex,
          });
          continue;
        }
        const past = indices(n).filter(
          (index) =>
            state.members[index]!.received && !state.members[index]!.left,
        );
        if (past.length && choose(10) === 0) {
          state = await transition(state, {
            type: "leaveAfterReceiving",
            memberIndex: past[choose(past.length)]!,
          });
        }
        state = await transition(state, opening(state, memberIndex));
        if (choose(3) === 0) {
          const payers = payerIndices(state, memberIndex);
          if (payers.length) {
            state = await miss(state, payers[choose(payers.length)]!);
            const now = state.currentRound!.deadline + params.challengeWindow;
            state = await transition(state, {
              type: "retryRound",
              winner: memberIndex,
              now,
            });
            state = await transition(
              state,
              opening(state, memberIndex, now + 1n),
            );
          }
        }
        state = await transition(state, {
          type: "closeRound",
          winner: memberIndex,
          paidMembers: payerIndices(state, memberIndex),
        });
      }
      state = await transition(state, { type: "closeCircle" });
      checkState(state);
      expect(
        state.bond +
          state.pool +
          state.members.reduce((sum, member) => sum + member.deposit, 0n),
      ).toBe(0n);
      expect(state.refundClaims).toEqual([]);
      expect(state.advancePayments).toEqual([]);
    }
  });
});
