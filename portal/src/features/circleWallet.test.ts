import { describe, expect, it, vi } from "vitest";
import { ccc } from "@ckb-ccc/connector-react";
import { circleAccount } from "./circleWallet";
import {
  acceptSession,
  matchesAccount,
  validateChallenge,
} from "../../fibercircle/apps/web/src/portal-session";
import {
  CoordinatorApi,
  type Circle,
} from "../../fibercircle/apps/web/src/api";

const prepare = vi.hoisted(() => vi.fn());
vi.mock("@cellroute/circle-tx", () => ({ prepareCircle: prepare }));

function setup(signType = ccc.SignerSignType.JoyId) {
  const wallet = { address: "ckt1test", lockHash: "0x1234" };
  const session = {
    token: "test",
    expiresAt: Math.floor(Date.now() / 1000) + 300,
    wallet: { ...wallet },
  };
  const state = { active: true };
  const signer = {
    signType,
    client: {
      url: "https://example.test",
      addressPrefix: "ckt",
      waitTransaction: vi.fn(async () => ({ status: "committed" })),
    },
    getRecommendedAddressObj: vi.fn(async () => ({
      toString: () => wallet.address,
      script: { hash: () => wallet.lockHash },
    })),
    isConnected: vi.fn(async () => true),
    signMessage: vi.fn(async (_message: string) => ({
      signType,
      signature: "signed",
      identity: "identity",
    })),
    sendTransaction: vi.fn(async () => "hash"),
    disconnect: vi.fn(),
  };
  const account = circleAccount(
    signer as unknown as ccc.Signer,
    wallet.address,
    wallet.lockHash,
    vi.fn(),
    { current: null },
    () => state.active,
  );
  return { account, signer, state, session, wallet };
}

describe("FiberCircle portal wallet", () => {
  it.each([ccc.SignerSignType.JoyId, ccc.SignerSignType.CkbSecp256k1])(
    "uses the connected %s signer",
    async (type) => {
      const { account, signer, wallet, session } = setup(type);
      expect(await account.wallet.connect()).toBe(wallet.address);
      expect(
        await account.wallet.sign(wallet.address, "reviewed message"),
      ).toMatchObject({ signType: type });
      expect(signer.signMessage).toHaveBeenCalledWith("reviewed message");
      await acceptSession(account, session);
      expect(account.session.current).toBe(session);
      await account.wallet.disconnect();
      expect(account.session.current).toBeNull();
      expect(signer.disconnect).not.toHaveBeenCalled();
    },
  );

  it("checks the wallet, nonce and expiry before requesting a login signature", () => {
    const challengeId = "a".repeat(64);
    const expiresAt = Math.floor(Date.now() / 1000) + 120;
    const message = [
      "FiberCircle sign-in",
      "Origin: https://portal.example",
      "Wallet: ckt1test",
      "Nonce: " + challengeId,
      "Expires: " + expiresAt,
    ].join("\n");
    const data = { challengeId, message, expiresAt };
    expect(() => validateChallenge(data, "ckt1test")).not.toThrow();
    expect(() => validateChallenge(data, "ckt1other")).toThrow();
    expect(() =>
      validateChallenge({ ...data, challengeId: "b".repeat(64) }, "ckt1test"),
    ).toThrow();
    expect(() =>
      validateChallenge({ ...data, message: message + "\nother" }, "ckt1test"),
    ).toThrow();
  });

  it("blocks an unsupported wallet without signing", async () => {
    const { account, signer, wallet } = setup(ccc.SignerSignType.EvmPersonal);
    expect(account.supported).toBe(false);
    await expect(
      account.wallet.sign(wallet.address, "message"),
    ).rejects.toThrow();
    expect(signer.signMessage).not.toHaveBeenCalled();
  });

  it("rejects an account or network change before approval", async () => {
    const { account, signer, wallet } = setup();
    await expect(account.wallet.sign("other", "message")).rejects.toThrow();
    signer.client.addressPrefix = "ckb";
    await expect(
      account.wallet.sign(wallet.address, "message"),
    ).rejects.toThrow();
    expect(signer.signMessage).not.toHaveBeenCalled();
  });

  it("rejects stale signatures and late sessions after a wallet change", async () => {
    const { account, signer, wallet, session, state } = setup();
    signer.signMessage.mockImplementationOnce(async () => {
      wallet.lockHash = "0xabcd";
      return { signType: signer.signType, signature: "stale", identity: "old" };
    });
    await expect(
      account.wallet.sign(wallet.address, "message"),
    ).rejects.toThrow();
    state.active = false;
    await expect(acceptSession(account, session)).rejects.toThrow();
    expect(account.session.current).toBeNull();
  });

  it("binds the coordinator session to the exact address, lock and expiration", async () => {
    const { account, session } = setup();
    expect(matchesAccount(account, { ...session, expiresAt: 0 })).toBe(false);
    expect(
      matchesAccount(account, {
        ...session,
        wallet: { ...session.wallet, address: "different" },
      }),
    ).toBe(false);
    session.wallet.lockHash = "other";
    await expect(acceptSession(account, session)).rejects.toThrow();
    expect(account.session.current).toBeNull();
  });

  it("uses the same signer for preparation and broadcast and invalidates old drafts", async () => {
    const { account, signer, wallet } = setup();
    const tx = {
      inputs: [],
      outputs: [],
      getFee: async () => 1000n,
      clone: vi.fn(() => "reviewed"),
    };
    prepare.mockResolvedValue({ id: "circle", tx });
    const draft = await account.wallet.prepare!({} as Circle, "create");
    expect(prepare.mock.calls[0][0]).toBe(signer);
    const receipt = vi.fn();
    await draft.submit(receipt);
    expect(signer.sendTransaction).toHaveBeenCalledWith("reviewed");
    expect(receipt).toHaveBeenCalledWith("hash");
    wallet.address = "ckt1other";
    await expect(draft.submit(receipt)).rejects.toThrow();
    expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("FiberCircle coordinator failures", () => {
  it.each([new Response("", { status: 500 }), new Response("<html></html>")])(
    "reports an unavailable coordinator for proxy and static host responses",
    async (response) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      try {
        const api = new CoordinatorApi("/fibercircle-api");
        await expect(api.challenge("ckt1test")).rejects.toMatchObject({
          status: 503,
        });
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("invalidates only the session rejected by the server", async () => {
    const api = new CoordinatorApi("/fibercircle-api");
    const { session } = setup();
    api.onUnauthorized = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(async () =>
          Response.json({ error: "Expired" }, { status: 401 }),
        ),
    );
    try {
      await expect(api.challenge("ckt1test")).rejects.toMatchObject({
        status: 401,
      });
      expect(api.onUnauthorized).not.toHaveBeenCalled();
      await expect(api.call("/circles", session)).rejects.toMatchObject({
        status: 401,
      });
      expect(api.onUnauthorized).toHaveBeenCalledWith(session);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
