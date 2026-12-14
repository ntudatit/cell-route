import {
  anchoredDraw,
  commit,
  depositRequired,
  draw,
  fee,
} from "@fibercircle/rules";
import type { Applicant, Circle, Round, Terms } from "./api";

export const CKB = "0x" + "0".repeat(64);
export const rusdScript = {
  codeHash:
    "0x1142755a044bf2ee358cba9f2da187ce928c91cd4dc8692ded0337efa677d21a" as const,
  hashType: "type" as const,
  args: "0x878fcc6f1f08d48e87bb1c3b3d5083f23f8a39c5d5c764f253b55b998526439b",
};
export const RUSD =
  "0x45b32a2bc4285d0a09678eb11960ddc8707bc2779887a09d482e9bfe9a2cdf52";
const unit = 100_000_000n;

export function assetLabel(asset: string): string {
  if (asset === RUSD) return "RUSD";
  if (asset === CKB) return "CKB";
  return "UDT";
}

export function parseAmount(value: string): bigint {
  const parsed = /^(\d{1,31})(?:[.,](\d{1,8}))?$/.exec(value.trim());
  if (!parsed) throw new RangeError("amount");
  const amount =
    BigInt(parsed[1]!) * unit + BigInt((parsed[2] ?? "").padEnd(8, "0"));
  if (amount >= 1n << 128n) throw new RangeError("amount");
  return amount;
}

export function amountText(
  amount: string | bigint,
  asset: string,
  locale: string,
): string {
  const sum = BigInt(amount);
  const divisor = asset === RUSD || asset === CKB ? unit : 1n;
  const quotient = new Intl.NumberFormat(locale).format(sum / divisor);
  const remainder = (sum % divisor)
    .toString()
    .padStart(8, "0")
    .replace(/0+$/, "");
  return remainder
    ? quotient + (locale === "vi" ? "," : ".") + remainder
    : quotient;
}

export function totalText(
  amount: string | bigint,
  asset: string,
  locale: string,
): string {
  return amountText(amount, asset, locale) + " " + assetLabel(asset);
}

export function requestQuote(
  params: Terms,
  round: number,
  member: Applicant,
  hasDefault: boolean,
) {
  const remaining = params.n - round;
  const money = { ...params, contribution: BigInt(params.contribution) };
  const required = depositRequired(
    money,
    { vouched: Boolean(member.position?.vouched) },
    remaining,
  );
  const base = BigInt(params.baseDeposit);
  const target = hasDefault && required < base ? base : required;
  const current = BigInt(member.position?.deposit ?? "0");
  return {
    ...fee(money, remaining),
    required: target,
    topUp: current < target ? target - current : 0n,
  };
}

export function hexBytes(text: string): Uint8Array<ArrayBuffer> {
  const digits = text.replace(/^0x/, "");
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(digits)) throw new RangeError("hex");
  return Uint8Array.from(digits.match(/../g)!, (pair) =>
    Number.parseInt(pair, 16),
  );
}

export async function verifyDraw(
  circle: Pick<Circle, "id" | "fallbackOrder" | "applicants">,
  round: Round,
): Promise<boolean> {
  if (!round.seed || round.winner === null) return false;
  const seed = hexBytes(round.seed);
  if (seed.length !== 32 || (await commit(seed)) !== round.commit) return false;
  const anchored = round.drawId
    ? await anchoredDraw(seed, round.drawId, round.number, round.requests)
    : null;
  if (
    anchored &&
    (anchored.proof !== round.drawProof ||
      anchored.transcript !== round.drawTranscript)
  )
    return false;
  const result = anchored
    ? anchored.winner
    : await draw(seed, circle.id, round.number, round.requests);
  return (
    round.winner ===
    (result ??
      circle.fallbackOrder.find((index) =>
        circle.applicants.some(
          (member) =>
            member.index === index &&
            member.position &&
            !member.position.received,
        ),
      ))
  );
}

export function matchesPaymentWindow(
  circle: Circle,
  round: Round,
  invoice: Pick<import("./api").Relay, "memberIndex" | "hash">,
  now: number,
): boolean {
  const state = circle.chain.state;
  return (
    round.phase === "collecting" &&
    round.deadline !== null &&
    now < round.deadline &&
    circle.chain.status === "matched" &&
    state?.phase === "open" &&
    state.number === round.number &&
    state.winner === round.winner &&
    BigInt(state.deadline) > BigInt(now) &&
    state.payments.some(
      (item) =>
        item.memberIndex === invoice.memberIndex && item.hash === invoice.hash,
    )
  );
}

export function shortAddress(address: string): string {
  return address.length > 20
    ? address.slice(0, 9) + "…" + address.slice(-5)
    : address;
}

export function dateText(time: number | null, locale: string): string {
  return time === null
    ? "—"
    : new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(time * 1000));
}
