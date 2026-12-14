import { describe, expect, it } from "vitest";
import vectors from "../../../spec/test-vectors.json" with { type: "json" };
import {
  bondLimitOk,
  bondRequired,
  closeCircle,
  depositRequired,
  fee,
  owed,
  uncovered,
} from "../src/index.js";
import {
  active,
  baseParams,
  indices,
  miss,
  opening,
  payerIndices,
  starting,
  transition,
} from "./fixtures.js";

function vectorParams(input: typeof vectors.ten_members_vouched_50pct.params) {
  const params = {
    ...baseParams,
    n: input.n,
    contribution: BigInt(input.contribution),
    feeRateBp: input.fee_rate_bp,
    lpShareBp: input.lp_share_bp,
    depositShareBp: input.deposit_share_bp,
    baseDeposit: BigInt(input.base_deposit),
  };
  expect(params.baseDeposit).toBe(owed(params, 2));
  expect(owed(params, params.n - 1)).toBe(BigInt(input.pot));
  return params;
}

describe("shared specification vectors", () => {
  it("matches every field for ten vouched members, the bond peak and the hub liquidity total", async () => {
    const input = vectors.ten_members_vouched_50pct;
    const params = vectorParams(input.params);
    let state = await active(params, BigInt(vectors.bond_limit.bond_needed));
    const calculations = [];
    const bondByRound = [];
    for (const winner of indices(params.n)) {
      const remaining = params.n - state.round;
      const assessment = fee(params, remaining);
      const deposit = depositRequired(params, { vouched: true }, remaining);
      const owedAfter = owed(params, remaining);
      calculations.push({
        round: state.round,
        rounds_remaining: remaining,
        fee: Number(assessment.fee),
        lp_cut: Number(assessment.lpCut),
        pool_cut: Number(assessment.poolCut),
        payout: Number(owed(params, params.n - 1) - assessment.fee),
        owed_after: Number(owedAfter),
        deposit_required: Number(deposit),
        deposit_change: Number(deposit - params.baseDeposit),
        uncovered: Number(uncovered({ owed: owedAfter, deposit })),
      });
      expect(bondLimitOk(state, winner)).toBe(true);
      bondByRound.push(Number(bondRequired(state, winner)));
      state = await transition(state, opening(state, winner));
      state = await transition(state, {
        type: "closeRound",
        winner,
        paidMembers: payerIndices(state, winner),
      });
      expect(state.members[winner]?.owed).toBe(owedAfter);
      expect(state.members[winner]?.deposit).toBe(deposit);
    }
    expect(bondByRound).toEqual(vectors.bond_limit.per_round);
    expect(Math.max(...bondByRound)).toBe(vectors.bond_limit.bond_needed);
    const pot = owed(params, params.n - 1);
    const hubLiquidity = indices(params.n).reduce(
      (total, earlierRounds) => total + pot - owed(params, earlierRounds),
      0n,
    );
    expect(hubLiquidity).toBe(BigInt(vectors.hub_liquidity.total));
    const payouts = closeCircle(state);
    const { lpBalance, pool } = state;
    state = await transition(state, { type: "closeCircle" });
    expect(
      calculations.map((calculation, index) => ({
        ...calculation,
        surplus_share: Number(payouts.members[index]?.surplus),
        net_over_cycle: Number(state.members[index]!.balance - starting),
      })),
    ).toEqual(input.rounds);
    expect({
      fees: Number(lpBalance + pool),
      lp: Number(lpBalance),
      surplus_pool: Number(pool),
      share_each: Number(payouts.members[0]?.surplus),
      dust_to_lp: Number(payouts.dust),
    }).toEqual(input.totals);
  });

  it("matches all ten rounds for new members at full collateral", () => {
    const params = vectorParams(vectors.ten_members_vouched_50pct.params);
    expect(
      indices(params.n).map((index) => {
        const remaining = params.n - index - 1;
        const deposit = depositRequired(params, { vouched: false }, remaining);
        return {
          round: index + 1,
          deposit_required: Number(deposit),
          uncovered: Number(
            uncovered({ owed: owed(params, remaining), deposit }),
          ),
        };
      }),
    ).toEqual(vectors.ten_members_new_100pct);
  });

  it("runs the full five-member example and matches every balance after the missed window", async () => {
    const input = vectors.five_members_with_one_missed_window;
    const params = vectorParams(input.params);
    let state = await active(params);
    const feesByWinner: Record<string, number> = {};
    for (const [winner, name] of input.order.entries()) {
      const before = state;
      state = await transition(state, opening(state, winner));
      feesByWinner[name] = Number(
        state.pool - before.pool + state.lpBalance - before.lpBalance,
      );
      const round = state.currentRound!;
      if (name === "C") {
        const missed = input.order.indexOf("D");
        await expect(
          transition(state, {
            type: "closeRound",
            winner,
            paidMembers: payerIndices(state, winner).filter(
              (index) => index !== missed,
            ),
          }),
        ).rejects.toThrow("every outstanding contribution");
        const beforePenalty = state;
        state = await miss(state, missed);
        expect(state.members[missed]?.deposit).toBe(
          beforePenalty.members[missed]!.deposit - params.contribution,
        );
        expect(state.members[winner]?.balance).toBe(
          beforePenalty.members[winner]!.balance + params.contribution,
        );
        expect(state.defaults[0]).toMatchObject({
          round: 3,
          memberIndex: missed,
          credited: false,
          bondUsed: 0n,
        });
        state = await transition(state, {
          type: "retryRound",
          winner,
          now: round.deadline + params.challengeWindow,
        });
        const priorPool = state.pool;
        state = await transition(
          state,
          opening(state, winner, round.deadline + 86_400n),
        );
        expect(state.pool).toBe(priorPool);
        expect(payerIndices(state, winner)).toContain(missed);
      }
      if (name === "D")
        expect(state.members[winner]?.deposit).toBe(params.baseDeposit);
      state = await transition(state, {
        type: "closeRound",
        winner,
        paidMembers: payerIndices(state, winner),
      });
    }
    const payouts = closeCircle(state);
    const lpCut = state.lpBalance;
    expect(state.pool).toBe(BigInt(input.surplus_pool));
    expect(payouts.members.map((member) => Number(member.surplus))).toEqual(
      input.order.map((name) => (name === "D" ? 0 : input.share_each_of_ABCE)),
    );
    state = await transition(state, { type: "closeCircle" });
    const balances = state.members.map((member) =>
      Number(member.balance - starting),
    );
    expect({
      fees_by_winner: feesByWinner,
      net_over_cycle: Object.fromEntries(
        input.order.map((name, index) => [name, balances[index]]),
      ),
      lp_cut_floor_per_fee: Number(lpCut),
      dust_to_lp: Number(payouts.dust),
      lp_total: Number(state.lpBalance),
      check_sum_of_nets_plus_lp_total: balances.reduce(
        (sum, balance) => sum + balance,
        Number(state.lpBalance),
      ),
    }).toEqual({
      fees_by_winner: input.fees_by_winner,
      net_over_cycle: input.net_over_cycle,
      lp_cut_floor_per_fee: input.lp_cut_floor_per_fee,
      dust_to_lp: input.dust_to_lp,
      lp_total: input.lp_total,
      check_sum_of_nets_plus_lp_total: input.check_sum_of_nets_plus_lp_total,
    });
  });
});
