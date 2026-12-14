import { generateKeyPairSync, sign, verify } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  anchoredDraw,
  applyEvent,
  commit,
  draw,
  owed,
  type CircleParams,
} from "@fibercircle/rules";
import { afterEach, describe, expect, it } from "vitest";
import type { FindCircle, IndexedCircle } from "../src/chain.js";
import { Coordinator } from "../src/coordinator.js";
import { createCoordinatorServer } from "../src/http.js";
import {
  ckbAsset,
  type Circle,
  type InvoiceInput,
  type WalletSignature,
} from "../src/model.js";
import { Store } from "../src/store.js";

const vectors = JSON.parse(
  readFileSync(
    new URL("../../../spec/test-vectors.json", import.meta.url),
    "utf8",
  ),
);
const fixture = vectors.five_members_with_one_missed_window;
const members = [0, 1, 2, 3, 4];
const hex = (index: number) => "0x" + index.toString(16).padStart(64, "0");
const participant = (index: number) => ({
  address: `ckt-fixture-${index}`,
  lockHash: hex(index + 1),
});
const fiberKey = (index: number) => "02" + hex(index + 1).slice(2);
const webOrigin = "http://localhost:5173";
const terms = {
  name: "Market circle",
  bond: "100",
  liquidityProvider: hex(10),
  period: 12,
  requestWindow: 5,
  params: {
    n: fixture.params.n,
    contribution: String(fixture.params.contribution),
    baseDeposit: String(fixture.params.base_deposit),
    feeRateBp: fixture.params.fee_rate_bp,
    lpShareBp: fixture.params.lp_share_bp,
    depositShareBp: fixture.params.deposit_share_bp,
    commission: "0",
    window: 10,
    challengeWindow: 3,
  },
};

function signedWallet(index: number) {
  const wallet = participant(index);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    wallet,
    publicKey,
    token: "",
    sign(message: string): WalletSignature {
      return {
        identity: wallet.address,
        signType: "test-fixture",
        signature: sign(null, Buffer.from(message), privateKey).toString("hex"),
      };
    },
  };
}

interface RoundView {
  number: number;
  attempt: number;
  winner: number | null;
  outstanding: number[];
  requestMessage: string;
  phase: string;
  commit: string;
  seed: string | null;
  requests: (WalletSignature & { memberIndex: number })[];
  drawProof: string | null;
  drawTranscript: string | null;
  commission: {
    hash: string | null;
    confirmed: boolean;
    receipt: string | null;
  } | null;
  bondAvailable: {
    required: string;
    available: string;
    topUp: string | null;
  } | null;
}

interface View {
  id: string;
  status: string;
  pool: string;
  bond: string;
  nextRequestsAt: number | null;
  round: RoundView | null;
}

class Harness {
  readonly directory = mkdtempSync(join(tmpdir(), "fibercircle-coordinator-"));
  readonly file = join(this.directory, "circle.sqlite");
  readonly actors = Array.from({ length: 7 }, (_, index) =>
    signedWallet(index),
  );
  readonly owner = this.actors[5]!;
  readonly pledged = this.actors.slice(0, 5);
  now = 1_900_000_000;
  nextHash = 100;
  store!: Store;
  coordinator!: Coordinator;
  server!: Server;
  url = "";
  lookup?: FindCircle;
  id = "";

  async start() {
    this.store = new Store(this.file);
    this.coordinator = new Coordinator(
      this.store,
      {
        resolve: async (address) =>
          this.actors.find((actor) => actor.wallet.address === address)
            ?.wallet ?? null,
        verify: async (message, signature, wallet) => {
          const actor = this.actors.find(
            (item) => item.wallet.address === signature.identity,
          );
          return (
            !!actor &&
            actor.wallet.lockHash === wallet.lockHash &&
            signature.signType === "test-fixture" &&
            verify(
              null,
              Buffer.from(message),
              actor.publicKey,
              Buffer.from(signature.signature, "hex"),
            )
          );
        },
      },
      async (invoice) => {
        expect(invoice.invoice).toBe("fibt1" + invoice.hash.slice(2));
      },
      () => this.now,
    );
    this.server = createCoordinatorServer(
      this.coordinator,
      webOrigin,
      async (id) => this.lookup?.(id) ?? null,
    );
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    const address = this.server.address();
    if (!address || typeof address === "string")
      throw new Error("Server failed to bind");
    this.url = `http://127.0.0.1:${address.port}`;
  }

