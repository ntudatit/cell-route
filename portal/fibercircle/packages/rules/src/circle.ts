import { commit } from "./draw.js";
import {
  type MoneyParams,
  checkAmount,
  depositRequired,
  fee,
  larger,
  owed,
  positive,
  requireThat,
  splitSurplus,
  uncovered,
} from "./money.js";

export interface CircleParams extends MoneyParams {
  readonly n: number;
  readonly baseDeposit: bigint;
  readonly commission: bigint;
  readonly window: bigint;
  readonly challengeWindow: bigint;
}

export interface Member {
  readonly balance: bigint;
  readonly deposit: bigint;
  readonly owed: bigint;
  readonly vouched: boolean;
  readonly joined: boolean;
  readonly received: boolean;
  readonly left: boolean;
}

interface PaymentHash {
  readonly memberIndex: number;
  readonly hash: string;
}

interface DefaultClaim {
  readonly memberIndex: number;
  readonly challengeUntil: bigint;
}

interface Round {
  readonly winner: number;
  readonly deadline: bigint;
  readonly paymentHashes: readonly PaymentHash[];
  readonly claims: readonly DefaultClaim[];
  readonly answeredClaims: readonly number[];
}

interface DefaultRecord {
  readonly round: number;
  readonly memberIndex: number;
  readonly depositUsed: bigint;
  readonly bondUsed: bigint;
  readonly credited: boolean;
}

interface RefundClaim {
  readonly from: number;
  readonly to: number;
  readonly amount: bigint;
}

export interface CircleState {
  readonly params: CircleParams;
  readonly status: "forming" | "active" | "closed";
  readonly round: number;
  readonly members: readonly Member[];
  readonly fallbackOrder: readonly number[];
  readonly organiserBalance: bigint;
  readonly lpBalance: bigint;
  readonly bond: bigint;
  readonly pool: bigint;
  readonly currentRound: Round | null;
  readonly retryWinner: number | null;
  readonly defaults: readonly DefaultRecord[];
  readonly refundClaims: readonly RefundClaim[];
  readonly advancePayments: readonly RefundClaim[];
}

export type CircleEvent =
  | {
      readonly type: "create";
      readonly params: CircleParams;
      readonly members: readonly Pick<Member, "balance" | "vouched">[];
      readonly organiserBalance: bigint;
      readonly bond: bigint;
      readonly fallbackOrder: readonly number[];
    }
  | {
      readonly type: "join";
      readonly memberIndex: number;
      readonly vouched?: boolean;
    }
  | { readonly type: "start" }
  | {
      readonly type: "openRound";
      readonly winner: number;
      readonly now: bigint;
      readonly organiserSigned: boolean;
      readonly organiserSignatureDeadline: bigint;
      readonly paymentHashes: readonly PaymentHash[];
    }
  | {
      readonly type: "claimDefault" | "settleDefault";
      readonly memberIndex: number;
      readonly winner: number;
      readonly now: bigint;
    }
  | {
      readonly type: "answerClaim";
      readonly memberIndex: number;
      readonly preimage: Uint8Array;
      readonly now: bigint;
    }
  | {
      readonly type: "retryRound";
      readonly winner: number;
      readonly now: bigint;
    }
  | {
      readonly type: "closeRound";
      readonly winner: number;
      readonly paidMembers: readonly number[];
    }
  | { readonly type: "topUpBond"; readonly amount: bigint }
  | { readonly type: "fullCollateral"; readonly memberIndex: number }
  | {
      readonly type: "leaveBeforeReceiving" | "leaveAfterReceiving";
      readonly memberIndex: number;
    }
  | { readonly type: "closeCircle" };

const activeMember = (member: Member): boolean => member.joined && !member.left;
export const eligibleWinner = (member: Member): boolean =>
  activeMember(member) && !member.received;

function memberAt(state: CircleState, index: number): Member {
  requireThat(Number.isInteger(index), "Invalid member index");
  const member = state.members[index];
  requireThat(member, "Unknown member");
  return member;
}

function updateMember(
  members: readonly Member[],
  index: number,
  member: Member,
): Member[] {
  return members.map((previous, position) =>
    position === index ? member : previous,
  );
}

