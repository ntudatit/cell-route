import { randomBytes, randomUUID } from "node:crypto";
import {
  anchoredDraw,
  applyEvent,
  bondRequired,
  closeCircle,
  commit,
  contributors,
  draw,
  eligibleWinner,
  fullCollateralTopUp,
  owed,
  type CircleParams,
} from "@fibercircle/rules";
import { reconcile, type FindCircle } from "./chain.js";
import {
  ApiError,
  ckbAsset,
  commissionReceipt,
  drawMessage,
  requireApi,
  type Circle,
  type Invoice,
  type InvoiceInput,
  type InvoiceStatus,
  type ScheduledRound,
  type TimelineEvent,
  type VerifyInvoice,
  type Wallet,
  type WalletSignature,
  type WalletVerifier,
} from "./model.js";
import type { Repository } from "./store.js";

export interface CircleInput {
  listed?: boolean;
  name: string;
  params: CircleParams;
  asset: string;
  liquidityProvider: string;
  bond: bigint;
  fallbackOrder: number[];
  period: number;
  requestWindow: number;
}

type Emit = (type: string, details?: TimelineEvent["details"]) => void;
type RoundRef = { number: number; attempt: number };

export class Coordinator {
  constructor(
    readonly store: Repository,
    readonly wallets: WalletVerifier,
    readonly verifyInvoice: VerifyInvoice,
    readonly now: () => number,
  ) {}

  async get(id: string): Promise<Circle> {
    const circle = await this.store.circle(id);
    requireApi(circle, 404, "Circle not found");
    return circle;
  }

