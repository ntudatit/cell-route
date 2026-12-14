import { createHash, randomBytes } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { reconcile, type FindCircle } from "./chain.js";
import { type CircleInput, type Coordinator } from "./coordinator.js";
import {
  ApiError,
  ckbAsset,
  requireApi,
  type WalletSignature,
} from "./model.js";

function fields(
  input: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  requireApi(
    input && typeof input === "object" && !Array.isArray(input),
    400,
    "Expected a JSON object",
  );
  requireApi(
    Object.keys(input).every((key) => allowed.includes(key)),
    400,
    "Unexpected request field",
  );
  return input as Record<string, unknown>;
}

function string(input: unknown, max: number, pattern = /\S/): string {
  requireApi(
    typeof input === "string" && input.length <= max && pattern.test(input),
    400,
    "Invalid text field",
  );
  return input;
}

function int(
  value: unknown,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  requireApi(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= min &&
      value <= max,
    400,
    "Integer out of range",
  );
  return value;
}

function hash(value: unknown): string {
  return string(value, 66, /^0x[0-9a-fA-F]{64}$/).toLowerCase();
}

function amount(value: unknown): bigint {
  const result = BigInt(string(value, 39, /^(0|[1-9][0-9]*)$/));
  requireApi(result < 1n << 128n, 400, "Amount exceeds u128");
  return result;
}

function signature(input: unknown): WalletSignature {
  const proof = fields(input, ["identity", "signType", "signature"]);
  return {
    identity: string(proof.identity, 2048),
    signType: string(proof.signType, 32),
    signature: string(proof.signature, 8192),
  };
}

function circleInput(input: unknown): CircleInput {
  const body = fields(input, [
    "name",
    "params",
    "asset",
    "bond",
    "liquidityProvider",
    "period",
    "requestWindow",
    "fallbackOrder",
    "listed",
  ]);
  const params = fields(body.params, [
    "n",
    "contribution",
    "baseDeposit",
    "commission",
    "window",
    "challengeWindow",
    "feeRateBp",
    "lpShareBp",
    "depositShareBp",
  ]);
  requireApi(
    body.listed === undefined || typeof body.listed === "boolean",
    400,
    "Invalid listing flag",
  );
  const n = int(params.n, 5, 20);
  requireApi(
    body.fallbackOrder === undefined ||
      (Array.isArray(body.fallbackOrder) && body.fallbackOrder.length === n),
    400,
    "Invalid fallback order length",
  );
  return {
    listed: body.listed === true,
    name: string(body.name, 120).trim(),
    asset: body.asset === undefined ? ckbAsset : hash(body.asset),
    bond: amount(body.bond),
    liquidityProvider: hash(body.liquidityProvider),
    period: int(body.period, 1, 0xffffffff),
    requestWindow: int(body.requestWindow, 1, 0xffffffff),
    params: {
      n,
      contribution: amount(params.contribution),
      baseDeposit: amount(params.baseDeposit),
      commission: amount(params.commission),
      window: BigInt(int(params.window, 1, 0xffffffff)),
      challengeWindow: BigInt(int(params.challengeWindow, 0, 0xffffffff)),
      feeRateBp: int(params.feeRateBp, 0, 10_000),
      lpShareBp: int(params.lpShareBp, 0, 10_000),
      depositShareBp: int(params.depositShareBp, 0, 10_000),
    },
    fallbackOrder:
      body.fallbackOrder?.map((entry: unknown) => int(entry, 0, n - 1)) ??
      Array.from({ length: n }, (_, index) => index),
  };
}

function reference(body: Record<string, unknown>) {
  return { number: int(body.round, 1, 20), attempt: int(body.attempt, 1) };
}