function remainingRounds(state: CircleState): number {
  return state.members.filter(eligibleWinner).length;
}

function defaulted(state: CircleState, memberIndex: number): boolean {
  return state.defaults.some((record) => record.memberIndex === memberIndex);
}

function collateralTarget(state: CircleState, memberIndex: number): bigint {
  const required = depositRequired(
    state.params,
    memberAt(state, memberIndex),
    remainingRounds(state) - 1,
  );
  return defaulted(state, memberIndex)
    ? larger(required, state.params.baseDeposit)
    : required;
}

function assertCoverage(state: CircleState): CircleState {
  const reservedWinner = state.currentRound?.winner ?? state.retryWinner;
  const futureOwed =
    reservedWinner === null
      ? 0n
      : owed(state.params, remainingRounds(state) - 1);
  const committed = state.members.reduce((total, member, index) => {
    return (
      total +
      uncovered({
        owed: index === reservedWinner ? futureOwed : member.owed,
        deposit: member.deposit,
      })
    );
  }, 0n);
  requireThat(committed <= state.bond, "Bond limit exceeded");
  return state;
}

/** Required coverage for the candidate's obligation and existing liabilities. */
export function bondRequired(
  state: CircleState,
  candidateWinner: number,
): bigint {
  const candidate = memberAt(state, candidateWinner);
  requireThat(
    eligibleWinner(candidate),
    "Winner has already received or is ineligible",
  );
  const remaining = remainingRounds(state) - 1;
  // Model the candidate's liability with the collateral that stays locked after payout.
  const deposit = depositRequired(state.params, candidate, remaining);
  return state.members.reduce(
    (sum, member, index) =>
      sum +
      (index === candidateWinner
        ? uncovered({ owed: owed(state.params, remaining), deposit })
        : uncovered(member)),
    0n,
  );
}

export function bondLimitOk(
  state: CircleState,
  candidateWinner: number,
): boolean {
  const reservedWinner = state.currentRound?.winner ?? state.retryWinner;
  return (
    eligibleWinner(memberAt(state, candidateWinner)) &&
    (reservedWinner === null || reservedWinner === candidateWinner) &&
    bondRequired(state, candidateWinner) <= state.bond
  );
}

export function fullCollateralTopUp(
  state: CircleState,
  index: number,
): bigint | null {
  const member = memberAt(state, index);
  if (
    state.status !== "active" ||
    state.currentRound ||
    (state.retryWinner !== null && state.retryWinner !== index) ||
    !member.vouched ||
    !eligibleWinner(member)
  )
    return null;
  return positive(
    owed(state.params, remainingRounds(state) - 1) - member.deposit,
  );
}

function createCircle(
  event: Extract<CircleEvent, { type: "create" }>,
): CircleState {
  const { params, bond, fallbackOrder } = event;
  requireThat(
    Number.isInteger(params.n) && params.n >= 5 && params.n <= 20,
    "Circle must have 5 to 20 members",
  );
  requireThat(
    event.members.length === params.n,
    "Member roster size must match the circle",
  );
  requireThat(
    fallbackOrder.length === params.n &&
      new Set(fallbackOrder).size === params.n &&
      fallbackOrder.every(
        (index) => Number.isInteger(index) && index >= 0 && index < params.n,
      ),
    "Fallback order must contain every member once",
  );
  checkAmount(params.baseDeposit, "Base deposit");
  checkAmount(params.commission, "Commission");
  checkAmount(params.window, "Payment window");
  checkAmount(params.challengeWindow, "Challenge window");
  checkAmount(event.organiserBalance, "Organiser balance");
  checkAmount(bond, "Bond");
  fee(params, 0);
  depositRequired(params, { vouched: true }, 0);
  requireThat(
    params.contribution > 0n && params.window > 0n,
    "Contribution and window must be positive",
  );
  requireThat(
    bond * 2n >= owed(params, params.n - 1),
    "Initial bond must cover at least half a pot",
  );
  requireThat(event.organiserBalance >= bond, "Insufficient organiser balance");
  return {
    params: { ...params },
    status: "forming",
    round: 1,
    members: event.members.map(({ balance, vouched }) => {
      checkAmount(balance, "Member balance");
      return {
        balance,
        vouched,
        deposit: 0n,
        owed: 0n,
        joined: false,
        received: false,
        left: false,
      };
    }),
    fallbackOrder: [...fallbackOrder],
    organiserBalance: event.organiserBalance - bond,
    lpBalance: 0n,
    bond,
    pool: 0n,
    currentRound: null,
    retryWinner: null,
    defaults: [],
    refundClaims: [],
    advancePayments: [],
  };
}