  #member(circle: Circle, wallet: Wallet): number {
    const member = circle.applicants.find(
      (item) => item.lockHash === wallet.lockHash,
    );
    requireApi(
      member?.decision === "approved" && member.index !== null,
      403,
      "Approved member required",
    );
    return member.index;
  }

  #organiser(circle: Circle, wallet: Wallet): void {
    requireApi(
      circle.organiser.lockHash === wallet.lockHash,
      403,
      "Organiser required",
    );
  }

  async visible(id: string, wallet: Wallet): Promise<Circle> {
    const circle = await this.get(id);
    requireApi(
      circle.organiser.lockHash === wallet.lockHash ||
        circle.applicants.some(
          (member) =>
            member.lockHash === wallet.lockHash &&
            member.decision === "approved",
        ),
      403,
      "Approved circle participation required",
    );
    return circle;
  }

  membership(circle: Circle, wallet: Wallet) {
    const applicant = circle.applicants.find(
      (member) => member.lockHash === wallet.lockHash,
    );
    requireApi(applicant, 404, "Join request not found");
    return {
      id: circle.id,
      memberIndex: applicant.index,
      decision: applicant.decision,
    };
  }

  #round(circle: Circle, ref: RoundRef): ScheduledRound {
    const current = circle.round;
    requireApi(
      current?.number === ref.number && current.attempt === ref.attempt,
      409,
      "Round or attempt changed",
    );
    return current;
  }

  async #change(
    id: string,
    action?: (circle: Circle, emit: Emit, now: number) => void | Promise<void>,
  ): Promise<Circle> {
    const circle = await this.get(id);
    const events: TimelineEvent[] = [];
    const now = this.now();
    const emit: Emit = (type, details = {}) =>
      events.push({ type, at: now, details });
    try {
      if (action) await action(circle, emit, now);
      await this.#advance(circle, emit, now);
    } catch (error) {
      if (error instanceof RangeError) throw new ApiError(409, error.message);
      throw error;
    }
    if (events.length > 0) await this.store.save(circle, events);
    return circle;
  }

  async create(input: CircleInput, organiser: Wallet): Promise<Circle> {
    const { n, baseDeposit, commission } = input.params;
    // The rule reducer models transfers. Give its projection a budget for the full cycle,
    // including contributions, collateral and the maximum fee. These are never wallet balances.
    const budget = baseDeposit + 3n * owed(input.params, n) + commission;
    let state;
    try {
      state = await applyEvent(null, {
        type: "create",
        params: input.params,
        organiserBalance: input.bond,
        bond: input.bond,
        fallbackOrder: input.fallbackOrder,
        members: Array.from({ length: n }, () => ({
          balance: budget,
          vouched: false,
        })),
      });
    } catch (error) {
      if (error instanceof RangeError) throw new ApiError(400, error.message);
      throw error;
    }
    const circle: Circle = {
      id: randomUUID(),
      revision: 0,
      name: input.name,
      listed: input.listed === true,
      organiser,
      state,
      asset: input.asset,
      liquidityProvider: input.liquidityProvider,
      chainId: null,
      applicants: [],
      invite: null,
      period: input.period,
      requestWindow: input.requestWindow,
      nextRequestsAt: null,
      round: null,
      usedInvoiceHashes: [],
    };
    await this.store.save(circle, [
      { at: this.now(), type: "circle-created", details: {} },
    ]);
    return circle;
  }

  async makeInvite(id: string, wallet: Wallet): Promise<string> {
    const result = await this.#change(id, (circle, emit) => {
      this.#organiser(circle, wallet);
      requireApi(
        circle.state.status === "forming",
        409,
        "Invites are available while forming",
      );
      if (!circle.invite) {
        circle.invite = randomBytes(24).toString("hex");
        emit("invite-created");
      }
    });
    return result.invite!;
  }

  async invite(token: string): Promise<Circle> {
    const circle = await this.store.invite(token);
    requireApi(
      circle?.state.status === "forming",
      404,
      "Invite is unavailable",
    );
    return circle;
  }

  setListing(id: string, wallet: Wallet, listed: boolean) {
    return this.#change(id, (circle, emit) => {
      this.#organiser(circle, wallet);
      circle.listed = listed;
      emit(listed ? "circle-listed" : "circle-unlisted");
    });
  }

  async join(token: string, wallet: Wallet, fiberKey: string): Promise<Circle> {
    return this.applyForSeat(
      (await this.invite(token)).id,
      wallet,
      fiberKey,
      token,
    );
  }

  applyForSeat(
    id: string,
    wallet: Wallet,
    fiberKey: string,
    token?: string,
  ): Promise<Circle> {
    return this.#change(id, (circle, emit) => {
      if (token === undefined)
        requireApi(circle.listed, 404, "Public circle not found");
      else requireApi(circle.invite === token, 404, "Invite not found");
      requireApi(
        circle.state.status === "forming" &&
          (token !== undefined ||
            circle.applicants.filter((item) => item.decision === "approved")
              .length < circle.state.params.n),
        409,
        "Circle is no longer accepting requests",
      );
      const existing = circle.applicants.find(
        (member) => member.lockHash === wallet.lockHash,
      );
      requireApi(
        !existing ||
          (existing.fiberKey === fiberKey && existing.decision === "pending"),
        409,
        "Wallet already applied",
      );
      if (!existing) {
        circle.applicants.push({
          ...wallet,
          fiberKey,
          index: null,
          decision: "pending",
        });
        emit("join-requested", { lockHash: wallet.lockHash });
      }
    });
  }

  decide(
    id: string,
    wallet: Wallet,
    lockHash: string,
    decision: "approved" | "rejected",
    vouched: boolean,
  ): Promise<Circle> {
    return this.#change(id, async (circle, emit) => {
      this.#organiser(circle, wallet);
      const applicant = circle.applicants.find(
        (item) => item.lockHash === lockHash,
      );
      requireApi(
        circle.state.status === "forming" && applicant?.decision === "pending",
        409,
        "No pending join request",
      );
      if (decision === "approved") {
        requireApi(
          !circle.applicants.some(
            (member) =>
              member.decision === "approved" &&
              member.fiberKey === applicant.fiberKey,
          ),
          409,
          "Fiber public key already used",
        );
        const index = circle.state.members.findIndex(
          (member) => !member.joined,
        );
        requireApi(index >= 0, 409, "Circle is full");
        circle.state = await applyEvent(circle.state, {
          type: "join",
          memberIndex: index,
          vouched,
        });
        applicant.index = index;
      }
      applicant.decision = decision;
      emit("join-" + decision, {
        lockHash,
        memberIndex: applicant.index,
        vouched: decision === "approved" && vouched,
      });
    });
  }

  attachChainId(id: string, wallet: Wallet, chainId: string): Promise<Circle> {
    return this.#change(id, (circle, emit) => {
      this.#organiser(circle, wallet);
      requireApi(
        !circle.chainId || circle.chainId === chainId,
        409,
        "Circle already has a chain ID",
      );
      if (!circle.chainId) {
        circle.chainId = chainId;
        emit("chain-id-attached", { chainId });
      }
    });
  }

  start(id: string, wallet: Wallet): Promise<Circle> {
    return this.#change(id, async (circle, emit, now) => {
      this.#organiser(circle, wallet);
      circle.state = await applyEvent(circle.state, { type: "start" });
      circle.nextRequestsAt = now;
      emit("circle-started");
    });
  }

  request(
    id: string,
    wallet: Wallet,
    ref: RoundRef,
    signature: WalletSignature,
  ): Promise<Circle> {
    return this.#change(id, async (circle, emit, now) => {
      const index = this.#member(circle, wallet);
      const round = this.#round(circle, ref);
      const member = circle.state.members[index];
      requireApi(
        round.phase === "requests" &&
          now < round.requestClosesAt &&
          member &&
          eligibleWinner(member),
        409,
        "Requests are closed or this member is ineligible",
      );
      requireApi(
        !round.requests.some((request) => request.memberIndex === index),
        409,
        "Member already requested this round",
      );
      const message = drawMessage(id, round.number, round.commit);
      requireApi(
        await this.wallets.verify(message, signature, wallet),
        401,
        "Invalid draw signature",
      );
      requireApi(
        this.now() < round.requestClosesAt,
        409,
        "Requests are closed",
      );
      round.requests.push({ memberIndex: index, ...signature });
      emit("round-requested", { round: round.number, memberIndex: index });
    });
  }

  approveOpening(id: string, wallet: Wallet, ref: RoundRef): Promise<Circle> {
    return this.#change(id, (circle, emit) => {
      this.#organiser(circle, wallet);
      const round = this.#round(circle, ref);
      requireApi(
        round.phase === "awaiting-invoices",
        409,
        "Round is not awaiting approval",
      );
      if (!round.organiserApproved) {
        round.organiserApproved = true;
        emit("round-approved", { round: round.number, attempt: round.attempt });
      }
    });
  }

  fullCollateral(
    id: string,
    wallet: Wallet,
    ref: RoundRef,
    lookup?: FindCircle,
  ): Promise<Circle> {
    return this.#change(id, async (circle, emit) => {
      const memberIndex = this.#member(circle, wallet);
      const round = this.#round(circle, ref);
      requireApi(round.winner === memberIndex, 403, "Round winner required");
      requireApi(
        round.phase === "awaiting-invoices",
        409,
        "Round has already opened",
      );
      const amount = fullCollateralTopUp(circle.state, memberIndex);
      requireApi(amount !== null, 409, "Full collateral unavailable");
      circle.state = await applyEvent(circle.state, {
        type: "fullCollateral",
        memberIndex,
      });
      if (circle.chainId) {
        requireApi(
          (await reconcile(circle, lookup)).status === "matched",
          409,
          "Confirm the member deposit on chain first",
        );
      }
      emit("member-full-collateral", {
        round: round.number,
        memberIndex,
        amount,
      });
    });
  }

  publishInvoices(
    id: string,
    wallet: Wallet,
    ref: RoundRef,
    invoices: InvoiceInput[],
  ): Promise<Circle> {
    return this.#change(id, async (circle, emit, now) => {
      const winner = this.#member(circle, wallet);
      const round = this.#round(circle, ref);
      requireApi(round.winner === winner, 403, "Round winner required");
      requireApi(
        round.phase === "awaiting-invoices" && round.organiserApproved,
        409,
        "Round is not approved for invoice publication",
      );
      const { params } = circle.state;
      const paymentHashes = invoices.map(({ memberIndex, hash }) => ({
        memberIndex,
        hash,
      }));
      requireApi(
        !invoices.some((item) => circle.usedInvoiceHashes.includes(item.hash)),
        409,
        "Publish fresh invoice hashes for this attempt",
      );
      const deadline = now + Number(params.window);
      const payee = circle.applicants.find(
        (item) => item.index === winner,
      )!.fiberKey;
      const projected = await applyEvent(circle.state, {
        type: "openRound",
        organiserSigned: true,
        organiserSignatureDeadline: 0n,
        now: BigInt(now),
        winner,
        paymentHashes,
      });
      await Promise.all(
        invoices.map((invoice) =>
          this.verifyInvoice(invoice, {
            payee,
            amount: params.contribution,
            asset: circle.asset,
            deadline,
          }),
        ),
      );
      requireApi(
        this.now() < deadline,
        409,
        "Payment window elapsed while verifying invoices",
      );
      const lpCut = projected.lpBalance - circle.state.lpBalance;
      const poolCut = projected.pool - circle.state.pool;
      circle.state = projected;
      circle.usedInvoiceHashes.push(...paymentHashes.map((item) => item.hash));
      round.invoices = invoices.map((invoice) => ({
        ...invoice,
        status: "pending",
        paidReported: false,
      }));
      round.phase = "collecting";
      round.deadline = deadline;
      round.remindAt = now + Math.max(1, Math.floor(Number(params.window) / 2));
      emit("payment-window-opened", {
        round: round.number,
        attempt: round.attempt,
        winner,
        deadline,
        paymentHashes,
        fee: poolCut + lpCut,
        lpCut,
        poolCut,
      });
    });
  }

  invoice(circle: Circle, wallet: Wallet): Invoice | null {
    const index = this.#member(circle, wallet);
    const round = circle.round;
    if (round?.phase !== "collecting" || this.now() >= round.deadline!)
      return null;
    return round.invoices.find((item) => item.memberIndex === index) ?? null;
  }

  report(
    id: string,
    wallet: Wallet,
    ref: RoundRef,
    hash: string,
    status: Exclude<InvoiceStatus, "pending"> | "paid",
  ): Promise<Circle> {
    return this.#change(id, (circle, emit, now) => {
      const index = this.#member(circle, wallet);
      const round = this.#round(circle, ref);
      const invoice = round.invoices.find((item) => item.hash === hash);
      requireApi(invoice, 404, "Invoice not found for this attempt");
      const beforeDeadline = round.deadline !== null && now < round.deadline;
      if (status === "paid") {
        requireApi(
          invoice.memberIndex === index,
          403,
          "Invoice contributor required",
        );
        if (invoice.paidReported) return;
        requireApi(
          round.phase === "collecting" && beforeDeadline,
          409,
          "Payment window is closed",
        );
        invoice.paidReported = true;
      } else {
        requireApi(round.winner === index, 403, "Round winner required");
        if (invoice.status === status) return;
        const waiting =
          invoice.status === "pending" || invoice.status === "held";
        const refundable =
          round.phase === "refunding" ||
          round.phase === "needs-review" ||
          (round.phase === "collecting" && !beforeDeadline);
        const allowed =
          (status === "held" &&
            round.phase === "collecting" &&
            beforeDeadline &&
            invoice.status === "pending") ||
          (status === "settled" &&
            waiting &&
            ["collecting", "settling", "refunding", "needs-review"].includes(
              round.phase,
            )) ||
          (status === "refunded" && refundable && waiting) ||
          (status === "cancelled" &&
            refundable &&
            invoice.status === "pending");
        requireApi(allowed, 409, "Invoice status transition is unavailable");
        invoice.status = status;
      }
      emit("invoice-reported", {
        round: round.number,
        attempt: round.attempt,
        memberIndex: invoice.memberIndex,
        status,
      });
    });
  }

  confirmDraw(id: string, wallet: Wallet, ref: RoundRef, lookup?: FindCircle) {
    return this.#change(id, async (circle, emit, now) => {
      this.#organiser(circle, wallet);
      const round = this.#round(circle, ref);
      requireApi(
        round.phase === "awaiting-commit",
        409,
        "Draw is no longer awaiting a commitment",
      );
      const indexed = await reconcile(circle, lookup);
      requireApi(
        indexed.status === "matched" &&
          round.drawId === circle.chainId &&
          indexed.state?.draw?.commitment === round.commit &&
          indexed.state.draw.seed === ckbAsset &&
          indexed.state.draw.transcript === ckbAsset,
        409,
        "Matching on-chain draw commitment required",
      );
      round.phase = "requests";
      round.requestClosesAt = now + circle.requestWindow;
      emit("requests-opened", {
        round: round.number,
        commit: round.commit,
        closesAt: round.requestClosesAt,
        outPoint: indexed.outPoint,
      });
    });
  }

  publishCommission(
    id: string,
    wallet: Wallet,
    ref: RoundRef,
    input: {
      hash: string;
      invoice: string;
      payee: string;
      replaces: string | null;
    },
  ) {
    return this.#change(id, async (circle, emit, now) => {
      this.#organiser(circle, wallet);
      const round = this.#round(circle, ref);
      requireApi(
        round.phase === "commission" &&
          !round.commissionConfirmed &&
          round.winner !== null,
        409,
        "Commission is unavailable",
      );
      requireApi(
        (round.commissionInvoice?.hash ?? null) === input.replaces,
        409,
        "Commission invoice changed",
      );
      requireApi(
        input.hash !== ckbAsset &&
          !circle.usedInvoiceHashes.includes(input.hash),
        409,
        "Payment hash already used",
      );
      await this.verifyInvoice(
        { memberIndex: round.winner, invoice: input.invoice, hash: input.hash },
        {
          payee: input.payee,
          amount: circle.state.params.commission,
          asset: circle.asset,
          deadline: now + 60,
        },
      );
      round.commissionInvoice = {
        hash: input.hash,
        payee: input.payee,
        invoice: input.invoice,
      };
      circle.usedInvoiceHashes.push(input.hash);
      emit("commission-invoice-issued", {
        round: round.number,
        attempt: round.attempt,
        hash: input.hash,
        replaces: input.replaces,
      });
    });
  }

  commissionInvoice(circle: Circle, wallet: Wallet) {
    const round = circle.round;
    requireApi(
      round?.winner === this.#member(circle, wallet),
      403,
      "Round winner required",
    );
    return round?.phase === "commission" && !round.commissionConfirmed
      ? (round.commissionInvoice ?? null)
      : null;
  }

  confirmCommission(
    id: string,
    wallet: Wallet,
    ref: RoundRef,
    hash: string,
    signature: WalletSignature,
  ) {
    return this.#change(id, async (circle, emit) => {
      this.#organiser(circle, wallet);
      const round = this.#round(circle, ref);
      requireApi(
        round.phase === "commission" && round.commissionInvoice?.hash === hash,
        409,
        "Commission invoice changed",
      );
      if (round.commissionConfirmed) return;
      requireApi(
        await this.wallets.verify(
          commissionReceipt(circle, round, hash),
          signature,
          wallet,
        ),
        401,
        "Invalid commission receipt signature",
      );
      round.commissionConfirmed = true;
      emit("commission-confirmed", {
        round: round.number,
        attempt: round.attempt,
        hash,
        amount: circle.state.params.commission,
        signature,
      });
    });
  }

  confirmCommissionClose(
    id: string,
    wallet: Wallet,
    ref: RoundRef,
    lookup?: FindCircle,
  ) {
    return this.#change(id, async (circle, emit, now) => {
      const round = this.#round(circle, ref);
      requireApi(
        circle.organiser.lockHash === wallet.lockHash ||
          this.#member(circle, wallet) === round.winner,
        403,
        "Round signer required",
      );
      requireApi(
        circle.chainId &&
          ((round.phase === "commission" && round.commissionConfirmed) ||
            (round.phase === "awaiting-close" &&
              circle.state.params.commission === 0n)),
        409,
        "Commission receipt required",
      );
      const state = await this.#closeProjection(circle, round);
      const indexed = await reconcile(
        { ...circle, state, round: null },
        lookup,
      );
      requireApi(
        indexed.status === "matched",
        409,
        "Matching on-chain close required",
      );
      emit("round-close-indexed", {
        round: round.number,
        outPoint: indexed.outPoint,
      });
      await this.#completeRound(circle, round, emit, now, state);
    });
  }

  #closeProjection(circle: Circle, round: ScheduledRound) {
    return applyEvent(circle.state, {
      type: "closeRound",
      winner: round.winner!,
      paidMembers: round.invoices.map((item) => item.memberIndex),
    });
  }

  async #completeRound(
    circle: Circle,
    round: ScheduledRound,
    emit: Emit,
    now: number,
    state: Circle["state"],
  ) {
    circle.state = state;
    emit("round-completed", {
      round: round.number,
      attempt: round.attempt,
      winner: round.winner,
    });
    circle.round = null;
    if (state.members.every((member) => member.received)) {
      const projected = closeCircle(state);
      emit("circle-completed", {
        pool: state.pool,
        bondRelease: projected.bondRelease,
        dust: projected.dust,
        members: projected.members,
      });
      circle.state = await applyEvent(state, { type: "closeCircle" });
    } else {
      circle.nextRequestsAt = now + circle.period;
    }
  }

  async #advance(circle: Circle, emit: Emit, now: number): Promise<void> {
    let round = circle.round;
    if (
      !round &&
      circle.nextRequestsAt !== null &&
      now >= circle.nextRequestsAt
    ) {
      const seed = randomBytes(32);
      round = {
        number: circle.state.round,
        attempt: 1,
        phase: circle.chainId ? "awaiting-commit" : "requests",
        ...(circle.chainId ? { drawId: circle.chainId } : {}),
        seed: seed.toString("hex"),
        commit: await commit(seed),
        requests: [],
        winner: null,
        requestClosesAt: circle.chainId ? 0 : now + circle.requestWindow,
        organiserApproved: false,
        invoices: [],
        deadline: null,
        remindAt: null,
        challengeUntil: null,
      };
      circle.round = round;
      circle.nextRequestsAt = null;
      emit(circle.chainId ? "draw-commit-prepared" : "requests-opened", {
        round: round.number,
        commit: round.commit,
        closesAt: round.requestClosesAt || null,
      });
    }
    if (!round) return;

    if (round.phase === "requests" && now >= round.requestClosesAt) {
      round.requests.sort((a, b) => a.memberIndex - b.memberIndex);
      const seed = Buffer.from(round.seed, "hex");
      const anchored = round.drawId
        ? await anchoredDraw(seed, round.drawId, round.number, round.requests)
        : null;
      const result = anchored
        ? anchored.winner
        : await draw(seed, circle.id, round.number, round.requests);
      if (anchored) {
        round.drawProof = anchored.proof;
        round.drawTranscript = anchored.transcript;
      }
      const fallback = circle.state.fallbackOrder.find((index) => {
        const member = circle.state.members[index];
        return member && eligibleWinner(member);
      });
      requireApi(
        result !== null || fallback !== undefined,
        409,
        "No eligible winner",
      );
      round.winner = result ?? fallback!;
      round.phase = "awaiting-invoices";
      emit("draw-revealed", {
        round: round.number,
        commit: round.commit,
        seed: round.seed,
        requests: round.requests,
        winner: round.winner,
        fallback: result === null,
        transcript: round.drawTranscript ?? null,
      });
    }

    if (round.phase === "collecting") {
      if (now >= round.deadline!) {
        round.phase = "refunding";
        emit("payment-window-missed", {
          round: round.number,
          attempt: round.attempt,
        });
      } else if (
        round.invoices.every(
          (invoice) =>
            invoice.status === "held" || invoice.status === "settled",
        )
      ) {
        round.phase = "settling";
        emit("ready-to-settle", {
          round: round.number,
          attempt: round.attempt,
        });
      } else if (round.remindAt !== null && now >= round.remindAt) {
        round.remindAt = null;
        const members = round.invoices
          .filter((invoice) => invoice.status === "pending")
          .map((invoice) => invoice.memberIndex);
        emit("payment-reminder", {
          round: round.number,
          attempt: round.attempt,
          members,
          deadline: round.deadline,
        });
      }
    }

    if (
      round.phase === "settling" &&
      round.invoices.every((invoice) => invoice.status === "settled")
    ) {
      if (circle.state.params.commission > 0n) {
        round.phase = "commission";
        emit("commission-due", {
          round: round.number,
          attempt: round.attempt,
          amount: circle.state.params.commission,
        });
      } else if (circle.chainId) {
        // No commission invoice is needed. Still require the indexed close.
        round.phase = "awaiting-close";
        emit("round-close-required", { round: round.number });
      } else {
        await this.#completeRound(
          circle,
          round,
          emit,
          now,
          await this.#closeProjection(circle, round),
        );
      }
    }
    if (
      round.phase === "commission" &&
      round.commissionConfirmed &&
      !circle.chainId
    )
      await this.#completeRound(
        circle,
        round,
        emit,
        now,
        await this.#closeProjection(circle, round),
      );

    if (round.phase === "refunding") {
      if (round.invoices.some((invoice) => invoice.status === "settled")) {
        round.phase = "needs-review";
        emit("partial-settlement", {
          round: round.number,
          attempt: round.attempt,
        });
      } else if (
        round.invoices.every(
          (invoice) =>
            invoice.status === "refunded" || invoice.status === "cancelled",
        )
      ) {
        const winner = round.winner!;
        for (const invoice of round.invoices.filter(
          (item) => item.status === "cancelled",
        )) {
          // A penalty for a future winner does not pay their next invoice, but may be applied only once that round.
          if (
            circle.state.defaults.some(
              (item) =>
                item.round === round.number &&
                item.memberIndex === invoice.memberIndex,
            )
          )
            continue;
          circle.state = await applyEvent(circle.state, {
            type: "claimDefault",
            winner,
            memberIndex: invoice.memberIndex,
            now: BigInt(now),
          });
        }
        round.challengeUntil = Math.max(
          now,
          ...(circle.state.currentRound?.claims.map((claim) =>
            Number(claim.challengeUntil),
          ) ?? []),
        );
        round.phase = "challenge";
        emit("refunds-confirmed", {
          round: round.number,
          attempt: round.attempt,
          challengeUntil: round.challengeUntil,
        });
      }
    }

    if (round.phase === "challenge" && now >= round.challengeUntil!) {
      const winner = round.winner!;
      let projected = circle.state;
      try {
        for (const claim of projected.currentRound!.claims) {
          projected = await applyEvent(projected, {
            type: "settleDefault",
            winner,
            memberIndex: claim.memberIndex,
            now: BigInt(now),
          });
        }
        projected = await applyEvent(projected, {
          type: "retryRound",
          winner,
          now: BigInt(now),
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        round.phase = "needs-review";
        emit("retry-blocked", {
          round: round.number,
          attempt: round.attempt,
          reason: error.message,
        });
        return;
      }
      const defaults = projected.defaults.slice(circle.state.defaults.length);
      for (const record of defaults) emit("default-projected", { ...record });
      circle.state = projected;
      round.phase = "awaiting-invoices";
      round.attempt++;
      round.organiserApproved = false;
      round.invoices = [];
      round.deadline = null;
      round.remindAt = null;
      round.challengeUntil = null;
      emit("round-retry-ready", {
        round: round.number,
        attempt: round.attempt,
        winner,
      });
    }
  }

  async tick(): Promise<void> {
    for (const id of await this.store.activeCircles()) {
      try {
        await this.#change(id);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 409)) throw error;
      }
    }
  }

  publicState(circle: Circle, wallet: Wallet) {
    const isOrganiser = circle.organiser.lockHash === wallet.lockHash;
    const { round, state, applicants } = circle;
    const bondAvailable =
      round?.phase === "awaiting-invoices" && round.winner !== null
        ? {
            required: bondRequired(state, round.winner),
            available: state.bond,
            topUp: fullCollateralTopUp(state, round.winner),
          }
        : null;
    return {
      id: circle.id,
      name: circle.name,
      listed: !!circle.listed,
      organiser: circle.organiser,
      asset: circle.asset,
      chainId: circle.chainId,
      liquidityProvider: circle.liquidityProvider,
      params: state.params,
      period: circle.period,
      requestWindow: circle.requestWindow,
      nextRequestsAt: circle.nextRequestsAt,
      status: state.status,
      roundNumber: state.round,
      fallbackOrder: state.fallbackOrder,
      bond: state.bond,
      pool: state.pool,
      defaults: state.defaults,
      applicants: applicants
        .filter(
          (item) =>
            isOrganiser ||
            item.decision === "approved" ||
            item.lockHash === wallet.lockHash,
        )
        .map((item) => ({
          ...item,
          position:
            item.index === null
              ? null
              : memberPosition(state.members[item.index]!),
        })),
      round: round && {
        number: round.number,
        attempt: round.attempt,
        phase: round.phase,
        commit: round.commit,
        seed:
          round.phase === "requests" || round.phase === "awaiting-commit"
            ? null
            : round.seed,
        drawId: round.drawId ?? null,
        drawProof: round.drawProof ?? null,
        drawTranscript: round.drawTranscript ?? null,
        commission:
          round.phase === "commission"
            ? {
                hash: round.commissionInvoice?.hash ?? null,
                confirmed: round.commissionConfirmed ?? false,
                receipt:
                  isOrganiser &&
                  round.commissionInvoice &&
                  !round.commissionConfirmed
                    ? commissionReceipt(
                        circle,
                        round,
                        round.commissionInvoice.hash,
                      )
                    : null,
              }
            : null,
        requests: round.requests.toSorted(
          (a, b) => a.memberIndex - b.memberIndex,
        ),
        requestClosesAt: round.requestClosesAt,
        winner: round.winner,
        requestMessage:
          round.phase === "requests"
            ? drawMessage(circle.id, round.number, round.commit)
            : null,
        organiserApproved: round.organiserApproved,
        bondAvailable,
        deadline: round.deadline,
        challengeUntil: round.challengeUntil,
        outstanding:
          round.winner === null ? [] : contributors(state, round.winner),
        invoices: round.invoices.map(
          ({ memberIndex, hash, status, paidReported }) => ({
            memberIndex,
            hash,
            status,
            paidReported,
          }),
        ),
      },
    };
  }
}

function memberPosition({
  deposit,
  owed,
  received,
  vouched,
}: import("@fibercircle/rules").Member) {
  return { deposit, owed, received, vouched };
}
