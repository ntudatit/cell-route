const basisPoints = 10_000n;

export interface MoneyParams {
  readonly contribution: bigint;
  readonly feeRateBp: number;
  readonly lpShareBp: number;
  readonly depositShareBp: number;
}

export function requireThat(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new RangeError(message);
}

export function checkAmount(amount: bigint, name: string): void {
  requireThat(
    typeof amount === "bigint" && amount >= 0n,
    name + " must be a nonnegative bigint",
  );
}

function rate(value: number): bigint {
  requireThat(
    Number.isInteger(value) && value >= 0 && value <= 10_000,
    "Invalid basis points",
  );
  return BigInt(value);
}

export function owed(
  params: Pick<MoneyParams, "contribution">,
  roundsRemaining: number,
): bigint {
  checkAmount(params.contribution, "Contribution");
  requireThat(
    Number.isSafeInteger(roundsRemaining) && roundsRemaining >= 0,
    "Invalid remaining rounds",
  );
  return params.contribution * BigInt(roundsRemaining);
}

export function fee(params: MoneyParams, roundsRemaining: number) {
  // Round the fee down once, after multiplying by all remaining rounds.
  const amount =
    (owed(params, roundsRemaining) * rate(params.feeRateBp)) / basisPoints;
  // Round the LP cut down. The pool gets the full remainder.
  const lpCut = (amount * rate(params.lpShareBp)) / basisPoints;
  return { fee: amount, lpCut, poolCut: amount - lpCut };
}

export function depositRequired(
  params: MoneyParams,
  member: { readonly vouched: boolean },
  roundsRemaining: number,
): bigint {
  const numerator =
    owed(params, roundsRemaining) *
    (member.vouched ? rate(params.depositShareBp) : basisPoints);
  // Round up to the next base unit so a fractional requirement stays covered.
  return (numerator + basisPoints - 1n) / basisPoints;
}

export function uncovered(member: {
  readonly owed: bigint;
  readonly deposit: bigint;
}): bigint {
  checkAmount(member.owed, "Amount owed");
  checkAmount(member.deposit, "Deposit");
  return positive(member.owed - member.deposit);
}

export const positive = (amount: bigint): bigint => (amount > 0n ? amount : 0n);
export const larger = (left: bigint, right: bigint): bigint =>
  left > right ? left : right;

export function splitSurplus(pool: bigint, eligible: number) {
  checkAmount(pool, "Surplus pool");
  requireThat(
    Number.isSafeInteger(eligible) && eligible >= 0,
    "Invalid eligible member count",
  );
  if (eligible === 0) return { share: 0n, dust: pool };
  // Round each eligible share down and assign every undistributed unit to the LP.
  const share = pool / BigInt(eligible);
  return { share, dust: pool - share * BigInt(eligible) };
}