async function json(req: IncomingMessage): Promise<unknown> {
  requireApi(
    req.headers["content-type"]?.split(";")[0]?.trim() === "application/json",
    415,
    "Expected application/json",
  );
  const maxBytes = 96 * 1024;
  if (Number(req.headers["content-length"]) > maxBytes) {
    req.resume();
    throw new ApiError(413, "Request is too large");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > maxBytes) {
      req.resume();
      throw new ApiError(413, "Request is too large");
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new ApiError(400, "Malformed JSON");
  }
}

function send(res: ServerResponse, code: number, payload: unknown): void {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(
    JSON.stringify(payload, (_, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    ),
  );
}

const makeToken = () => randomBytes(32).toString("hex");
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export function createCoordinatorServer(
  service: Coordinator,
  webOrigin: string,
  findCircle?: FindCircle,
) {
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const post = req.method === "POST";
    const read = req.method === "GET";
    const path = url.pathname;
    if (path === "/health" && read)
      return send(res, 200, { ok: true, network: "testnet" });
    requireApi(path.startsWith("/v1/"), 404, "Route not found");

    if (path === "/v1/auth/challenge" && post) {
      const data = fields(await json(req), ["address"]);
      const wallet = await service.wallets.resolve(string(data.address, 256));
      requireApi(wallet, 400, "Expected a Pudge Testnet wallet address");
      const now = service.now();
      const challengeId = makeToken();
      const expiresAt = now + 300;
      const message = `FiberCircle sign-in\nOrigin: ${webOrigin}\nWallet: ${wallet.address}\nNonce: ${challengeId}\nExpires: ${expiresAt}`;
      await service.store.addChallenge(
        challengeId,
        { ...wallet, message, expiresAt },
        now,
      );
      return send(res, 201, { challengeId, message, expiresAt });
    }
    if (path === "/v1/auth/session" && post) {
      const data = fields(await json(req), ["challengeId", "signature"]);
      const challengeId = string(data.challengeId, 64, /^[0-9a-f]{64}$/);
      const challenge = await service.store.challenge(
        challengeId,
        service.now(),
      );
      requireApi(challenge, 401, "Challenge expired or already used");
      const { address, lockHash, message } = challenge;
      const wallet = { address, lockHash };
      requireApi(
        await service.wallets.verify(
          message,
          signature(data.signature),
          wallet,
        ),
        401,
        "Invalid wallet signature",
      );
      const token = makeToken();
      const now = service.now();
      const expiresAt = now + 8 * 3600;
      await service.store.openSession(
        challengeId,
        digest(token),
        wallet,
        now,
        expiresAt,
      );
      return send(res, 201, { token, expiresAt, wallet });
    }

    if (read && path === "/v1/public-circles") {
      const before = int(
        Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER),
        1,
      );
      return send(res, 200, await service.store.directory(before));
    }
    const listing = /^\/v1\/public-circles\/([a-f0-9-]{36})(\/join)?$/.exec(
      path,
    );
    if (read && listing && !listing[2])
      return send(res, 200, await service.store.listing(listing[1]!));
    const inviteMatch = /^\/v1\/invites\/([0-9a-f]{48})(\/join)?$/.exec(path);
    if (read && inviteMatch && !inviteMatch[2]) {
      const { id, name, state, asset, organiser, period } =
        await service.invite(inviteMatch[1]!);
      return send(res, 200, {
        id,
        name,
        params: state.params,
        asset,
        organiser,
        period,
      });
    }
    const bearer = /^Bearer ([0-9a-f]{64})$/.exec(
      req.headers.authorization ?? "",
    );
    const wallet = bearer
      ? await service.store.session(digest(bearer[1]!), service.now())
      : null;
    requireApi(wallet, 401, "Wallet session required");
    if (post && (inviteMatch?.[2] || listing?.[2])) {
      const data = fields(await json(req), ["fiberKey"]);
      const fiberKey = string(
        data.fiberKey,
        66,
        /^(?:02|03)[0-9a-fA-F]{64}$/,
      ).toLowerCase();
      const circle = listing
        ? await service.applyForSeat(listing[1]!, wallet, fiberKey)
        : await service.join(inviteMatch![1]!, wallet, fiberKey);
      return send(res, 201, service.membership(circle, wallet));
    }
    if (post && path === "/v1/circles") {
      const circle = await service.create(circleInput(await json(req)), wallet);
      return send(res, 201, service.publicState(circle, wallet));
    }

    const group = /^\/v1\/circles\/([a-f0-9-]{36})(?:\/(.+))?$/.exec(path);
    const id = group?.[1];
    requireApi(id, 404, "Route not found");
    const action = group?.[2];
    if (read && action === "membership") {
      return send(res, 200, service.membership(await service.get(id), wallet));
    }
    const circle = await service.visible(id, wallet);
    if (read) {
      if (!action)
        return send(res, 200, {
          ...service.publicState(circle, wallet),
          chain: await reconcile(circle, findCircle),
        });
      if (action === "chain")
        return send(res, 200, await reconcile(circle, findCircle));
      if (action === "round/timeline")
        return send(res, 200, {
          round: service.publicState(circle, wallet).round,
          nextRequestsAt: circle.nextRequestsAt,
        });
      if (action === "round/invoice")
        return send(res, 200, {
          invoice: service.invoice(circle, wallet),
          round: circle.round?.number,
          attempt: circle.round?.attempt,
        });
      if (action === "round/commission/invoice")
        return send(res, 200, {
          invoice: service.commissionInvoice(circle, wallet),
          round: circle.round?.number,
          attempt: circle.round?.attempt,
        });
      if (action === "history") {
        const after = int(Number(url.searchParams.get("after") ?? 0), 0);
        const page = await service.store.history(id, after, 101);
        const events = page.slice(0, 100);
        const nextAfter = page.length > 100 ? events.at(-1)!.id : null;
        return send(res, 200, { events, nextAfter });
      }
    }
    requireApi(post, 404, "Route not found");
    const input = await json(req);
    switch (action) {
      case "listing": {
        const data = fields(input, ["listed"]);
        requireApi(
          typeof data.listed === "boolean",
          400,
          "Invalid listing flag",
        );
        const updated = await service.setListing(id, wallet, data.listed);
        return send(res, 200, service.publicState(updated, wallet));
      }
      case "invite": {
        fields(input, []);
        const token = await service.makeInvite(id, wallet);
        return send(res, 201, {
          token,
          url: `${webOrigin}/fibercircle/join/${token}`,
        });
      }
      case "chain": {
        const data = fields(input, ["chainId"]);
        return send(
          res,
          200,
          service.publicState(
            await service.attachChainId(id, wallet, hash(data.chainId)),
            wallet,
          ),
        );
      }
      case "members/decision": {
        const data = fields(input, ["lockHash", "decision", "vouched"]);
        requireApi(
          data.decision === "approved" || data.decision === "rejected",
          400,
          "Choose approved or rejected",
        );
        requireApi(
          data.vouched === undefined || typeof data.vouched === "boolean",
          400,
          "Invalid vouch flag",
        );
        return send(
          res,
          200,
          service.publicState(
            await service.decide(
              id,
              wallet,
              hash(data.lockHash),
              data.decision,
              data.vouched === true,
            ),
            wallet,
          ),
        );
      }
      case "start": {
        fields(input, []);
        return send(
          res,
          200,
          service.publicState(await service.start(id, wallet), wallet),
        );
      }
      case "round/request": {
        const data = fields(input, ["round", "attempt", "signature"]);
        return send(
          res,
          201,
          service.publicState(
            await service.request(
              id,
              wallet,
              reference(data),
              signature(data.signature),
            ),
            wallet,
          ),
        );
      }
      case "round/approve": {
        const data = fields(input, ["round", "attempt"]);
        return send(
          res,
          200,
          service.publicState(
            await service.approveOpening(id, wallet, reference(data)),
            wallet,
          ),
        );
      }
      case "round/confirm-draw": {
        const data = fields(input, ["round", "attempt"]);
        return send(
          res,
          200,
          service.publicState(
            await service.confirmDraw(id, wallet, reference(data), findCircle),
            wallet,
          ),
        );
      }
      case "round/commission/invoice": {
        const data = fields(input, [
          "round",
          "attempt",
          "hash",
          "invoice",
          "payee",
          "replaces",
        ]);
        const circle = await service.publishCommission(
          id,
          wallet,
          reference(data),
          {
            hash: hash(data.hash),
            invoice: string(data.invoice, 4096, /^fibt[0-9a-z]+$/),
            payee: string(data.payee, 66, /^(?:02|03)[0-9a-f]{64}$/),
            replaces: data.replaces === null ? null : hash(data.replaces),
          },
        );
        return send(res, 201, service.publicState(circle, wallet));
      }
      case "round/commission/confirm": {
        const data = fields(input, ["round", "attempt", "hash", "signature"]);
        const circle = await service.confirmCommission(
          id,
          wallet,
          reference(data),
          hash(data.hash),
          signature(data.signature),
        );
        return send(res, 200, service.publicState(circle, wallet));
      }
      case "round/confirm-close":
      case "round/commission/confirm-close": {
        const data = fields(input, ["round", "attempt"]);
        const circle = await service.confirmCommissionClose(
          id,
          wallet,
          reference(data),
          findCircle,
        );
        return send(res, 200, service.publicState(circle, wallet));
      }
      case "round/invoices": {
        const data = fields(input, ["round", "attempt", "invoices"]);
        requireApi(
          Array.isArray(data.invoices) && data.invoices.length <= 19,
          400,
          "Invalid invoice list",
        );
        const invoices = data.invoices.map((entry: unknown) => {
          const item = fields(entry, ["memberIndex", "hash", "invoice"]);
          const paymentHash = hash(item.hash);
          requireApi(
            paymentHash !== ckbAsset,
            400,
            "Payment hash cannot be zero",
          );
          return {
            memberIndex: int(item.memberIndex, 0, 19),
            hash: paymentHash,
            invoice: string(item.invoice, 4096, /^fibt[0-9a-z]+$/),
          };
        });
        return send(
          res,
          201,
          service.publicState(
            await service.publishInvoices(
              id,
              wallet,
              reference(data),
              invoices,
            ),
            wallet,
          ),
        );
      }
      case "round/full-collateral": {
        const data = fields(input, ["round", "attempt"]);
        return send(
          res,
          200,
          service.publicState(
            await service.fullCollateral(
              id,
              wallet,
              reference(data),
              findCircle,
            ),
            wallet,
          ),
        );
      }
      case "round/report": {
        const data = fields(input, ["round", "attempt", "hash", "status"]);
        const status = data.status;
        requireApi(
          status === "paid" ||
            status === "held" ||
            status === "settled" ||
            status === "cancelled" ||
            status === "refunded",
          400,
          "Unknown invoice status",
        );
        return send(
          res,
          200,
          service.publicState(
            await service.report(
              id,
              wallet,
              reference(data),
              hash(data.hash),
              status,
            ),
            wallet,
          ),
        );
      }
      default:
        throw new ApiError(404, "Route not found");
    }
  }

  return createServer({ requestTimeout: 20_000 }, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Vary", "Origin");
    if (req.headers.origin === webOrigin) {
      res.setHeader("Access-Control-Allow-Origin", webOrigin);
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type",
      );
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(req.headers.origin === webOrigin ? 204 : 403).end();
      return;
    }
    void handle(req, res).catch((error: unknown) => {
      if (error instanceof ApiError)
        send(res, error.status, { error: error.message });
      else {
        console.error("Coordinator request failed");
        send(res, 500, { error: "Coordinator request failed" });
      }
    });
  });
}
