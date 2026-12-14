# FiberCircle | Proof of Concept Report

**28 November – 14 December 2026** · Nervos CKB Testnet · [CellRoute Portal](https://cellroute.vercel.app/fibercircle/circles)

FiberCircle brings rotating savings groups, known in Vietnam as *hụi*, to the Nervos ecosystem. Members contribute a fixed amount each round. One member receives the pool, and the group repeats the process until everyone has received once. Fiber handles recurring payments. A Rust contract on CKB Layer 1 (L1) defines how the group can lock and release collateral.

**We are seeking USD 500 per month for three months, USD 1,500 in total.** The next milestone is a five-person circle that participants can complete entirely through the Portal, from joining and signing through the final return of collateral.

[Try the Testnet demo](https://cellroute.vercel.app/fibercircle/circles) · [Read the specification](portal/fibercircle/spec/SPEC.md) · [Review the source](portal/fibercircle/) · [Discuss sponsorship](https://github.com/ntudatit/cell-route/issues/new)

## What the proof of concept demonstrated

Five independent Chrome wallets completed five rounds over the public Bracer router. In each round, four members sent 1 Testnet CKB each to the fifth member. Every wallet received once, sent four times and finished with the same available channel balance.

| Browser payment trial | Result |
|---|---:|
| Members and completed rounds | 5 members, 5 rounds |
| Payments confirmed by both sender and recipient | 20 of 20 |
| Total value transferred | 20 Testnet CKB |
| Total Fiber routing fees | 0.0200000 CKB |
| Wallet distribution and channel opening fees | 0.0002032 CKB |
| Total observed fees | 0.0202032 CKB |
| Available balance per channel, before and after | 400 → 399.996 CKB |

The trial used short rounds, a predetermined fallback order, browser test keys and a local coordinator connected to Neon PostgreSQL. The test driver called the coordinator API and Fiber browser runtime directly. It recorded 20 distinct payment hashes, with each sender reporting `Success` and each recipient reporting `Paid`. The coordinator closed the circle.

**The browser trial did not lock group collateral on L1.** A separate funded Testnet round exercised the contract. Combining these two paths in the public interface remains the central engineering task.

The trial also exposed a practical barrier to adoption. Each browser funded a 500 CKB channel to make 1 CKB contributions. The five channels remained open at the end of the trial. Their combined 2,500 CKB of funding is separate from the fees above. [View the wallet funding transaction on Pudge](https://pudge.explorer.nervos.org/transaction/0x0c61c7bbd6689c32989f227847be8b460a7803192810559c01cd945511a6c812). Individual Fiber transfers occur off-chain.

## Work completed during the reporting period

| Area | Completed work | Evidence |
|---|---|---|
| Portal and wallets | Integrated FiberCircle into CellRoute, added English and Vietnamese screens, reused the Portal wallet and introduced signed, account-specific sessions. | [Portal integration](portal/fibercircle/apps/web/src/portal.tsx) · [Session checks](portal/fibercircle/apps/web/src/portal-session.ts) |
| Public circles | Added public listings, private invitations, applications and organiser approval. Published three Testnet examples and checked their detail pages at mobile and desktop widths. | [Public directory API](https://cellroute-fibercircle.onrender.com/v1/public-circles) |
| Savings rules | Implemented contribution accounting, eligibility, draw commitments, fallback order, missed payments, refund handling and challenge periods. | [Rules engine](portal/fibercircle/packages/rules/) · [Test vectors](portal/fibercircle/spec/test-vectors.json) |
| Fiber payments | Connected browser nodes to Bracer and Bottle over secure WebSockets. Tested hold invoices, recovery after reload, cancellation and settlement. Verified a separate 1 CKB payment through Bracer between two native nodes. | [Router receipt](portal/fibercircle/deployments/public-router.json) · [Browser check](portal/scripts/check-circle-runtime.mjs) |
| CKB contract | Deployed the Rust contract to Pudge. Recorded ten L1 transactions and four Fiber contributions for a funded first round. Tested a five-round sequence and vault release in CKB-VM using fixtures and a separate fee payer. | [Deployment](portal/fibercircle/deployments/testnet.json) · [First-round receipt](portal/fibercircle/deployments/round-1.json) · [Cycle fixture](portal/fibercircle/apps/web/test/circle-tx.test.ts) |
| Hosting and storage | Deployed the Portal on Vercel and the coordinator on Render Free. Added PostgreSQL persistence on Neon and a bundled signed-invoice verifier. The Testnet deployment uses public routers without a dedicated VPS. | [Service health](https://cellroute-fibercircle.onrender.com/health) · [Render Blueprint](render.yaml) · [PostgreSQL store](portal/fibercircle/apps/coordinator/src/postgres.ts) |
| Quality checks | Passed 34 FiberCircle tests across eight files. All four CI jobs passed for the reviewed revision. | [CI run](https://github.com/ntudatit/cell-route/actions/runs/49324913384) · [Reviewed commit](https://github.com/ntudatit/cell-route/commit/8b43a7df1427c912f0ab4533c3cb6b0dc97e46fd) |

## Try the public demo

Anyone can browse the terms without a wallet. To apply, connect a supported Testnet wallet, sign the login message, connect Fiber and submit a request. The organiser reviews applications manually.

| Circle | Members planned | Contribution per member | Schedule |
|---|---:|---:|---|
| [Saigon Coffee](https://cellroute.vercel.app/fibercircle/discover/95180ae3-e81e-440b-acec-8dabf7a5bb86) | 5 | 1 CKB | Weekly |
| [Hanoi Savings](https://cellroute.vercel.app/fibercircle/discover/d835beca-d7bb-4dc4-9362-65fefb4ff8a5) | 8 | 2 CKB | Every 14 days |
| [CKB Builders](https://cellroute.vercel.app/fibercircle/discover/a3c8cd56-6589-4bfe-9dfa-256f3226222d) | 10 | 5 CKB | Every 30 days |

**Use Testnet assets only.** These listings demonstrate discovery and applications. The eight- and ten-member examples exceed the current invoice verifier's concurrency limit. No public listing has been verified through a complete collateral-backed cycle.

## What stands between the PoC and production

1. **Signing and collateral.** The Portal requires a matching open L1 state before payment and settlement. Its single-wallet transaction flow currently covers the first round under restricted terms. When the organiser and recipient differ, the opening step can stall. Later rounds and final vault release need coordinated signatures and fee inputs.
2. **Payment evidence and recovery.** The coordinator validates signed invoices but relies on recipient reports for settlement status. It needs independently verifiable payment evidence, safe retries and a dispute process before applying penalties. The current verifier also rejects requests beyond four concurrent checks.
3. **Wallet safety and usability.** Browser keys and invoice secrets currently depend on local browser storage. Recovery after device loss, JoyID on physical phones, channel reuse and clear liquidity requirements need testing.
4. **Reliable scheduling.** Render Free can sleep during inactivity. The coordinator must reconcile elapsed deadlines and actual payment states after a restart. Production operation needs monitoring, tested backups and a hosting plan that meets the required availability.

## Three-month development roadmap

The proposed work starts when sponsorship begins. Each month ends with a public progress report, a demo and a list of unresolved issues.

### Month 1 — Make the public Testnet flow reliable

**Funding requested · USD 500**

- Queue invoice verification with bounded concurrency. Cover circles of 5, 8, 10 and 20 members.
- Prevent users from selecting terms the signing flow cannot execute. Show required collateral, available channel balance and incoming liquidity before commitment.
- Track pending, failed and settled payments separately. Allow retries after confirmed failure and prevent duplicate transfers.
- Test JoyID on physical phones, including account switching, cancelled signatures and session renewal.

**Acceptance criteria** — A five-person group can join and complete a clearly labelled Fiber-only Testnet cycle through the hosted Portal. All four group sizes pass invoice publication tests. A failed payment can be retried without double payment.

### Month 2 — Complete the collateral-backed cycle

**Funding requested · USD 500**

- Support separate organiser and recipient signatures, later rounds, sponsored fees and final collateral release.
- Reconcile contract state with each round's invoices and payment evidence. Prevent automatic penalties when evidence conflicts.
- Exercise late payments, cancellation, partial settlement, refunds and disputes on Testnet.

**Acceptance criteria** — Five participants complete five collateral-backed rounds through the hosted Portal with different organiser and recipient roles. Publish a redacted record of all 20 payments, L1 transaction hashes and final collateral balances.

### Month 3 — Prepare a controlled pilot

**Funding requested · USD 500**

- Improve key storage and recovery. Test device loss, browser resets and channel recovery with Testnet funds.
- Add monitoring, request limits, deadline reconciliation, database restore checks and an incident response guide.
- Run a small community pilot, document usability issues and prepare a threat model and an independent review checklist.

**Acceptance criteria** — Publish pilot results, a recovery drill, known risks and a release decision. Keep Mainnet disabled until independent security review, reliable fund recovery and operational readiness are demonstrated.

## Support FiberCircle

We are looking for **USD 500 per month for three months**, from one sponsor or several contributors. The funding would support part-time engineering, Testnet operations, device testing and public documentation.

| Proposed use | Per month | Three months |
|---|---:|---:|
| Engineering and integration | $400 | $1,200 |
| Infrastructure, monitoring and testing | $60 | $180 |
| Documentation and community pilot | $40 | $120 |
| **Total requested** | **$500** | **$1,500** |

This budget targets a verifiable Testnet pilot. It excludes a professional security audit and participant deposits. A Mainnet launch requires a separate review and funding decision.

**Interested in sponsoring a milestone or helping test the project?** [Open a sponsorship discussion on GitHub](https://github.com/ntudatit/cell-route/issues/new?title=FiberCircle%20sponsorship%20or%20pilot%20support) or contact [ntudat.it@gmail.com](mailto:ntudat.it@gmail.com). We also welcome CKB contract reviewers, Fiber routing specialists and JoyID mobile testers.
