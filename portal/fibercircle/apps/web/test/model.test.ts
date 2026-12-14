import { ccc } from "@ckb-ccc/core";
import { expect, it, vi } from "vitest";
import { ApiError, CoordinatorApi, type Round } from "../src/api";
import { copy } from "../src/i18n";
import {
  RUSD,
  matchesPaymentWindow,
  parseAmount,
  requestQuote,
  rusdScript,
  totalText,
  verifyDraw,
} from "../src/model";
import { makeSample } from "../src/sample";

it("uses exact base units and labels both display languages", () => {
  expect(RUSD).toBe(ccc.Script.from(rusdScript).hash());
  expect(parseAmount("1.00000001")).toBe(100000001n);
  expect(parseAmount("1,00000001")).toBe(100000001n);
  expect(() => parseAmount("1.000000001")).toThrow();
  expect(() => parseAmount("-1")).toThrow();
  expect(totalText("100000000001", RUSD, "en")).toBe("1,000.00000001 RUSD");
  expect(totalText("100000000001", RUSD, "vi")).toBe("1.000,00000001 RUSD");
  expect(Object.keys(copy.vi).sort()).toEqual(Object.keys(copy.en).sort());
});

it("quotes shared fees and verifies the published sample draw", async () => {
  const circle = await makeSample();
  const round = circle.round!;
  const member = circle.applicants[3]!;
  expect(requestQuote(circle.params, 3, member, false)).toEqual({
    fee: 2_000_000_000n,
    lpCut: 400_000_000n,
    poolCut: 1_600_000_000n,
    required: 10_000_000_000n,
    topUp: 0n,
  });
  await expect(verifyDraw(circle, round)).resolves.toBe(true);
  await expect(verifyDraw(circle, { ...round, winner: 1 })).resolves.toBe(
    false,
  );
  await expect(
    verifyDraw(circle, { ...round, seed: "ab".repeat(32) }),
  ).resolves.toBe(false);
});

it("recomputes an anchored draw and rejects a modified transcript or proof", async () => {
  const circle = await makeSample();
  const round: Round = {
    ...circle.round!,
    number: 1,
    winner: 3,
    drawId: "0x" + "01".repeat(32),
    seed: "2a".repeat(32),
    commit:
      "0x544e62cee8033709e389e5b2755343d0d0fa8c4850215cfb6331717e80d1aea3",
    drawTranscript:
      "0x4852bff2b6ce47bb6e515841cdc5464402118bafd67b30895a45a43b519c92ed",
    drawProof:
      "0x" +
      "2a".repeat(32) +
      "020197338532656ba690c8e45b4d367ab0dd4f5ea3c20b0ac3851fdbd28a21ef849b038cd3c8681bca950b885a3409c83bb7413e6b7eaa7232994a45dfa65ef52729e0",
    requests: [
      {
        memberIndex: 3,
        signature: "member three",
        identity: "",
        signType: "fixture",
      },
      {
        memberIndex: 1,
        signature: "member one",
        identity: "",
        signType: "fixture",
      },
    ],
  };
  await expect(verifyDraw(circle, round)).resolves.toBe(true);
  await expect(
    verifyDraw(circle, { ...round, drawTranscript: round.commit }),
  ).resolves.toBe(false);
  await expect(
    verifyDraw(circle, { ...round, drawProof: "0x00" }),
  ).resolves.toBe(false);
});

it("requires current matching chain evidence and a specific contributor hash before enabling payment", async () => {
  const circle = await makeSample();
  const round = circle.round!;
  const invoice = round.invoices[0]!;
  const before = round.deadline! - 10;
  expect(matchesPaymentWindow(circle, round, invoice, before)).toBe(false);
  circle.chain = {
    status: "matched",
    differences: [],
    state: {
      phase: "open",
      deadline: String(round.deadline),
      number: round.number,
      winner: round.winner,
      payments: [invoice],
    },
  };
  expect(matchesPaymentWindow(circle, round, invoice, before)).toBe(true);
  expect(
    matchesPaymentWindow(
      circle,
      round,
      { ...invoice, memberIndex: invoice.memberIndex + 1 },
      before,
    ),
  ).toBe(false);
  expect(matchesPaymentWindow(circle, round, invoice, round.deadline!)).toBe(
    false,
  );
  expect(
    matchesPaymentWindow(
      circle,
      { ...round, phase: "refunding" } as Round,
      invoice,
      before,
    ),
  ).toBe(false);
});

it("uses the coordinator challenge and JSON session endpoints", async () => {
  const mock = vi.fn(async () =>
    Response.json({
      challengeId: "fixture",
      message: "Sign this exact text",
      expiresAt: 100,
    }),
  );
  vi.stubGlobal("fetch", mock);
  try {
    const api = new CoordinatorApi("http://localhost:8080/");
    expect(await api.challenge("ckt1fixture")).toMatchObject({
      challengeId: "fixture",
    });
    expect(mock).toHaveBeenCalledWith(
      "http://localhost:8080/v1/auth/challenge",
      expect.objectContaining({
        method: "POST",
        body: '{"address":"ckt1fixture"}',
      }),
    );
    mock.mockImplementationOnce(async () =>
      Response.json({ error: "Expired" }, { status: 401 }),
    );
    await expect(api.call("/circles/fixture")).rejects.toMatchObject(
      new ApiError(401, "Expired"),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
