# FiberCircle | Community savings on Nervos CKB and Fiber

**Proof of concept report · 28 November – 14 December 2026 · CKB Testnet**

[Try the demo](https://cellroute.vercel.app/fibercircle/circles) · [Inspect all 20 payments](portal/fibercircle/deployments/browser-cycle.json) · [Review the code](portal/fibercircle/) · [Sponsor a milestone](#funding-request)

## Executive summary

Five browser wallets completed a rotating savings cycle on Fiber Testnet. Across five rounds, the wallets exchanged **20 payments of 1 CKB each** and paid **0.02 CKB in routing fees**. A separate funded test exercised a Rust collateral contract on CKB through its first round.

**We are seeking USD 500 per month for three months, USD 1,500 in total.** The goal is to bring both results together in one public Testnet pilot. Participants should be able to join from their own devices, complete every round and account for the return of their collateral without a developer running scripts for them.

## The problem behind FiberCircle

In Vietnam, a rotating savings and credit association (ROSCA) is known as *hụi*. Imagine five friends who agree to contribute one unit each week. Each week, a different member receives the other four contributions. Someone who receives first still owes four future payments. The last recipient depends on everyone else keeping that promise.

Three questions matter when a payment is late or disputed. Who has paid? Whose turn is it to receive? What happens to the money already committed? FiberCircle gives the group a shared record of its rules and payment history. The next step is to make those answers verifiable even when the organiser or a member goes offline.

## Why Nervos CKB and Fiber

- **Fiber handles recurring contributions.** A hold invoice lets the recipient wait for the other contributions before settling. The browser trial tested whether small payments could move repeatedly through a public router.
- **CKB holds the collateral rules.** Cells represent circle state and vault balances. The Rust contract checks who may change that state and how funds can be released. A payment hash alone cannot establish that a transfer settled.
- **The Portal connects the two.** Members can read the terms in English or Vietnamese and use their Portal wallet to sign. The browser runs a separate Fiber node with its own channel and recovery requirements.

```mermaid
flowchart LR
    A[Member] --> B[CellRoute Portal]
    B --> C[Portal wallet]
    C -->|Sign L1 transactions| D[CKB Testnet contract]
    B --> E[Browser Fiber node]
    E <-->|WSS| F[Public Fiber router]
    F <--> G[Other members]
    B -->|Circle requests| H[Coordinator on Render]
    H -->|Read contract state| D
    H --> I[(Neon PostgreSQL)]
```

The diagram shows the hosted architecture. The five-round trial used a local coordinator with Neon and called the browser payment runtime directly. It did not exercise the complete hosted signing flow.

## Try the public demo

![Three public Testnet circles with their contribution amounts, schedules and open seats](portal/fibercircle/deployments/public-circles.png)

Anyone can browse the terms without a wallet. To apply, connect a supported Testnet wallet, sign the login message, connect Fiber and submit a request. The organiser reviews applications manually.

| Circle | Members planned | Contribution per member | Schedule |
|---|---:|---:|---|
| [Saigon Coffee](https://cellroute.vercel.app/fibercircle/discover/95180ae3-e81e-440b-acec-8dabf7a5bb86) | 5 | 1 CKB | Weekly |
| [Hanoi Savings](https://cellroute.vercel.app/fibercircle/discover/d835beca-d7bb-4dc4-9362-65fefb4ff8a5) | 8 | 2 CKB | Every 14 days |
| [CKB Builders](https://cellroute.vercel.app/fibercircle/discover/a3c8cd56-6589-4bfe-9dfa-256f3226222d) | 10 | 5 CKB | Every 30 days |

**Use Testnet assets only.** These listings demonstrate discovery and applications. The eight- and ten-member examples exceed the current invoice verifier's concurrency limit. No public listing has been verified through a complete collateral-backed cycle.

## Evidence from the five-round browser trial

On 14 December, one operator used five separate Chrome profiles and Testnet keys. Each profile connected to Bracer over WSS. The test driver used short rounds and a fixed fallback order. The wallet numbers below match the zero-based member IDs in the [redacted JSON receipt](portal/fibercircle/deployments/browser-cycle.json).

| Round | Recipient | Paying wallets | Received | Completed UTC | Sender and recipient confirmed |
|---|---|---|---:|---|---:|
| 1 | Wallet 0 | 1, 2, 3, 4 | 4 CKB | 15:40:18 | 4/4 |
| 2 | Wallet 1 | 0, 2, 3, 4 | 4 CKB | 15:41:11 | 4/4 |
| 3 | Wallet 2 | 0, 1, 3, 4 | 4 CKB | 15:42:02 | 4/4 |
| 4 | Wallet 3 | 0, 1, 2, 4 | 4 CKB | 15:42:52 | 4/4 |
| 5 | Wallet 4 | 0, 1, 2, 3 | 4 CKB | 15:43:49 | 4/4 |
| **Total** | **5 recipients** | **4 payments each** | **20 CKB** | | **20/20** |

Each wallet sent 4 CKB, received 4 CKB and paid 0.004 CKB in routing fees. Its available channel balance moved from 400 to 399.996 CKB. The coordinator recorded the circle as `closed`.

| Cost or funding requirement | Testnet CKB |
|---|---:|
| Routing fees for 20 payments | 0.0200000 |
| Wallet distribution and channel opening fees | 0.0002032 |
| **Total observed fees** | **0.0202032** |
| Capital allocated to five channels, still open at the end | 2,500 |

**The main adoption question is liquidity.** Opening a 500 CKB channel for a 1 CKB contribution is a significant hurdle. The pilot will measure how many people can reuse existing channels, how much liquidity they need and where they abandon setup. Channel funding is separate from group collateral and from fees.

### How to check the evidence

1. Open the [wallet distribution transaction on Pudge](https://pudge.explorer.nervos.org/transaction/0x0c61c7bbd6689c32989f227847be8b460a7803192810559c01cd945511a6c812). For each channel, the first 32 bytes of its `channelOutPoint` in the receipt identify the L1 funding transaction.
2. Inspect the [20 payment records](portal/fibercircle/deployments/browser-cycle.json). Each includes the payer, recipient, payment hash, amount, fee and the observed `Success` and `Paid` states. Amounts are in shannons, with 100,000,000 shannons per CKB.
3. From the repository root, run the [offline checker](portal/fibercircle/verify-browser-cycle.mjs) with Node.js 24. It requires no wallet, credentials, network access or package installation.

```sh
node portal/fibercircle/verify-browser-cycle.mjs
```

The checker validates distinct hashes, expected payer and recipient pairs, recorded statuses, fees and balance changes. Fiber payments occur off-chain. These records document what the clients observed and cannot independently prove settlement from L1. The trial used **no group collateral** and measured technical execution. Independent user testing remains a pilot goal.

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

## What the CKB community gains

Other builders can already inspect the [hold-invoice browser check](portal/scripts/check-circle-runtime.mjs), [signed-invoice verifier](portal/fibercircle/infra/invoice/) and [rules test vectors](portal/fibercircle/spec/test-vectors.json). Sponsorship would fund three further public deliverables.

- A reproducible browser test covering five wallets, retries and recovery after an interrupted payment.
- A worked example connecting Fiber contributions to CKB collateral, with transaction references and a final balance reconciliation.
- A bilingual pilot report documenting setup time, liquidity requirements, completion rates and failures on real devices.

## What stands between the PoC and production

1. **Signing and collateral.** The Portal requires a matching open L1 state before payment and settlement. Its single-wallet transaction flow currently covers the first round under restricted terms. When the organiser and recipient differ, the opening step can stall. Later rounds and final vault release need coordinated signatures and fee inputs.
2. **Payment evidence and recovery.** The coordinator validates signed invoices but relies on recipient reports for settlement status. It needs independently verifiable payment evidence, safe retries and a dispute process before applying penalties. The current verifier also rejects requests beyond four concurrent checks.
3. **Wallet safety and usability.** Browser keys and invoice secrets currently depend on local browser storage. Recovery after device loss, JoyID on physical phones, channel reuse and clear liquidity requirements need testing.
4. **Reliable scheduling.** Render Free can sleep during inactivity. The coordinator must reconcile elapsed deadlines and actual payment states after a restart. Production operation needs monitoring, tested backups and a hosting plan that meets the required availability.

## Three-month development roadmap

Work began on 28 November 2026, before this funding request. As of 14 December, the first phase is in progress. The dates below are development targets. Each USD 500 milestone has a proposed acceptance test and a public demo. The sponsor and maintainer can review the evidence together before moving to the next milestone.

### 28 November – 27 December 2026 — Make the public Testnet flow reliable

**In progress · USD 500 requested**

- Queue invoice verification with bounded concurrency. Cover circles of 5, 8, 10 and 20 members.
- Prevent users from selecting terms the signing flow cannot execute. Show required collateral, available channel balance and incoming liquidity before commitment.
- Track pending, failed and settled payments separately. Allow retries after confirmed failure and prevent duplicate transfers.
- Test JoyID on physical phones, including account switching, cancelled signatures and session renewal.

**Acceptance criteria** — A five-person group can join and complete a clearly labelled Fiber-only Testnet cycle through the hosted Portal. All four group sizes pass invoice publication tests. A failed payment can be retried without double payment.

### 28 December 2026 – 27 January 2027 — Complete the collateral-backed cycle

**Planned · USD 500 requested**

- Support separate organiser and recipient signatures, later rounds, sponsored fees and final collateral release.
- Reconcile contract state with each round's invoices and payment evidence. Prevent automatic penalties when evidence conflicts.
- Exercise late payments, cancellation, partial settlement, refunds and disputes on Testnet.

**Acceptance criteria** — Five participants complete five collateral-backed rounds through the hosted Portal with different organiser and recipient roles. Publish a redacted record of all 20 payments, L1 transaction hashes and final collateral balances.

### 28 January – 27 February 2027 — Prepare a controlled pilot

**Planned · USD 500 requested**

- Improve key storage and recovery. Test device loss, browser resets and channel recovery with Testnet funds.
- Add monitoring, request limits, deadline reconciliation, database restore checks and an incident response guide.
- Recruit at least 10 independent Testnet participants for two five-person groups. Document usability issues and prepare a threat model and an independent review checklist.

**Acceptance criteria** — Target at least 8 of 10 participants completing setup without developer assistance. Report actual enrolment, median setup time, payment completion, failed attempts and recovery outcomes, including missed targets. Publish a recovery drill and a release decision. Keep Mainnet disabled until independent security review, reliable fund recovery and operational readiness are demonstrated.

## Developer and public accountability

[@ntudatit](https://github.com/ntudatit) maintains FiberCircle inside CellRoute. The implementation spans TypeScript, Rust, browser wallet integration and deployment. Review the [shared wallet integration](https://github.com/ntudatit/cell-route/commit/5e6517a), [public router integration](https://github.com/ntudatit/cell-route/commit/2c353af) and [PostgreSQL deployment](https://github.com/ntudatit/cell-route/commit/8b43a7d).

The maintainer will publish code changes, test instructions, redacted results, spending summaries and unresolved issues at each milestone. Pilot reporting will use aggregate data and exclude private keys, wallet recovery material and participant identities. The repository is public. A project-wide licence and a review of third-party licences are planned before distributing reusable components.

## Funding request

**USD 500 per month for three months · USD 1,500 total.** One sponsor can support the full pilot, or multiple contributors can share the monthly target. The budget covers part-time development and validation. Participant deposits and a professional security audit are outside its scope.

| Proposed use | Per month | Three months |
|---|---:|---:|
| Engineering and integration | $400 | $1,200 |
| Infrastructure, monitoring and device testing | $60 | $180 |
| Documentation and community pilot | $40 | $120 |
| **Total requested** | **$500** | **$1,500** |

**Sponsor a month or join the pilot.** [Open a GitHub issue](https://github.com/ntudatit/cell-route/issues/new?title=FiberCircle%20sponsorship%20or%20pilot%20support) or email [ntudat.it@gmail.com](mailto:ntudat.it@gmail.com) with the milestone you would like to support. We also welcome CKB contract reviewers, Fiber node operators and JoyID mobile testers.