  async stop() {
    if (this.server?.listening) {
      await new Promise<void>((resolve, reject) =>
        this.server.close((error) => (error ? reject(error) : resolve())),
      );
      this.store.close();
    }
  }

  async call<T>(
    path: string,
    token?: string,
    body?: unknown,
    expected = body === undefined ? 200 : 201,
  ): Promise<T> {
    const headers: Record<string, string> = { Origin: webOrigin };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(this.url + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = (await response.json()) as T;
    expect(response.status, `${path} ${JSON.stringify(result)}`).toBe(expected);
    return result;
  }

  async authenticate(actor: ReturnType<typeof signedWallet>) {
    const challenge = await this.call<{ challengeId: string; message: string }>(
      "/v1/auth/challenge",
      undefined,
      { address: actor.wallet.address },
    );
    const proof = {
      challengeId: challenge.challengeId,
      signature: actor.sign(challenge.message),
    };
    const session = await this.call<{ token: string }>(
      "/v1/auth/session",
      undefined,
      proof,
    );
    actor.token = session.token;
    return proof;
  }

  async form(input = terms, chainId?: string) {
    await Promise.all(this.actors.map((actor) => this.authenticate(actor)));
    const created = await this.call<View>(
      "/v1/circles",
      this.owner.token,
      input,
    );
    this.id = created.id;
    const invite = await this.call<{ token: string; url: string }>(
      this.path("invite"),
      this.owner.token,
      {},
    );
    expect(invite.url).toBe(`${webOrigin}/fibercircle/join/${invite.token}`);
    expect(await this.call(`/v1/invites/${invite.token}`)).toMatchObject({
      id: this.id,
    });
    await this.call(this.path("start"), this.owner.token, {}, 409);
    for (const index of [...members, 6]) {
      const actor = this.actors[index]!;
      await this.call(`/v1/invites/${invite.token}/join`, actor.token, {
        fiberKey: fiberKey(index),
      });
      const decision = {
        lockHash: actor.wallet.lockHash,
        decision: index === 6 ? "rejected" : "approved",
        vouched: true,
      };
      await this.call(
        this.path("members/decision"),
        actor.token,
        decision,
        403,
      );
      await this.call(
        this.path("members/decision"),
        this.owner.token,
        decision,
        200,
      );
    }
    if (chainId)
      await this.call(this.path("chain"), this.owner.token, { chainId }, 200);
    return this.call<View>(this.path("start"), this.owner.token, {}, 200);
  }

  path(suffix?: string): string {
    return `/v1/circles/${this.id}` + (suffix ? `/${suffix}` : "");
  }

  read(): Promise<View> {
    return this.call<View>(this.path(), this.owner.token);
  }

  async time(seconds: number) {
    this.now += seconds;
    await this.coordinator.tick();
  }

  async request(index: number, round: RoundView) {
    const actor = this.actors[index]!;
    await this.call(this.path("round/request"), actor.token, {
      round: round.number,
      attempt: round.attempt,
      signature: actor.sign(round.requestMessage),
    });
  }

  async publish(round: RoundView) {
    const ref = { round: round.number, attempt: round.attempt };
    await this.call(this.path("round/approve"), this.owner.token, ref, 200);
    const invoices = round.outstanding.map((memberIndex) => {
      const hash = hex(this.nextHash++);
      return { memberIndex, hash, invoice: "fibt1" + hash.slice(2) };
    });
    const winner = this.actors[round.winner!]!;
    await this.call(this.path("round/invoices"), winner.token, {
      ...ref,
      invoices,
    });
    return invoices;
  }

  report(
    round: RoundView,
    invoice: InvoiceInput,
    status: string,
    actor = round.winner!,
    code = 200,
  ) {
    return this.call<View>(
      this.path("round/report"),
      this.actors[actor]!.token,
      {
        round: round.number,
        attempt: round.attempt,
        hash: invoice.hash,
        status,
      },
      code,
    );
  }
}

function indexed(
  circle: Circle,
  draw: IndexedCircle["state"]["draw"],
): IndexedCircle {
  const { state } = circle;
  return {
    outPoint: { txHash: hex(202), index: "0" },
    state: {
      id: circle.chainId!,
      organiser: circle.organiser.lockHash,
      liquidityProvider: circle.liquidityProvider,
      asset: circle.asset,
      params: {
        ...state.params,
        contribution: state.params.contribution.toString(),
        baseDeposit: state.params.baseDeposit.toString(),
        commission: state.params.commission.toString(),
        window: state.params.window.toString(),
        challengeWindow: state.params.challengeWindow.toString(),
        period: String(circle.period),
        reserve: "20000000000",
      },
      status: state.status,
      number: state.round,
      phase: state.currentRound ? "open" : "idle",
      winner: state.currentRound?.winner ?? null,
      deadline: state.currentRound?.deadline.toString() ?? "0",
      claim: null,
      bond: state.bond.toString(),
      pool: state.pool.toString(),
      members: state.members.map((member, index) => {
        const accepted = circle.applicants.find(
          (applicant) => applicant.index === index,
        )!;
        return {
          lockHash: accepted.lockHash,
          fiberKey: accepted.fiberKey,
          vouched: member.vouched,
          received: member.received,
          deposit: member.deposit.toString(),
          owed: member.owed.toString(),
        };
      }),
      payments: [...(state.currentRound?.paymentHashes ?? [])],
      defaults: [],
      fallbackOrder: [...state.fallbackOrder],
      draw,
    },
  };
}

describe("coordinator API", () => {
  let harness: Harness | undefined;
  afterEach(async () => {
    if (!harness) return;
    await harness.stop();
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(harness.file + suffix, { force: true });
    rmdirSync(harness.directory);
    harness = undefined;
  });

  it("lists public terms across sessions and requires approval for private actions", async () => {
    const h = (harness = new Harness());
    await h.start();
    const member = h.actors[0]!;
    await h.authenticate(h.owner);
    await h.authenticate(member);
    const path = "/v1/public-circles";
    const hidden = await h.call<View>("/v1/circles", h.owner.token, terms);
    await h.call(path + "/" + hidden.id, undefined, undefined, 404);
    const body = { fiberKey: fiberKey(0) };
    await h.call(path + "/" + hidden.id + "/join", member.token, body, 404);
    const circle = await h.call<View>("/v1/circles", h.owner.token, {
      ...terms,
      listed: true,
    });
    h.id = circle.id;
    await h.call(h.path("invite"), h.owner.token, {});
    const detail = path + "/" + circle.id;
    const summary = await h.call<Record<string, unknown>>(detail);
    expect(summary).toEqual({
      id: circle.id,
      name: terms.name,
      asset: ckbAsset,
      period: terms.period,
      params: {
        ...terms.params,
        window: String(terms.params.window),
        challengeWindow: String(terms.params.challengeWindow),
      },
      organiser: { address: h.owner.wallet.address },
      approved: 0,
      status: "forming",
    });
    expect(await h.call(path)).toEqual({ items: [summary], next: null });
    await h.call(detail + "/join", undefined, body, 401);
    expect(await h.call(detail + "/join", member.token, body)).toMatchObject({
      decision: "pending",
    });
    await h.call(h.path(), member.token, undefined, 403);
    await h.call(
      h.path("members/decision"),
      h.owner.token,
      { lockHash: member.wallet.lockHash, decision: "approved" },
      200,
    );
    await h.call(h.path(), member.token);
    await h.call(h.path("listing"), member.token, { listed: false }, 403);
    await h.stop();
    await h.start();
    expect(await h.call(detail)).toEqual({ ...summary, approved: 1 });
    await h.call(h.path("listing"), h.owner.token, { listed: false }, 200);
    expect(await h.call(path)).toEqual({ items: [], next: null });
    await h.call(detail, undefined, undefined, 404);
    await h.call(h.path(), member.token);
  });

  it("replays the five-member vector through HTTP, including confirmed refunds and a persisted retry", async () => {
    const h = (harness = new Harness());
    await h.start();
    let current = await h.form();
    for (const index of members) {
      const before = current.round!;
      expect(before).toMatchObject({
        phase: "requests",
        seed: null,
        requests: [],
      });
      // Draw requests for rounds 1–4, and exercise the no-request fallback in round 5.
      if (index !== 4) await h.request(index, before);
      await h.time(terms.requestWindow);
      let open = (await h.read()).round!;
      expect(open.winner).toBe(index);
      expect(await commit(Buffer.from(open.seed!, "hex"))).toBe(before.commit);
      expect(
        await draw(
          Buffer.from(open.seed!, "hex"),
          h.id,
          open.number,
          open.requests,
        ),
      ).toBe(index === 4 ? null : index);
      let invoices = await h.publish(open);
      const first = invoices[0]!;
      await h.report(open, first, "held", first.memberIndex, 403);
      await h.report(open, first, "paid", first.memberIndex);
      const payer = h.actors[first.memberIndex]!;
      const relay = await h.call<{ invoice: InvoiceInput }>(
        h.path("round/invoice"),
        payer.token,
      );
      expect(relay.invoice.invoice).toBe(first.invoice);
      expect(JSON.stringify(await h.read())).not.toContain(first.invoice);

      if (index === 2) {
        for (const invoice of invoices.filter((item) => item.memberIndex !== 3))
          await h.report(open, invoice, "held");
        await h.time(5);
        await h.time(5);
        expect((await h.read()).round?.phase).toBe("refunding");
        const expired = await h.call<{ invoice: null }>(
          h.path("round/invoice"),
          payer.token,
        );
        expect(expired.invoice).toBeNull();
        await h.stop();
        await h.start();
        expect((await h.read()).round?.phase).toBe("refunding");
        expect(h.store.circle(h.id)?.state.defaults).toHaveLength(0);
        for (const invoice of invoices)
          await h.report(
            open,
            invoice,
            invoice.memberIndex === 3 ? "cancelled" : "refunded",
          );
        expect((await h.read()).round?.phase).toBe("challenge");
        await h.time(terms.params.challengeWindow);
        const retry = (await h.read()).round!;
        expect(retry).toMatchObject({
          winner: 2,
          number: 3,
          attempt: 2,
          phase: "awaiting-invoices",
        });
        await h.report(open, first, "held", open.winner!, 409);
        open = retry;
        invoices = await h.publish(open);
      }
      for (const invoice of invoices) await h.report(open, invoice, "held");
      expect((await h.read()).round?.phase).toBe("settling");
      for (const invoice of invoices) await h.report(open, invoice, "settled");
      current = await h.read();
      if (index < 4) {
        expect(current.nextRequestsAt).toBe(h.now + terms.period);
        await h.time(terms.period);
        current = await h.read();
      }
    }

    const state = h.store.circle(h.id)!.state;
    const p: CircleParams = state.params;
    const initial = p.baseDeposit + 3n * owed(p, p.n) + p.commission;
    const expected = fixture.net_over_cycle as Record<string, number>;
    expect(
      state.members.map((member) => Number(member.balance - initial)),
    ).toEqual(fixture.order.map((name: string) => expected[name]));
    expect(state.lpBalance).toBe(BigInt(fixture.lp_total));
    expect(state.defaults).toMatchObject([
      { round: 3, memberIndex: 3, depositUsed: 20n, bondUsed: 0n },
    ]);
    expect(current).toMatchObject({
      status: "closed",
      bond: "0",
      pool: "0",
      round: null,
    });
    const events = [];
    let cursor: number | null = 0;
    do {
      const page: {
        events: { id: number; type: string }[];
        nextAfter: number | null;
      } = await h.call(h.path(`history?after=${cursor}`), h.owner.token);
      events.push(...page.events);
      cursor = page.nextAfter;
    } while (cursor !== null);
    expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        "payment-reminder",
        "payment-window-missed",
        "refunds-confirmed",
        "default-projected",
        "round-retry-ready",
        "circle-completed",
      ]),
    );
    expect(
      events.filter((event) => event.type === "round-completed"),
    ).toHaveLength(5);
    expect(
      events.find((event) => event.type === "circle-completed"),
    ).toMatchObject({
      details: {
        pool: "18",
        bondRelease: "100",
        dust: "2",
        members: [
          { memberIndex: 0, surplus: "4" },
          { memberIndex: 1, surplus: "4" },
          { memberIndex: 2, surplus: "4" },
          { memberIndex: 3, surplus: "0" },
          { memberIndex: 4, surplus: "4" },
        ],
      },
    });
  });

  it("binds sessions and draw requests to the wallet and publishes an ordered, reproducible draw", async () => {
    const h = (harness = new Harness());
    await h.start();
    const started = await h.form();
    const proof = await h.authenticate(h.owner);
    await h.call("/v1/auth/session", undefined, proof, 401);
    const challenge = await h.call<{ challengeId: string; message: string }>(
      "/v1/auth/challenge",
      undefined,
      { address: h.owner.wallet.address },
    );
    await h.call(
      "/v1/auth/session",
      undefined,
      {
        challengeId: challenge.challengeId,
        signature: h.actors[0]!.sign(challenge.message),
      },
      401,
    );
    const round = started.round!;
    const payload = { round: round.number, attempt: round.attempt };
    await h.call(
      h.path("round/request"),
      h.actors[0]!.token,
      { ...payload, signature: h.actors[1]!.sign(round.requestMessage) },
      401,
    );
    await h.request(4, round);
    await h.request(1, round);
    await h.call(
      h.path("round/request"),
      h.actors[1]!.token,
      { ...payload, signature: h.actors[1]!.sign(round.requestMessage) },
      409,
    );
    await h.time(terms.requestWindow);
    const reveal = (await h.read()).round!;
    expect(reveal.requests.map((item) => item.memberIndex)).toEqual([1, 4]);
    expect(await commit(Buffer.from(reveal.seed!, "hex"))).toBe(round.commit);
    expect(
      await draw(
        Buffer.from(reveal.seed!, "hex"),
        h.id,
        round.number,
        reveal.requests,
      ),
    ).toBe(reveal.winner);
    await h.call(
      h.path("round/request"),
      h.actors[0]!.token,
      { ...payload, signature: h.actors[0]!.sign(round.requestMessage) },
      409,
    );
  });

  it("does not reopen a missed attempt that had a settlement", async () => {
    const h = (harness = new Harness());
    await h.start();
    await h.form();
    await h.time(terms.requestWindow);
    const round = (await h.read()).round!;
    const invoices = await h.publish(round);
    await h.report(round, invoices[0]!, "settled");
    await h.time(terms.params.window);
    expect((await h.read()).round?.phase).toBe("needs-review");
    for (const invoice of invoices.slice(1))
      await h.report(round, invoice, "cancelled");
    await h.time(terms.params.challengeWindow + terms.period);
    expect((await h.read()).round).toMatchObject({
      attempt: 1,
      phase: "needs-review",
    });
    expect(h.store.circle(h.id)?.state.defaults).toHaveLength(0);
  });

  it("waits for an indexed close even without commission", async () => {
    const h = (harness = new Harness());
    await h.start();
    const draft = (await h.form(terms, hex(201))).round!;
    const ref = { round: draft.number, attempt: draft.attempt };
    h.lookup = async () =>
      indexed(h.store.circle(h.id)!, {
        commitment: draft.commit,
        seed: ckbAsset,
        transcript: ckbAsset,
      });
    await h.call(h.path("round/confirm-draw"), h.owner.token, ref, 200);
    await h.time(terms.requestWindow);
    const round = (await h.read()).round!;
    const invoices = await h.publish(round);
    for (const invoice of invoices) await h.report(round, invoice, "settled");
    expect((await h.read()).round?.phase).toBe("awaiting-close");
    const endpoint = h.path("round/confirm-close");
    await h.call(endpoint, h.owner.token, ref, 409);
    const local = h.store.circle(h.id)!;
    const state = await applyEvent(local.state, {
      type: "closeRound",
      winner: round.winner!,
      paidMembers: invoices.map((i) => i.memberIndex),
    });
    h.lookup = async () =>
      indexed(
        { ...local, state },
        { commitment: ckbAsset, seed: ckbAsset, transcript: ckbAsset },
      );
    await h.call(endpoint, h.owner.token, ref, 200);
    expect((await h.read()).round).toBeNull();
  });

  it("requires the indexed commitment and signed commission before an indexed close", async () => {
    const h = (harness = new Harness());
    await h.start();
    const chainId = hex(201);
    const view = await h.form(
      { ...terms, params: { ...terms.params, commission: "3" } },
      chainId,
    );
    const draft = view.round!;
    const readLocal = () => h.store.circle(h.id)!;
    const ref = { round: draft.number, attempt: draft.attempt };
    expect(draft).toMatchObject({
      phase: "awaiting-commit",
      seed: null,
      requestMessage: null,
    });
    h.lookup = async () =>
      indexed(readLocal(), {
        commitment: hex(99),
        seed: ckbAsset,
        transcript: ckbAsset,
      });
    await h.call(h.path("round/confirm-draw"), h.owner.token, ref, 409);
    h.lookup = async () =>
      indexed(readLocal(), {
        commitment: draft.commit,
        seed: ckbAsset,
        transcript: ckbAsset,
      });
    const requested = await h.call<View>(
      h.path("round/confirm-draw"),
      h.owner.token,
      ref,
      200,
    );
    await h.request(2, requested.round!);
    await h.request(1, requested.round!);
    await h.time(terms.requestWindow);
    const round = (await h.read()).round!;
    const result = await anchoredDraw(
      Buffer.from(round.seed!, "hex"),
      chainId,
      round.number,
      round.requests,
    );
    expect(round).toMatchObject({
      drawProof: result.proof,
      drawTranscript: result.transcript,
      winner: result.winner,
    });
    const invoices = await h.publish(round);
    for (const invoice of invoices) await h.report(round, invoice, "settled");
    expect((await h.read()).round?.phase).toBe("commission");
    await h.call(
      h.path("round/commission/confirm-close"),
      h.owner.token,
      ref,
      409,
    );
    const payment = {
      ...ref,
      hash: hex(88),
      invoice: "fibt1" + hex(88).slice(2),
      payee: fiberKey(5),
      replaces: null,
    };
    const winner = h.actors[round.winner!]!;
    await h.call(
      h.path("round/commission/invoice"),
      winner.token,
      payment,
      403,
    );
    const issued = await h.call<View>(
      h.path("round/commission/invoice"),
      h.owner.token,
      payment,
    );
    await h.call(
      h.path("round/commission/invoice"),
      h.actors[3]!.token,
      undefined,
      403,
    );
    expect(
      await h.call(h.path("round/commission/invoice"), winner.token),
    ).toMatchObject({
      invoice: {
        hash: payment.hash,
        invoice: payment.invoice,
        payee: payment.payee,
      },
    });
    const receipt = issued.round!.commission!.receipt!;
    await h.call(
      h.path("round/commission/confirm"),
      h.owner.token,
      { ...ref, hash: payment.hash, signature: h.owner.sign("wrong attempt") },
      401,
    );
    await h.call(
      h.path("round/commission/confirm"),
      h.owner.token,
      { ...ref, hash: payment.hash, signature: h.owner.sign(receipt) },
      200,
    );
    expect((await h.read()).round?.commission?.confirmed).toBe(true);
    await h.call(
      h.path("round/commission/confirm-close"),
      h.owner.token,
      ref,
      409,
    );
    const local = readLocal();
    const closed = await applyEvent(local.state, {
      type: "closeRound",
      winner: round.winner!,
      paidMembers: invoices.map((invoice) => invoice.memberIndex),
    });
    h.lookup = async () =>
      indexed(
        { ...local, state: closed },
        { commitment: ckbAsset, seed: ckbAsset, transcript: ckbAsset },
      );
    const complete = await h.call<View>(
      h.path("round/commission/confirm-close"),
      winner.token,
      ref,
      200,
    );
    expect(complete.round).toBeNull();
    expect(
      readLocal().state.organiserBalance - local.state.organiserBalance,
    ).toBe(3n);
  });

  it("reports E10 and lets the selected winner supply full deposit collateral", async () => {
    const h = (harness = new Harness());
    await h.start();
    await h.form({
      ...terms,
      bond: "200",
      params: { ...terms.params, contribution: "100", baseDeposit: "200" },
    });
    await h.time(terms.requestWindow);
    const first = (await h.read()).round!;
    const invoices = await h.publish(first);
    for (const invoice of invoices) await h.report(first, invoice, "settled");
    await h.time(terms.period + terms.requestWindow);
    const draft = (await h.read()).round!;
    await h.time(terms.requestWindow);
    const second = (await h.read()).round!;
    expect(second.number).toBe(draft.number);
    expect(second).toMatchObject({
      winner: 1,
      bondAvailable: { required: "350", available: "200", topUp: "100" },
    });
    const ref = { round: second.number, attempt: second.attempt };
    await h.call(h.path("round/full-collateral"), h.actors[2]!.token, ref, 403);
    const topped = await h.call<View>(
      h.path("round/full-collateral"),
      h.actors[1]!.token,
      ref,
      200,
    );
    expect(topped.round?.bondAvailable).toMatchObject({
      required: "200",
      available: "200",
      topUp: null,
    });
    await h.publish(topped.round!);
    expect((await h.read()).round?.phase).toBe("collecting");
  });
});