function currentRound(state: CircleState, winner?: number): Round {
  const round = state.currentRound;
  requireThat(
    state.status === "active" &&
      round &&
      (winner === undefined || round.winner === winner),
    "No such active round",
  );
  return round;
}

function credited(state: CircleState, index: number): boolean {
  return state.defaults.some(
    (item) =>
      item.round === state.round && item.memberIndex === index && item.credited,
  );
}

export function contributors(state: CircleState, winner: number): number[] {
  return state.members.flatMap((member, index) =>
    index !== winner && activeMember(member) && !credited(state, index)
      ? [index]
      : [],
  );
}

function openRound(
  state: CircleState,
  event: Extract<CircleEvent, { type: "openRound" }>,
): CircleState {
  const { winner, paymentHashes, now } = event;
  requireThat(
    state.status === "active" && !state.currentRound,
    "Circle cannot open another round",
  );
  requireThat(
    state.retryWinner === null || state.retryWinner === winner,
    "Retry must retain the winner",
  );
  checkAmount(now, "Timestamp");
  checkAmount(event.organiserSignatureDeadline, "Organiser signature deadline");
  const candidate = memberAt(state, winner);
  requireThat(
    eligibleWinner(candidate),
    "Winner has already received or is ineligible",
  );
  const fallback = state.fallbackOrder.find((index) =>
    eligibleWinner(memberAt(state, index)),
  );
  requireThat(
    event.organiserSigned ||
      (now >= event.organiserSignatureDeadline && winner === fallback),
    "Organiser signature or eligible fallback is required",
  );

  const requiredPayments = contributors(state, winner);
  requireThat(
    paymentHashes.length === requiredPayments.length &&
      new Set(paymentHashes.map((item) => item.memberIndex)).size ===
        requiredPayments.length &&
      new Set(paymentHashes.map((item) => item.hash.toLowerCase())).size ===
        requiredPayments.length &&
      paymentHashes.every(
        (item) =>
          requiredPayments.includes(item.memberIndex) &&
          /^0x[0-9a-f]{64}$/i.test(item.hash),
      ),
    "Provide one distinct payment hash for every outstanding contributor",
  );

  requireThat(bondLimitOk(state, winner), "Bond limit exceeded");
  const assessment = fee(
    state.params,
    state.retryWinner === null ? remainingRounds(state) - 1 : 0,
  );
  const topUp = positive(collateralTarget(state, winner) - candidate.deposit);
  requireThat(
    candidate.balance >= topUp + assessment.fee,
    "Insufficient winner balance for deposit and fee",
  );
  return {
    ...state,
    members: updateMember(state.members, winner, {
      ...candidate,
      balance: candidate.balance - topUp - assessment.fee,
      deposit: candidate.deposit + topUp,
    }),
    pool: state.pool + assessment.poolCut,
    lpBalance: state.lpBalance + assessment.lpCut,
    currentRound: {
      winner,
      deadline: now + state.params.window,
      paymentHashes: paymentHashes.map((item) => ({ ...item })),
      claims: [],
      answeredClaims: [],
    },
    retryWinner: null,
  };
}

