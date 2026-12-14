import type { CircleState } from "@fibercircle/rules";

export interface Wallet {
  address: string;
  lockHash: string;
}

export interface WalletSignature {
  identity: string;
  signType: string;
  signature: string;
}

export interface WalletVerifier {
  resolve(address: string): Promise<Wallet | null>;
  verify(
    message: string,
    signature: WalletSignature,
    wallet: Wallet,
  ): Promise<boolean>;
}

export interface Applicant extends Wallet {
  fiberKey: string;
  decision: "pending" | "approved" | "rejected";
  index: number | null;
}

export interface Request extends WalletSignature {
  memberIndex: number;
}

export type InvoiceStatus =
  "pending" | "held" | "settled" | "cancelled" | "refunded";

export interface InvoiceInput {
  memberIndex: number;
  hash: string;
  invoice: string;
}

export interface Invoice extends InvoiceInput {
  status: InvoiceStatus;
  paidReported: boolean;
}

export type VerifyInvoice = (
  invoice: InvoiceInput,
  terms: { payee: string; amount: bigint; asset: string; deadline: number },
) => Promise<void>;

export interface ScheduledRound {
  number: number;
  attempt: number;
  phase:
    | "awaiting-commit"
    | "requests"
    | "awaiting-invoices"
    | "collecting"
    | "settling"
    | "commission"
    | "awaiting-close"
    | "refunding"
    | "challenge"
    | "needs-review";
  seed: string;
  commit: string;
  drawId?: string;
  drawProof?: string;
  drawTranscript?: string;
  commissionInvoice?: { hash: string; invoice: string; payee: string };
  commissionConfirmed?: boolean;
  requests: Request[];
  winner: number | null;
  requestClosesAt: number;
  organiserApproved: boolean;
  invoices: Invoice[];
  deadline: number | null;
  remindAt: number | null;
  challengeUntil: number | null;
}

export interface Circle {
  listed?: boolean;
  id: string;
  revision: number;
  name: string;
  organiser: Wallet;
  asset: string;
  liquidityProvider: string;
  chainId: string | null;
  state: CircleState;
  applicants: Applicant[];
  invite: string | null;
  period: number;
  requestWindow: number;
  nextRequestsAt: number | null;
  round: ScheduledRound | null;
  usedInvoiceHashes: string[];
}

export interface TimelineEvent {
  at: number;
  type: string;
  details: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function requireApi(
  condition: unknown,
  status: number,
  message: string,
): asserts condition {
  if (!condition) throw new ApiError(status, message);
}

export const ckbAsset = "0x" + "0".repeat(64);

export function drawMessage(
  id: string,
  round: number,
  commitment: string,
): string {
  return `FiberCircle draw request\nCircle: ${id}\nRound: ${round}\nCommit: ${commitment}`;
}

export function commissionReceipt(
  circle: Circle,
  round: ScheduledRound,
  hash: string,
): string {
  return [
    "FiberCircle commission received",
    `Circle: ${circle.id}`,
    `Type ID: ${circle.chainId ?? "pending"}`,
    `Round: ${round.number}`,
    `Attempt: ${round.attempt}`,
    `Asset: ${circle.asset}`,
    `Amount: ${circle.state.params.commission}`,
    `Invoice hash: ${hash}`,
  ].join("\n");
}
