export interface Wallet {
  address: string;
  lockHash: string;
}

export interface Signature {
  identity: string;
  signType: string;
  signature: string;
}

export interface Session {
  token: string;
  expiresAt: number;
  wallet: Wallet;
}

export interface Terms {
  n: number;
  contribution: string;
  baseDeposit: string;
  commission: string;
  window: string | number;
  challengeWindow: string | number;
  feeRateBp: number;
  lpShareBp: number;
  depositShareBp: number;
}

export type Decision = "pending" | "approved" | "rejected";
export type InvoiceStatus =
  "pending" | "held" | "settled" | "cancelled" | "refunded";
export type Phase =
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

export interface Applicant extends Wallet {
  fiberKey: string;
  decision: Decision;
  index: number | null;
  position: {
    deposit: string;
    owed: string;
    received: boolean;
    vouched: boolean;
  } | null;
}

export interface InvoiceProgress {
  memberIndex: number;
  hash: string;
  status: InvoiceStatus;
  paidReported: boolean;
}

export interface Round {
  number: number;
  attempt: number;
  phase: Phase;
  commit: string;
  drawId?: string | null;
  drawProof?: string | null;
  drawTranscript?: string | null;
  commission?: {
    hash: string | null;
    confirmed: boolean;
    receipt: string | null;
  } | null;
  seed: string | null;
  requests: (Signature & { memberIndex: number })[];
  requestClosesAt: number;
  requestMessage: string | null;
  winner: number | null;
  organiserApproved: boolean;
  bondAvailable?: {
    required: string;
    available: string;
    topUp: string | null;
  } | null;
  deadline: number | null;
  challengeUntil: number | null;
  outstanding: number[];
  invoices: InvoiceProgress[];
}

export interface Circle {
  listed?: boolean;
  id: string;
  name: string;
  organiser: Wallet;
  asset: string;
  liquidityProvider: string;
  params: Terms;
  period: number;
  requestWindow: number;
  nextRequestsAt: number | null;
  status: "forming" | "active" | "closed";
  chainId: string | null;
  roundNumber: number;
  fallbackOrder: number[];
  bond: string;
  pool: string;
  defaults: {
    round: number;
    memberIndex: number;
    depositUsed: string;
    bondUsed: string;
    credited: boolean;
  }[];
  applicants: Applicant[];
  round: Round | null;
  chain: {
    status: "pending" | "matched" | "mismatch" | "missing" | "unavailable";
    differences: string[];
    state?: {
      status?: Circle["status"];
      members?: { lockHash: string }[];
      draw?: { commitment: string } | null;
      phase: "idle" | "open" | "retry";
      number: number;
      winner: number | null;
      deadline: string;
      payments: { memberIndex: number; hash: string }[];
    };
  };
}

export interface Invitation {
  id: string;
  name: string;
  params: Terms;
  asset: string;
  organiser: Wallet;
  period: number;
}

export interface PublicCircle extends Omit<Invitation, "organiser"> {
  organiser: Pick<Wallet, "address">;
  status: Circle["status"];
  approved: number;
}

export interface Membership {
  id: string;
  decision: Decision;
  memberIndex: number | null;
}

export interface HistoryEvent {
  id: number;
  at: number;
  type: string;
  details: Record<string, unknown>;
}

export interface Relay {
  memberIndex: number;
  hash: string;
  invoice: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class CoordinatorApi {
  constructor(readonly base: string) {}

  onUnauthorized?: (session: Session) => void;

  async call<T>(
    path: string,
    session?: Session | null,
    data?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (session) headers.Authorization = `Bearer ${session.token}`;
    if (data !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(this.base.replace(/\/$/, "") + "/v1" + path, {
      method: data === undefined ? "GET" : "POST",
      headers,
      body: data === undefined ? undefined : JSON.stringify(data),
      signal,
      cache: "no-store",
    });
    if (session && response.status === 401) this.onUnauthorized?.(session);
    const result = (await response.json().catch(() => {
      // Vite can return an empty proxy error and static hosts can serve index.html.
      throw new ApiError(503, "Invalid coordinator response");
    })) as T & { error?: string };
    if (!response.ok)
      throw new ApiError(response.status, result.error ?? "Coordinator error");
    return result;
  }

  challenge(address: string) {
    return this.call<{
      challengeId: string;
      message: string;
      expiresAt: number;
    }>("/auth/challenge", null, { address });
  }

  authenticate(challengeId: string, signature: Signature) {
    return this.call<Session>("/auth/session", null, {
      challengeId,
      signature,
    });
  }
}

export function circlePath(id: string, suffix = ""): string {
  return `/circles/${encodeURIComponent(id)}${suffix}`;
}

export function roundRef(round: Round) {
  return { round: round.number, attempt: round.attempt };
}

export function readLocal<T>(
  key: string,
  fallback: T,
  storage: Storage = localStorage,
): T {
  try {
    const value = storage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}