/** Account for a validated default. The event reducer checks deadlines and claims. */
export function settleDefault(
  state: CircleState,
  memberIndex: number,
): CircleState {
  const round = currentRound(state);
  const member = memberAt(state, memberIndex);
  requireThat(
    contributors(state, round.winner).includes(memberIndex),
    "Default must name an outstanding contributor",
  );
  requireThat(
    !state.defaults.some(
      (record) =>
        record.round === state.round && record.memberIndex === memberIndex,
    ),
    "Default has already been settled this round",
  );
  const winner = memberAt(state, round.winner);
  const contribution = state.params.contribution;
  const bondUsed = positive(contribution - member.deposit);
  const depositUsed = contribution - bondUsed;
  requireThat(state.bond >= bondUsed, "Insufficient bond to settle default");
  const isCredit = member.received;
  requireThat(
    !isCredit || member.owed >= contribution,
    "Member has no remaining contribution to cover",
  );
  const members = updateMember(
    updateMember(state.members, memberIndex, {
      ...member,
      deposit: member.deposit - depositUsed,
      owed: member.owed - (isCredit ? contribution : 0n),
    }),
    round.winner,
    { ...winner, balance: winner.balance + contribution },
  );
  return assertCoverage({
    ...state,
    members,
    bond: state.bond - bondUsed,
    defaults: [
      ...state.defaults,
      {
        round: state.round,
        memberIndex,
        depositUsed,
        bondUsed,
        credited: isCredit,
      },
    ],
    currentRound: {
      ...round,
      claims: round.claims.filter((claim) => claim.memberIndex !== memberIndex),
    },
  });
}

function releaseExcess(params: CircleParams, member: Member): Member {
  const remaining = Number(member.owed / params.contribution);
  // Owed balances are exact multiples of the contribution. This division has no remainder.
  const release = positive(
    member.deposit - depositRequired(params, member, remaining),
  );
  return {
    ...member,
    balance: member.balance + release,
    deposit: member.deposit - release,
  };
}

function finishRound(
  state: CircleState,
  event: Extract<CircleEvent, { type: "closeRound" }>,
): CircleState {
  const round = currentRound(state, event.winner);
  requireThat(
    round.claims.length === 0,
    "Resolve default claims before closing",
  );
  const expected = contributors(state, round.winner);
  requireThat(
    event.paidMembers.length === expected.length &&
      new Set(event.paidMembers).size === expected.length &&
      event.paidMembers.every((index) => expected.includes(index)),
    "Round needs every outstanding contribution",
  );
  const { contribution, commission } = state.params;
  const members = state.members.map((member, index) => {
    if (index === round.winner) {
      const balance =
        member.balance + owed(state.params, expected.length) - commission;
      requireThat(balance >= 0n, "Insufficient winner balance for commission");
      return releaseExcess(state.params, {
        ...member,
        balance,
        received: true,
        owed: owed(state.params, remainingRounds(state) - 1),
      });
    }
    if (!activeMember(member)) return member;
    if (!expected.includes(index))
      return member.received ? releaseExcess(state.params, member) : member;
    requireThat(
      member.balance >= contribution,
      "Insufficient member balance for contribution",
    );
    const updated = { ...member, balance: member.balance - contribution };
    if (!member.received) return updated;
    requireThat(
      member.owed >= contribution,
      "Member has no remaining contribution to pay",
    );
    return releaseExcess(state.params, {
      ...updated,
      owed: member.owed - contribution,
    });
  });
  return {
    ...state,
    members,
    organiserBalance: state.organiserBalance + commission,
    round: state.round + 1,
    currentRound: null,
    advancePayments: state.advancePayments.filter(
      (entry) => entry.to !== round.winner,
    ),
  };
}

function betweenRounds(state: CircleState): void {
  requireThat(
    state.status === "active" &&
      !state.currentRound &&
      state.retryWinner === null,
    "Leave between completed rounds",
  );
}

