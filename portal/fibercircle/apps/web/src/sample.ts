import { commit } from "@fibercircle/rules";
import type { Circle, HistoryEvent } from "./api";
import { RUSD } from "./model";

export const sampleNames = [
  "Nguyễn Thị Hương",
  "Trần Minh",
  "Phạm Ngọc Bảo",
  "Lê Thu Linh",
  "Võ Thanh An",
];
export const sampleMe = 3;
const now = Math.floor(Date.now() / 1000);
const hour = 3600;
const amount = (value: number) => String(BigInt(value) * 100_000_000n);
const hash = (index: number) => "0x" + index.toString(16).padStart(64, "0");
const wallet = (index: number) => ({
  address: "sample-member-" + (index + 1),
  lockHash: hash(index + 1),
});
const seed = new Uint8Array(32).fill(19);

export async function makeSample(): Promise<Circle> {
  return {
    id: "sample",
    name: "Đà Lạt Market Circle",
    organiser: wallet(0),
    liquidityProvider: hash(10),
    asset: RUSD,
    chainId: null,
    status: "active",
    roundNumber: 3,
    params: {
      n: 5,
      contribution: amount(100),
      baseDeposit: amount(200),
      commission: "0",
      window: 7200,
      challengeWindow: 3600,
      feeRateBp: 1000,
      lpShareBp: 2000,
      depositShareBp: 5000,
    },
    period: 86_400,
    requestWindow: 600,
    nextRequestsAt: null,
    fallbackOrder: [0, 1, 2, 3, 4],
    bond: amount(500),
    pool: amount(56),
    defaults: [],
    chain: { status: "pending", differences: [] },
    applicants: sampleNames.map((_, index) => ({
      ...wallet(index),
      index,
      decision: "approved",
      fiberKey: "02" + hash(index + 1).slice(2),
      position: {
        received: index < 2,
        vouched: true,
        deposit: amount(index < 2 ? 150 : 200),
        owed: amount(index < 2 ? 300 : 0),
      },
    })),
    round: {
      number: 3,
      attempt: 1,
      phase: "collecting",
      commit: await commit(seed),
      seed: "13".repeat(32),
      requests: [
        {
          memberIndex: 2,
          identity: "sample",
          signature: "sample-request",
          signType: "sample",
        },
      ],
      requestClosesAt: now - 1500,
      requestMessage: null,
      deadline: now + hour + 35 * 60,
      challengeUntil: null,
      organiserApproved: true,
      winner: 2,
      outstanding: [0, 1, 3, 4],
      invoices: [0, 1, 3, 4].map((index) => ({
        memberIndex: index,
        hash: hash(11 + index),
        status: index < 2 ? "held" : "pending",
        paidReported: index < 2,
      })),
    },
  };
}

export const sampleHistory: HistoryEvent[] = [
  {
    id: 1,
    at: now - 2 * 86_400,
    type: "round-completed",
    details: { round: 1, winner: 0 },
  },
  {
    id: 2,
    at: now - 86_400,
    type: "round-completed",
    details: { round: 2, winner: 1 },
  },
  {
    id: 3,
    at: now - 1800,
    type: "draw-revealed",
    details: { round: 3, winner: 2 },
  },
  {
    id: 4,
    at: now - 1500,
    type: "payment-window-opened",
    details: { round: 3, winner: 2 },
  },
];
