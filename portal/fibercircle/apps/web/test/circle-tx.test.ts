/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { ccc } from "@ckb-ccc/core";
import { anchoredDraw, commit } from "@fibercircle/rules";
import { decodeCircleCell } from "../../coordinator/src/chain";
import { makeSample } from "../src/sample";
import { CKB } from "../src/model";
import {
  frame,
  nextAction,
  buildTransition,
  prepareCircle,
  type Action,
} from "../src/circle-tx";
import { mkdirSync, writeFileSync } from "node:fs";

const hash = (i: number) => "0x" + i.toString(16).padStart(64, "0");
async function fixture() {
  const c = await makeSample();
  c.asset = CKB;
  c.chainId = hash(31);
  c.status = "forming";
  c.roundNumber = 1;
  c.params.feeRateBp = 0;
  c.pool = "0";
  for (const m of c.applicants)
    m.position = {
      vouched: false,
      received: false,
      owed: "0",
      deposit: c.params.baseDeposit,
    };
  const r = c.round!;
  c.round = null;
  r.number = 1;
  r.winner = 0;
  r.requests = [];
  r.drawId = c.chainId;
  const seed = new Uint8Array(32).fill(19);
  r.commit = await commit(seed);
  const proof = await anchoredDraw(seed, c.chainId, 1, []);
  r.drawProof = proof.proof;
  r.drawTranscript = proof.transcript;
  r.invoices = [1, 2, 3, 4].map((memberIndex) => ({
    memberIndex,
    status: "pending",
    hash: hash(memberIndex + 12),
    paidReported: false,
  }));
  return { c, r };
}
describe("CKB first round", () => {
  it("assembles a complete five-round CCC cycle and vault release", async () => {
    const { c, r } = await fixture();
    c.chainId = null;
    const script = (i: number) =>
      ccc.Script.from({ codeHash: hash(i), hashType: "type", args: "0x" });
    const code = script(100),
      mock = script(101);
    const dep = { txHash: hash(102), index: 0, codeHash: code.hash() };
    const mockDep = { txHash: hash(103), index: 0 };
    const locks = c.applicants.map((m, i) => {
      const lock = ccc.Script.from({
        codeHash: mock.hash(),
        hashType: "type",
        args: "0x0" + i,
      });
      m.lockHash = lock.hash();
      return lock;
    });
    c.organiser.lockHash = locks[0]!.hash();
    const txs: string[] = [];
    const timestamp = BigInt(Math.floor(Date.now() / 1000)) * 1000n;
    let live: ccc.Cell[] = [];
    async function step(action: Action, who = 0) {
      const lock = locks[who]!;
      const funding = ccc.Cell.from({
        outPoint: { txHash: hash(110 + txs.length), index: 0 },
        cellOutput: { capacity: 500000000000n, lock },
        outputData: "0x",
      });
      const signer = {
        client: {
          getHeaderByNumber: async () => ({
            hash: "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606",
          }),
          getTipHeader: async () => ({ hash: hash(140), timestamp }),
          getFeeRate: async () => 1000n,
          getKnownScript: async () => script(199),
          findSingletonCellByType: async () => live[0],
          getCellLive: async (o: ccc.OutPointLike) =>
            o.txHash === dep.txHash
              ? { cellOutput: { type: code } }
              : live[Number(o.index)],
        },
        getRecommendedAddressObj: async () => ({ script: lock }),
        async *findCells() {
          yield funding;
        },
        async prepareTransaction(tx: ccc.Transaction) {
          tx.addCellDeps({ outPoint: mockDep, depType: "code" });
          return tx;
        },
      } as unknown as ccc.Signer;
      const { id, tx } = await prepareCircle(signer, c, action, dep);
      c.chainId = id;
      expect(tx.outputs[0]!.type?.args).toBe("0x00" + id.slice(2));
      txs.push(ccc.hexFrom(tx.toBytes()));
      live = tx.outputs.map((cellOutput, index) =>
        ccc.Cell.from({
          cellOutput,
          outputData: tx.outputsData[index]!,
          outPoint: { txHash: tx.hash(), index },
        }),
      );
      c.chain = {
        status: "matched",
        differences: [],
        state: decodeCircleCell(live[0]!.outputData),
      };
    }
    await step("create");
    for (let i = 0; i < 5; i++) await step("join", i);
    c.status = "active";
    c.round = r;
    r.phase = "awaiting-commit";
    r.drawId = c.chainId;
    const draw = await anchoredDraw(
      new Uint8Array(32).fill(19),
      c.chainId!,
      1,
      [],
    );
    r.drawProof = draw.proof;
    r.drawTranscript = draw.transcript;
    await step("start");
    await step("commit");
    r.phase = "collecting";
    r.deadline = Number(timestamp / 1000n) + 7200;
    c.applicants[0]!.position!.deposit = "40000000000";
    await step("open");
    r.phase = "awaiting-close";
    r.invoices.forEach((i) => (i.status = "settled"));
    await step("close");
    expect(c.chain.state?.number).toBe(2);
    // Continue the same chain of outputs. A distinct sponsor pays fees so
    // the winner receives exactly the deposit release required by the lock.
    const sponsor = ccc.Script.from({
      codeHash: mock.hash(),
      hashType: "type",
      args: "0xff",
    });
    const type = live[0]!.cellOutput.type!;
    const deadline = timestamp / 1000n + BigInt(c.params.window);
    function transition(
      action: "commit" | "open" | "close" | "release",
      who: number,
    ) {
      const plan = buildTransition(c, action, 5, deadline, type);
      expect(plan.before!.data).toBe(live[0]!.outputData);
      const lock = locks[who]!;
      const tx = ccc.Transaction.from({
        cellDeps: [
          { outPoint: { txHash: dep.txHash, index: 0 }, depType: "code" },
          { outPoint: mockDep, depType: "code" },
        ],
      });
      const external = (num: number, actor: ccc.Script) =>
        ccc.Cell.from({
          outPoint: { txHash: hash(num + txs.length), index: 0 },
          cellOutput: { capacity: 500000000000n, lock: actor },
          outputData: "0x",
        });
      tx.addInput(external(110, lock));
      tx.addInput(external(210, sponsor));
      for (const cell of live.slice(0, 1 + plan.before!.vaults.length))
        tx.addInput(cell);
      tx.setWitnessArgsAt(2, { inputType: plan.witness });
      if (action === "open") {
        tx.inputs[2]!.since = 0xc000000000000000n + BigInt(c.period);
        tx.headerDeps.push(ccc.hexFrom(hash(140)));
      }
      tx.addOutput(plan.after.output, plan.after.data);
      for (const v of plan.after.vaults) tx.addOutput(v);
      for (const [key, capacity] of plan.payouts) {
        if (key !== lock.hash())
          tx.addOutput({
            lock: locks.find((l) => l.hash() === key)!,
            capacity,
          });
      }
      tx.addOutput({ lock: sponsor, capacity: 500000000000n - 100000n });
      const before = plan.before!.vaults.reduce((n, v) => n + v.capacity, 0n);
      const after = plan.after.vaults.reduce((n, v) => n + v.capacity, 0n);
      const other = [...plan.payouts].reduce(
        (sum, [key, value]) => (key === lock.hash() ? sum : sum + value),
        0n,
      );
      tx.addOutput({ lock, capacity: 500000000000n + before - after - other });
      txs.push(ccc.hexFrom(tx.toBytes()));
      live = tx.outputs.map((cellOutput, index) =>
        ccc.Cell.from({
          cellOutput,
          outputData: tx.outputsData[index]!,
          outPoint: { txHash: tx.hash(), index },
        }),
      );
      return decodeCircleCell(plan.after.data);
    }
    let state = decodeCircleCell(live[0]!.outputData);
    function sync() {
      c.roundNumber = state.number;
      state.members.forEach((member, i) =>
        Object.assign(c.applicants[i]!.position!, member),
      );
    }
    for (let number = 2; number <= 5; number++) {
      sync();
      const seed = new Uint8Array(32).fill(20 + number);
      const proof = await anchoredDraw(seed, c.chainId!, number, []);
      const winner = number - 1;
      Object.assign(r, {
        number,
        winner,
        commit: await commit(seed),
        seed: ccc.hexFrom(seed).slice(2),
        drawProof: proof.proof,
        drawTranscript: proof.transcript,
      });
      r.invoices = locks.flatMap((_, i) =>
        i === winner
          ? []
          : [
              {
                memberIndex: i,
                status: "settled" as const,
                hash: hash(number * 10 + i),
                paidReported: true,
              },
            ],
      );
      transition("commit", 0);
      c.applicants[winner]!.position!.deposit = String(
        BigInt(5 - number) * 10000000000n > 20000000000n
          ? BigInt(5 - number) * 10000000000n
          : 20000000000n,
      );
      transition("open", winner);
      state = transition("close", winner);
      expect(state.number).toBe(number + 1);
    }
    sync();
    c.round = null;
    expect(
      state.members.every(
        (m) => m.received && m.owed === "0" && m.deposit === "0",
      ),
    ).toBe(true);
    state = transition("release", 0);
    expect(state.status).toBe("closed");
    expect(state.bond).toBe("0");
    expect(txs).toHaveLength(23);
    if (process.env.CIRCLE_VM_FIXTURE === "1") {
      mkdirSync(new URL("../../../contracts/target/", import.meta.url), {
        recursive: true,
      });
      writeFileSync(
        new URL("../../../contracts/target/browser.json", import.meta.url),
        JSON.stringify({ timestamp: Number(timestamp), txs }),
      );
    }
  });
  it("matches the indexer for the forming roster, commit, open and indexed close", async () => {
    const { c, r } = await fixture();
    const type = ccc.Script.from({
      hashType: "type",
      codeHash: hash(90),
      args: "0x00" + c.chainId!.slice(2),
    });
    const owner = c.organiser.lockHash;
    let prior: { data: ccc.Hex } = frame(c, "create", 0, 0n);
    expect(decodeCircleCell(prior.data).members).toHaveLength(0);
    for (let i = 0; i < 5; i++) {
      const step = buildTransition(c, "join", i, 0n, type);
      expect(step.before?.data).toBe(prior.data);
      expect(step.after.vaults).toHaveLength(i + 3);
      expect(step.witness).toBe("0x010" + i);
      prior = step.after;
    }
    c.status = "active";
    c.round = r;
    r.phase = "awaiting-commit";
    const start = buildTransition(c, "start", 5, 0n, type);
    expect(start.before?.data).toBe(prior.data);
    const anchor = buildTransition(c, "commit", 5, 0n, type);
    expect(anchor.before?.data).toBe(start.after.data);
    expect(decodeCircleCell(anchor.after.data).draw?.commitment).toBe(r.commit);
    r.phase = "collecting";
    c.applicants[0]!.position!.deposit = "40000000000";
    const open = buildTransition(c, "open", 5, 12345n, type);
    expect(open.before?.data).toBe(anchor.after.data);
    expect(open.witness).toBe("0x0300" + r.drawProof!.slice(2));
    const state = decodeCircleCell(open.after.data);
    expect(state.deadline).toBe("12345");
    expect(state.payments).toHaveLength(4);
    c.chain = { status: "matched", differences: [], state };
    r.phase = "awaiting-close";
    expect(nextAction(c, owner)).toBeUndefined();
    for (const item of r.invoices) item.status = "settled";
    expect(nextAction(c, owner)).toBe("close");
    const close = buildTransition(c, "close", 5, 12345n, type);
    expect(close.before?.data).toBe(open.after.data);
    expect(decodeCircleCell(close.after.data)).toMatchObject({
      number: 2,
      phase: "idle",
      payments: [],
      draw: { commitment: CKB },
    });
    expect(decodeCircleCell(close.after.data).members[0]).toMatchObject({
      received: true,
      owed: "40000000000",
    });
  });
  it("restricts joining to the next approved signer and rejects unsafe amounts", async () => {
    const { c } = await fixture();
    c.chain = {
      status: "mismatch",
      differences: ["members"],
      state: decodeCircleCell(frame(c, "create", 0, 0n).data),
    };
    expect(nextAction(c, c.applicants[1]!.lockHash)).toBeUndefined();
    expect(nextAction(c, c.organiser.lockHash)).toBe("join");
    c.bond = (1n << 128n).toString();
    expect(() => frame(c, "create", 0, 0n)).toThrow();
  });
});