export function leaveBeforeReceiving(state: CircleState, memberIndex: number) {
  betweenRounds(state);
  const member = memberAt(state, memberIndex);
  requireThat(
    eligibleWinner(member),
    "Only a member who has yet to receive can forfeit a slot",
  );
  const contribution = state.params.contribution;
  const refundClaims = state.members.flatMap((other, index) =>
    other.received
      ? [{ from: index, to: memberIndex, amount: contribution }]
      : [],
  );
  for (const payment of state.advancePayments) {
    if (payment.to === memberIndex) {
      refundClaims.push({
        from: memberIndex,
        to: payment.from,
        amount: payment.amount,
      });
    }
  }
  const members = state.members.map((other, index) => {
    if (index === memberIndex) return { ...member, deposit: 0n, left: true };
    if (!activeMember(other) || !other.received) return other;
    requireThat(
      other.owed >= contribution,
      "Missing contribution for the forfeited round",
    );
    return releaseExcess(state.params, {
      ...other,
      owed: other.owed - contribution,
    });
  });
  const next = assertCoverage({
    ...state,
    members,
    pool: state.pool + member.deposit,
    refundClaims: [...state.refundClaims, ...refundClaims],
    advancePayments: state.advancePayments.filter(
      (entry) => entry.to !== memberIndex,
    ),
  });
  return { state: next, refundClaims };
}

export function leaveAfterReceiving(
  state: CircleState,
  memberIndex: number,
): CircleState {
  betweenRounds(state);
  const member = memberAt(state, memberIndex);
  requireThat(
    activeMember(member) && member.received,
    "Member must already have received",
  );
  const { contribution } = state.params;
  requireThat(
    member.owed === owed(state.params, remainingRounds(state)),
    "Outstanding contributions do not match remaining winners",
  );
  requireThat(
    member.balance + member.deposit >= member.owed,
    "Member must prepay all remaining contributions",
  );
  // Pay each remaining winner directly at exit. Future rounds omit the departed payer.
  const members = state.members.map((other, index) => {
    if (index === memberIndex) {
      return {
        ...member,
        left: true,
        balance: member.balance + member.deposit - member.owed,
        deposit: 0n,
        owed: 0n,
      };
    }
    return eligibleWinner(other)
      ? { ...other, balance: other.balance + contribution }
      : other;
  });
  const payments = state.members.flatMap((other, to) =>
    eligibleWinner(other)
      ? [{ from: memberIndex, to, amount: contribution }]
      : [],
  );
  return assertCoverage({
    ...state,
    members,
    advancePayments: [...state.advancePayments, ...payments],
  });
}

export function closeCircle(state: CircleState) {
  betweenRounds(state);
  requireThat(
    remainingRounds(state) === 0 &&
      state.members.every((member) => member.owed === 0n),
    "Finish all rounds before closing the circle",
  );
  const eligible = state.members.map(
    (member, index) => member.received && !defaulted(state, index),
  );
  const { share, dust } = splitSurplus(
    state.pool,
    eligible.filter(Boolean).length,
  );
  return {
    members: state.members.map((member, memberIndex) => ({
      memberIndex,
      deposit: member.deposit,
      surplus: eligible[memberIndex] ? share : 0n,
    })),
    dust,
    bondRelease: state.bond,
    refundClaims: [...state.refundClaims],
  };
}

