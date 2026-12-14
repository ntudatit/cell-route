# FiberCircle | Technical overview and development roadmap

**14 December 2026 · CellRoute · CKB Pudge Testnet · Proof of concept**

FiberCircle is a rotating savings and credit association (ROSCA) application. In each round, every member except the recipient pays the recipient directly over Fiber. In collateral-backed circles, CKB Layer 1 (L1) records contract state and locks collateral. The organiser manages membership and approves rounds. The recipient issues invoices and settles payments on their own Fiber node.

**Recommendation for reviewers** — Continue testing with five-member groups on Testnet. Prioritise a full cycle that members can complete through the Portal without developer assistance, including verifiable fund recovery. Keep Mainnet disabled. Two separate trials demonstrate **five Fiber-only rounds** and **one collateral-backed Testnet round**.

[Evidence](#evidence) · [Feature map](#features) · [Architecture](#architecture) · [Round sequence](#round) · [Financial rules](#money) · [Risks](#risks) · [Roadmap](#plan) · [Review questions](#review) · [Documentation and testing](#docs)

<a id="evidence"></a>
## 1. What has been demonstrated?

| Review question | Evidence | Limits of the evidence |
|---|---|---|
| Can visitors find circles and inspect their terms? | The [Testnet directory](https://cellroute.vercel.app/fibercircle/circles) and [UI review in Vietnamese](FiberCircle-review-vi.md) document three examples with 5, 8 and 10 seats at two screen widths. | Viewing terms leaves contribution collection and fund recovery untested. The [sample circle](https://cellroute.vercel.app/fibercircle/sample) uses simulated data for UI exploration. |
| Can five wallets each receive a full payout in turn? | The [Chrome trial receipt](portal/fibercircle/deployments/browser-cycle.json) records five rounds, 20 unique payment hashes and 20 pairs of sender `Success` and recipient `Paid` results. | The harness used a local Coordinator, Neon, five Chrome profiles, Bracer and shortened rounds. It recorded `contractCollateral=false`. The trial did not exercise the full hosted Portal workflow. |
| Has the contract run on a live network? | The [Pudge deployment record](portal/fibercircle/deployments/testnet.json) and [first-round receipt](portal/fibercircle/deployments/round-1.json) document 10 L1 transactions and four Fiber contributions. | Evidence is still needed for multiple collateral-backed rounds and final collateral release through the Portal. |
| Where has multi-round logic been tested? | The [web transaction fixtures](portal/fibercircle/apps/web/test/circle-tx.test.ts) and [CKB-VM test](portal/fibercircle/contracts/tests/tests/browser.rs) simulate five rounds and vault release with a separate fee payer. | Fixtures leave real multi-wallet signing untested. A local npm rerun passed 34/34 tests across eight files. The VM results come from existing project records. |

**How to read the results** — A circle marked `closed` in the database, release of collateral on L1 and closure of a Fiber channel are three separate events. Reviewers should request evidence for each event claimed in a milestone report.

<a id="features"></a>
## 2. Feature map and implementation status

The diagram shows the intended user journey. The table distinguishes features available in the UI from behaviour implemented only in code or described in the design.

```mermaid
flowchart TD
    A["Visitor browses public circles or opens an invitation"] --> B["Connect wallet and sign in"]
    B --> C["Organiser sets terms and invites members"]
    B --> D["Member reviews obligations and applies"]
    C --> D
    D --> E{"Organiser approves?"}
    E -->|Rejected| F["Close application"]
    E -->|Approved| G["Check channel, liquidity and any required collateral"]
    G --> H["Fill all seats and start the cycle"]
    H --> I["Request a payout, select a recipient and approve the round"]
    I --> J["Issue invoices and collect contributions over Fiber"]
    J --> K{"Payment status"}
    K -->|All held| L["Settle payments and close the round"]
    K -->|Deadline missed| M["Cancel or refund payments and handle challenges"]
    K -->|Partial settlement or conflicting reports| N["Pause for reconciliation"]
    M -->|Eligible to retry| I
    M -->|Dispute unresolved| N
    L -->|Members still awaiting payout| I
    L -->|Everyone has received a payout| O["Close the circle, reconcile balances and release any collateral"]
```

| Use cases in the [specification](portal/fibercircle/spec/SPEC.md) | Implemented | Remaining work or verification |
|---|---|---|
| S1–S8 · Group formation | English and Vietnamese Portal screens, wallet-specific signed sessions, public and private circles, invitations, applications with a Fiber public key, approval, rejection and organiser vouching. | Test JoyID on physical phones, account switching and cancelled signatures. Block unsupported terms before members fund their wallets. |
| R1–R3, R7 · Recipient selection | The Coordinator commits to a secret seed before accepting signed requests. The draw selects an eligible member and uses a fallback order when there are no valid requests. | Reproduce results from published data. Handle organiser downtime and contested draws. |
| R4–R6 · Opening, collecting and closing | First-round transaction builder, hold invoices, sender reports, recipient hold confirmations and settlement. The API includes commission handling. | Coordinate signatures when the organiser and recipient differ, support subsequent rounds and verify payment outcomes independently. |
| E1–E11 · Exceptions | Reminder scheduling, deadlines, refund, challenge and manual review states, and rules for covering shortfalls. | Exercise network and device loss, timeouts, partial settlement, member exits, replacements and responses to claims on Testnet. |
| C1–C4 · Completion | History, final balance allocation rules and a vault release test. | Verify each wallet balance after collateral release through the Portal. Statement export and starting another cycle with the same group remain proposals in the specification. |

<a id="architecture"></a>
## 3. Deployment architecture and responsibilities

```mermaid
flowchart LR
    subgraph Client["Member browser"]
        UI["CellRoute Portal / React"]
        W["CKB wallet / JoyID or secp256k1"]
        F["Fiber WASM node"]
        UI -->|Request signature| W
        UI -->|Create, pay and settle invoices| F
    end
    subgraph Backend["Coordination service"]
        API["Node.js Coordinator / Render"]
        R["TypeScript rules engine"]
        V["Rust invoice verifier"]
        DB[("PostgreSQL / Neon")]
        API --> R
        API --> V
        API <-->|State and history| DB
    end
    UI <-->|HTTP API over HTTPS| API
    F <-->|WSS| Router["Public Fiber router"]
    Router <--> Peer["Counterparty Fiber node"]
    W -->|Sign and submit transactions| CKB["CKB Pudge / Rust Circle script"]
    API -->|Read and reconcile via RPC| CKB
```

| Component | Technical responsibilities and boundaries |
|---|---|
| [Portal](portal/fibercircle/apps/web/src/portal.tsx) · [Wallet session](portal/fibercircle/apps/web/src/portal-session.ts) | Vercel serves the UI. The wallet signs a message to establish a separate Coordinator session. Account changes require identity and permission checks. |
| [Fiber runtime](portal/fibercircle/apps/web/src/fiber-runtime.ts) · [Payments](portal/fibercircle/apps/web/src/payment.ts) | The browser node manages channels, keys and payment preimages. The Portal wallet and the Fiber funding address serve different purposes. Routers forward payments. |
| [Coordinator](portal/fibercircle/apps/coordinator/src/coordinator.ts) · [Scheduler](portal/fibercircle/apps/coordinator/src/index.ts) · [PostgreSQL](portal/fibercircle/apps/coordinator/src/postgres.ts) | The service manages permissions, deadlines, recipient selection, invoice reports and history. The API circle ID is distinct from the contract-linked `chainId`. A database record alone cannot establish that funds arrived. |
| [Verifier adapter](portal/fibercircle/apps/coordinator/src/native-invoice.ts) · [Rust verifier](portal/fibercircle/infra/invoice/src/main.rs) | Checks invoices against the expected payee, amount, asset, hash and deadline. A valid invoice can still be unpaid. |
| [Transaction builder](portal/fibercircle/apps/web/src/circle-tx.ts) · [L1 reconciliation](portal/fibercircle/apps/coordinator/src/chain.ts) · [Script](portal/fibercircle/contracts/circle/src/rules.rs) | The web app builds transactions, the wallet signs them and the script validates state transitions and assets. The Coordinator reads L1 state. Off-chain contributions require separate Fiber receipts. |

### API reference for integration review

See [routing and input validation](portal/fibercircle/apps/coordinator/src/http.ts), [data types](portal/fibercircle/apps/coordinator/src/model.ts) and the [web client](portal/fibercircle/apps/web/src/api.ts). Paths beginning with `/` are full Coordinator paths. All other entries are relative to `/v1/circles/{id}/`.

| Task | Main endpoints |
|---|---|
| Health and authentication | `GET /health`, `POST /v1/auth/challenge`, `POST /v1/auth/session` |
| Discovery, membership applications and creation | `GET /v1/public-circles`, `POST /v1/public-circles/{id}/join`, `POST /v1/invites/{token}/join`, `POST /v1/circles` |
| Administration | `membership`, `listing`, `invite`, `members/decision`, `chain`, `start` |
| Recipient selection and collection | `round/confirm-draw`, `round/request`, `round/approve`, `round/invoices`, `round/invoice`, `round/report` |
| Closing and history | `round/commission/confirm`, `round/confirm-close`, `round/timeline`, `history` |

<a id="round"></a>
## 4. How does a collateral-backed round work?

This sequence shows the intended successful path with zero commission. The UI still has limitations when two different wallets must co-sign and when the circle advances to the next round.

```mermaid
sequenceDiagram
    participant TV as Member
    participant DV as Coordinator
    participant CV as Organiser
    participant NN as Recipient
    participant L1 as CKB L1
    CV->>L1: Record draw commitment
    DV->>L1: Verify commitment
    TV->>DV: Submit signed payout request
    DV-->>CV: Publish draw result
    CV->>DV: Approve round
    NN->>DV: Issue one invoice per contributor
    DV->>DV: Verify terms and hashes
    CV->>NN: Coordinate signatures to open the round
    NN->>L1: Open round with payment hashes and collateral
    DV->>L1: Check for matched and open
    loop Each contributor
        TV->>DV: Fetch assigned invoice
        TV->>NN: Pay over Fiber
        TV->>DV: Report payment submission
        NN->>DV: Report payment held
    end
    DV-->>NN: All contributions ready for settlement
    NN->>NN: Settle payments on the Fiber node
    NN->>DV: Report outcome for each invoice
    NN->>L1: Sign round closure
    DV->>L1: Reconcile state before the next round
```

**Three payment signals** — The sender sets `paidReported` to report submission. The recipient reports `held` when funds are on hold and `settled` after settlement. The Coordinator currently relies on the recipient for the last two statuses. When reports conflict, reconcile evidence from both ends before applying a penalty or closing the round.

| Scenario | Coordinator behaviour | Acceptance checks |
|---|---|---|
| All contributions ready before the deadline | `collecting → settling`, then process `commission` if applicable or wait in `awaiting-close` according to the configuration. | Count each hash exactly once. Check the amount received and, for collateral-backed rounds, the L1 state. |
| Deadline expires during collection | Enter `refunding` and check cancellations or refunds before entering `challenge`. | Confirm release of held funds, allow time to answer claims and retain a traceable record of the next attempt. |
| A refund is required after partial settlement | The Coordinator can enter `needs-review`. | Cancelling an invoice cannot be assumed to reverse a settled payment. Assign a reviewer and record the reconciliation outcome. |

<a id="money"></a>
## 5. Financial rules and capital requirements

In a circle of **n** members, each member contributes **c** per round except when receiving the payout. With no defaults or retries, one cycle has **n** rounds, a gross payout of **(n − 1) × c** per round and **n × (n − 1)** transfers. With five members contributing 1 CKB each, every wallet receives 4 CKB once and sends a total of 4 CKB over the other four rounds. The 20 CKB total measures payment volume.

| Item | Calculation or Testnet observation | Product review implication |
|---|---|---|
| Obligations after receiving a payout | `owed = c × remaining rounds`. The first recipient in this example still owes 4 CKB. | Show future contributions before a member requests a payout. |
| Member deposits and organiser bond | Members without an organiser guarantee must cover 100% of their outstanding obligation. For vouched members, multiply the obligation by `depositShareBp / 10,000` and round up. The organiser bond must cover any shortfall. | Show both the required deposit and the additional amount due after crediting existing collateral. The Chrome trial did not lock collateral. |
| Early-payout fee and commission | The early-payout fee is `floor(owed × feeRateBp / 10,000)`. The liquidity provider receives a share and the remainder goes to the common pool. The organiser commission is separate. | The rules engine supports these charges. The current signing flow requires both the early-payout fee and commission to be zero. |
| Channel funding | The trial allocated 500 Testnet CKB per channel, or 2,500 CKB across five channels. All channels remained open at the end. | Measure channel reuse, outbound liquidity and the recipient’s ability to receive 4 CKB. Recovery of channel funding remains unverified. |
| Observed Chrome trial fees | 0.0200000 CKB for routing + 0.0002032 CKB for fund distribution and channel opening = **0.0202032 CKB**. | These figures cover only the recorded trial expenses. A full collateral-backed cycle requires a separate cost estimate. |

See [integer arithmetic in shannons](portal/fibercircle/packages/rules/src/money.ts), [circle rules and final distribution](portal/fibercircle/packages/rules/src/circle.ts), [draw algorithm](portal/fibercircle/packages/rules/src/draw.ts) and [test vectors](portal/fibercircle/spec/test-vectors.json). One CKB equals 100,000,000 shannons. The percentages and RUSD examples in the specification are initial proposals. The trial evidence uses Testnet CKB.

<a id="risks"></a>
## 6. Priority issues and acceptance checks

Priorities follow the [technical review in Vietnamese](FiberCircle-review-vi.md). P0 issues block a claim that the affected workflow is complete. P1 issues should be addressed before testing with independent participants.

| Priority | Issue and impact | Criteria for resolution |
|---|---|---|
| P0 | The [web app](portal/fibercircle/apps/web/src/model.ts) requires matching L1 state and an open round. A circle without a `chainId` can advance through the API while the Portal blocks payment. | Distinguish Fiber-only and collateral-backed modes at creation. Verify that missing L1 confirmation always blocks payment in collateral-backed mode. |
| P0 | [nextAction](portal/fibercircle/apps/web/src/circle-tx.ts) supports CKB, round one, the first opening attempt, no defaults, zero fees and zero commission. Opening requires the same wallet to be both organiser and recipient. | Two distinct wallets can co-sign, complete five rounds, cover transaction fees and release collateral. |
| P0 | Invoice validation leaves receipt of funds independently unverified. | Test false reports, missing evidence and conflicting outcomes. Route unresolved cases to review before applying penalties. |
| P0 | The verifier runs at most four processes while the API submits an entire batch concurrently. Groups of 8, 10 and 20 require 7, 9 and 19 invoices respectively. | Queue verification with bounded concurrency. Test complete valid batches for 5/8/10/20 members and batches containing invalid invoices. Distinguish invalid input from overload. |
| P0 | The runtime stores keys and payment secrets in `localStorage`. The earlier review also flagged exposed Neon credentials for revocation. | Confirm credential rotation, restrict database permissions, isolate keys and rehearse channel recovery after device loss. The review records contain no confirmation of completion. |
| P1 | A `Created` or `Inflight` response can hide the retry button before the final outcome is known. | Allow retries only after confirmed failure. Test reloads and repeated clicks for duplicate payments. |
| P1 | The scheduler runs inside the web process. Service suspension or restarts can delay deadline handling. | Simulate downtime across a deadline, reconcile state before acting and log the decision. |

<a id="plan"></a>
## 7. Roadmap and acceptance criteria

The dates come from the [development plan and sponsorship proposal](README-FiberCircle.md). The proposed budget is USD 500 per milestone, or USD 1,500 in total. It excludes participant deposits and a professional security audit. These targets are open for review.

| Period and status | Main work | Evidence required for acceptance |
|---|---|---|
| **28 Nov–27 Dec 2026** · In progress | Complete the Fiber-only Testnet workflow on the hosted Portal. Queue invoice verification, check liquidity before joining, handle retries and test JoyID on physical phones. | Five participants independently complete a cycle through the hosted Portal with clear disclosure that no collateral is locked. Invoice publication tests pass at all four group sizes. Retrying a failed payment produces no duplicate transfer. |
| **28 Dec 2026–27 Jan 2027** · Planned | Support co-signing, subsequent rounds, sponsored transaction fees and final collateral release. Test late payments, cancellation, refunds, disputes and partial settlement. | Five participants complete five collateral-backed rounds with different wallets for the organiser and first recipient. Publish a redacted record of 20 contributions, L1 transaction hashes and each member’s final collateral balance. |
| **28 Jan–27 Feb 2027** · Planned | Test key and channel recovery, monitoring, request limits, database restoration, incident response and risk review. Run a pilot with two independent groups. | Invite at least 10 participants. Target 8/10 completing setup unaided. Report median setup time, payment completion, failures and recovery outcomes. Record missed targets and a decision to proceed or pause. |

**Mainnet readiness** — Consider Mainnet only after an independent security review, a successful fund recovery drill and confirmation of operational readiness. A separate release decision is required after the third milestone.

<a id="review"></a>
## 8. Questions for management and the CKB community

These proposals are open for discussion. They have not been added to the roadmap.

| Decision | Initial proposal | How to evaluate it |
|---|---|---|
| Should the pilot prioritise existing groups or public discovery? | Start with two invitation-only groups of five. Keep the public directory available for reviewing terms. | Compare conversion from viewing terms to applying, gaining approval and meeting liquidity requirements. Record why people leave at each step. |
| How can new members understand the capital required? | Preview channel balance, inbound liquidity, collateral, fees and outstanding obligations before application. | Ask participants to explain how much capital they need, how much they can recover and when. |
| Who handles conflicting wallet reports? | Assign a reconciliation owner, set a response deadline and define minimum evidence. Add a case view indexed by round and payment hash. | Simulate disconnection after submission. Measure resolution time, duplicate transfers and incorrect penalties. |
| What should follow reliable fund recovery? | Compare demand for statement export, repeat cycles and member replacement before adding more asset types. | Ask participants which tasks they still perform outside the app and how often. |

**Feedback template** — Copy one row per decision. Use [GitHub Issues](https://github.com/ntudatit/cell-route/issues/new) for follow-up if needed. Keep wallet keys, payment preimages, invitation tokens and connection credentials out of reports.

| Feature / use case | Scenario and affected users | Proposal and benefit | Risk / cost | Success measure | Priority, owner and due date | Decision |
|---|---|---|---|---|---|---|
| … | … | … | … | … | … | Approve / test further / defer |

<a id="docs"></a>
## 9. Documentation, source code and verification

| Topic | References |
|---|---|
| Overview and usage | [Project report and budget](README-FiberCircle.md) · [Vietnamese review](FiberCircle-review-vi.md) · [Portal handbook, section 06 (Vietnamese)](docs/index.html#circle) · [Public directory API](https://cellroute-fibercircle.onrender.com/v1/public-circles) |
| Business rules | [Parameters, formulas, permissions and S/R/E/C use cases](portal/fibercircle/spec/SPEC.md) · [Rules tests](portal/fibercircle/packages/rules/test/rules.test.ts) · [Coordinator cycle tests](portal/fibercircle/apps/coordinator/test/cycle.test.ts) |
| Setup and operations | [Subproject README](portal/fibercircle/README.md) · [Example configuration](portal/fibercircle/.env.example) · [Testnet operations and self-hosted hub option](portal/fibercircle/infra/testnet/OPERATIONS.md) · [Render](render.yaml) · [CI](.github/workflows/ci.yml) |
| Contract | [Molecule schema](portal/fibercircle/contracts/circle/schema/circle.mol) · [State and operations](portal/fibercircle/contracts/circle/src/state.rs) · [VM tests](portal/fibercircle/contracts/tests/tests/vm.rs) · [Pudge deployment procedure](portal/fibercircle/contracts/deployment/TESTNET.md) |
| Fiber evidence | [Router receipt](portal/fibercircle/deployments/public-router.json) · [Router verification](portal/fibercircle/verify-router.mjs) · [First-round verification](portal/fibercircle/verify-round.mjs) · [Five-round Chrome verification](portal/fibercircle/verify-browser-cycle.mjs) · [Portal runtime check](portal/scripts/check-circle-runtime.mjs) |

**Archived documentation at revision `8b43a7d`** — These files are absent from the working tree used for this review. Consult them for historical design context and check the current implementation before applying their guidance.

[Web](https://github.com/ntudatit/cell-route/blob/8b43a7df1427c912f0ab4533c3cb6b0dc97e46fd/portal/fibercircle/apps/web/README.md) · [Coordinator](https://github.com/ntudatit/cell-route/blob/8b43a7df1427c912f0ab4533c3cb6b0dc97e46fd/portal/fibercircle/apps/coordinator/README.md) · [Contracts](https://github.com/ntudatit/cell-route/blob/8b43a7df1427c912f0ab4533c3cb6b0dc97e46fd/portal/fibercircle/contracts/README.md) · [Circle script](https://github.com/ntudatit/cell-route/blob/8b43a7df1427c912f0ab4533c3cb6b0dc97e46fd/portal/fibercircle/contracts/circle/README.md) · [Error codes](https://github.com/ntudatit/cell-route/blob/8b43a7df1427c912f0ab4533c3cb6b0dc97e46fd/portal/fibercircle/contracts/ERRORS.md) · [Fiber Hub](https://github.com/ntudatit/cell-route/blob/8b43a7df1427c912f0ab4533c3cb6b0dc97e46fd/portal/fibercircle/infra/hub/README.md)

### Local verification

Use Node.js 24 and npm 11. From the repository root, run the following commands to check the TypeScript workspaces and npm test suite.

```powershell
Set-Location portal/fibercircle
npm ci
npm test
npm run ci:lint
npm run ci:build
```

To inspect the integrated UI, open two terminals in `portal`. Run `npm ci` followed by `npm run dev` in the first. Run `npm run circle:coordinator` in the second with `COORDINATOR_WEB_ORIGIN` set to the exact Portal origin. Check `/fibercircle-api/health` and then open `/fibercircle/circles`. Read the [configuration guide](portal/fibercircle/README.md) before connecting a Testnet wallet.

**Verification scope** — The 14 December 2026 review ran `npm test` with existing dependencies and checked the JSON receipts. It did not rerun lint, the full build, Rust/CKB-VM tests, physical-device tests or network transactions. Deployment and network results come from the project records available on that date.