/** Apply an authenticated event. Chain and Fiber adapters supply signer and payment evidence. */
export async function applyEvent(
  state: CircleState | null,
  event: CircleEvent,
): Promise<CircleState> {
  if (event.type === "create") {
    requireThat(state === null, "Circle already exists");
    return createCircle(event);
  }
  requireThat(
    state && state.status !== "closed",
    "Circle is missing or closed",
  );
  switch (event.type) {
    case "join": {
      const member = memberAt(state, event.memberIndex);
      requireThat(
        state.status === "forming" && !member.joined,
        "Member cannot join",
      );
      const deposit = state.params.baseDeposit;
      requireThat(
        member.balance >= deposit,
        "Insufficient member balance for base deposit",
      );
      return {
        ...state,
        members: updateMember(state.members, event.memberIndex, {
          ...member,
          vouched: event.vouched ?? member.vouched,
          joined: true,
          deposit,
          balance: member.balance - deposit,
        }),
      };
    }
    case "start":
      requireThat(
        state.status === "forming" && state.members.every(activeMember),
        "Circle must be full before starting",
      );
      return { ...state, status: "active" };
    case "openRound":
      return assertCoverage(openRound(state, event));
    case "claimDefault": {
      const round = currentRound(state, event.winner);
      requireThat(
        event.now >= round.deadline &&
          contributors(state, round.winner).includes(event.memberIndex),
        "Claim must name an outstanding contributor after the deadline",
      );
      requireThat(
        !round.claims.some((item) => item.memberIndex === event.memberIndex) &&
          !round.answeredClaims.includes(event.memberIndex) &&
          !state.defaults.some(
            (item) =>
              item.round === state.round &&
              item.memberIndex === event.memberIndex,
          ),
        "Duplicate default claim",
      );
      return {
        ...state,
        currentRound: {
          ...round,
          claims: [
            ...round.claims,
            {
              memberIndex: event.memberIndex,
              challengeUntil: event.now + state.params.challengeWindow,
            },
          ],
        },
      };
    }
    case "answerClaim": {
      const round = currentRound(state);
      const claim = round.claims.find(
        (item) => item.memberIndex === event.memberIndex,
      );
      const hash = round.paymentHashes.find(
        (item) => item.memberIndex === event.memberIndex,
      )?.hash;
      requireThat(
        claim &&
          event.now >= round.deadline &&
          event.now < claim.challengeUntil,
        "Challenge is unavailable",
      );
      requireThat(
        event.preimage.length === 32 &&
          hash?.toLowerCase() === (await commit(event.preimage)),
        "Preimage does not match",
      );
      return {
        ...state,
        currentRound: {
          ...round,
          claims: round.claims.filter((item) => item !== claim),
          answeredClaims: [...round.answeredClaims, event.memberIndex],
        },
      };
    }
    case "settleDefault": {
      const round = currentRound(state, event.winner);
      const claim = round.claims.find(
        (item) => item.memberIndex === event.memberIndex,
      );
      requireThat(
        claim && event.now >= claim.challengeUntil,
        "Default challenge is still open or missing",
      );
      return settleDefault(state, event.memberIndex);
    }
    case "retryRound": {
      const round = currentRound(state, event.winner);
      requireThat(
        event.now >= round.deadline &&
          round.claims.length === 0 &&
          round.answeredClaims.length === 0,
        "Round cannot be retried yet",
      );
      return { ...state, currentRound: null, retryWinner: round.winner };
    }
    case "closeRound":
      return assertCoverage(finishRound(state, event));
    case "topUpBond":
      checkAmount(event.amount, "Bond top-up");
      requireThat(
        event.amount > 0n && state.organiserBalance >= event.amount,
        "Insufficient organiser balance for bond top-up",
      );
      return {
        ...state,
        organiserBalance: state.organiserBalance - event.amount,
        bond: state.bond + event.amount,
      };
    case "fullCollateral": {
      const amount = fullCollateralTopUp(state, event.memberIndex);
      const member = memberAt(state, event.memberIndex);
      requireThat(
        amount !== null && member.balance >= amount,
        "Full collateral unavailable",
      );
      return assertCoverage({
        ...state,
        members: updateMember(state.members, event.memberIndex, {
          ...member,
          vouched: false,
          deposit: member.deposit + amount,
          balance: member.balance - amount,
        }),
      });
    }
    case "leaveBeforeReceiving":
      return leaveBeforeReceiving(state, event.memberIndex).state;
    case "leaveAfterReceiving":
      return leaveAfterReceiving(state, event.memberIndex);
    case "closeCircle": {
      const payouts = closeCircle(state);
      const members = state.members.map((member, index) => {
        const payout = payouts.members[index];
        requireThat(payout, "Missing close-out payout");
        const refund = payouts.refundClaims.reduce(
          (net, claim) =>
            net +
            (claim.to === index ? claim.amount : 0n) -
            (claim.from === index ? claim.amount : 0n),
          0n,
        );
        const balance =
          member.balance + payout.deposit + payout.surplus + refund;
        requireThat(balance >= 0n, "Insufficient balance for leave refunds");
        return { ...member, balance, deposit: 0n };
      });
      return {
        ...state,
        members,
        status: "closed",
        organiserBalance: state.organiserBalance + payouts.bondRelease,
        lpBalance: state.lpBalance + payouts.dust,
        pool: 0n,
        bond: 0n,
        refundClaims: [],
      };
    }
  }
}
