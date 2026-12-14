# FiberCircle coordinator

From `portal/fibercircle`, install from the lockfile with `npm ci` and run `npm run start:coordinator`.
The server defaults to `127.0.0.1:8081`, creates `data/coordinator.sqlite`, and uses CCC's Pudge
Testnet client. Use `.env.example` as a reference for the public settings in `.env.coordinator`.
`GET /health` reports process
readiness. Run local tests with `npm run ci:test`.

Set `FIBER_INVOICE_RPC_URL` to a private endpoint exposing the Fiber v0.10.1 `parse_invoice` method.
Use a method allowlist if the endpoint fronts a funded hub. The coordinator checks the encoded invoice's
Testnet currency, amount, asset, payment hash, signed payee key, and lifetime. The browser needs to
allow for the time between creation and publication when setting invoice expiry. Transfer status comes
from the member wallets. [Fiber invoice RPC](https://www.fiber.world/docs/api-reference/payments/invoice)

Set `CKB_CIRCLE_CODE_HASH` to the deployed code cell's Type ID script hash once Testnet deployment is
approved. The organiser can attach the circle instance's Type ID to the coordinator record. Circle
reads query the exact instance type and include the live cell and mismatch fields when found. A
separate chain endpoint exposes the same observations. Until code deployment and circle attachment,
chain status is `pending`. [Contract ABI](../../contracts/circle/README.md) · [Deployment plan](../../contracts/deployment/TESTNET.md)

## Wallet authentication

Post the public Testnet address to `/v1/auth/challenge`. Sign the returned `message` as an exact UTF-8
string with the browser wallet. Post `challengeId` and the CCC `signature` object to `/v1/auth/session`.
The five-minute challenge can be consumed once. Send `Authorization: Bearer <token>` for authenticated
calls. Sessions expire after eight hours. The verifier supports the primary JoyID P-256 passkey and
native CKB secp256k1. It verifies the signature and binds the public key to the address's locking script.
[CCC message signing](https://docs.ckbccc.com/en/docs/guides/sign-message)

## HTTP API

Bodies use JSON. Monetary amounts are decimal strings in the asset's smallest unit. Input durations
and timeline timestamps use integer seconds. In the table, `:id` refers to the coordinator circle ID.
Round actions include integer `round` and `attempt` fields so delayed reports cannot affect a new attempt.

| Method and path                         | Input or result                                                                                                                                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/circles`                      | `name`, `liquidityProvider` lock hash, `bond`, `period`, `requestWindow`, optional `asset` type hash and `fallbackOrder`. `params` holds `n`, `contribution`, `baseDeposit`, `commission`, `window`, `challengeWindow`, `feeRateBp`, `lpShareBp`, `depositShareBp`. |
| `GET /v1/circles/:id`                   | Member positions, parameters, projected round, and chain reconciliation.                                                                                                                                                                                            |
| `POST /v1/circles/:id/invite`           | Empty body. Returns organiser's reusable invite URL and token while forming.                                                                                                                                                                                        |
| `GET /v1/invites/:token`                | Public preview of the circle and its terms.                                                                                                                                                                                                                         |
| `POST /v1/invites/:token/join`          | A signed-in applicant supplies their compressed `fiberKey` in hex without `0x`.                                                                                                                                                                                     |
| `GET /v1/circles/:id/membership`        | Applicant's own pending, approved or rejected decision.                                                                                                                                                                                                             |
| `POST /v1/circles/:id/members/decision` | Organiser supplies the applicant `lockHash`, `decision` and optional `vouched` flag.                                                                                                                                                                                |
| `POST /v1/circles/:id/start`            | Empty body. Organiser starts a full circle and the first request window.                                                                                                                                                                                            |
| `POST` / `GET /v1/circles/:id/chain`    | Organiser attaches `chainId` with POST. GET returns current observation and mismatched fields.                                                                                                                                                                      |
| `GET /v1/circles/:id/round/timeline`    | Current request and payment deadlines, draw commitment and reveal, status and next scheduled request time.                                                                                                                                                          |
| `POST /v1/circles/:id/round/request`    | Eligible member supplies their wallet `signature` over `round.requestMessage`.                                                                                                                                                                                      |
| `POST /v1/circles/:id/round/approve`    | Organiser authorises the selected winner to publish invoices for this attempt.                                                                                                                                                                                      |
| `POST /v1/circles/:id/round/invoices`   | Winner supplies one `{ memberIndex, hash, invoice }` per outstanding contributor.                                                                                                                                                                                   |
| `GET /v1/circles/:id/round/invoice`     | Contributor's own invoice during collection.                                                                                                                                                                                                                        |
| `POST /v1/circles/:id/round/report`     | `hash` and `status`. Contributor reports `paid`. Winner reports `held`, `settled`, `cancelled` or `refunded`.                                                                                                                                                       |
| `GET /v1/circles/:id/history?after=0`   | Ordered persisted events. Pass `nextAfter` to fetch the next page until it is `null`.                                                                                                                                                                               |

## Scheduling and settlement evidence

The scheduler persists a seed commitment for each round. A linked circle accepts requests after
the organiser confirms the indexed commitment. The reveal includes the seed and sorted signed
requests. A linked round includes the transcript hash and Open witness proof. With an empty request
list the scheduler picks the next eligible member in the fallback order.
Reminders appear as `payment-reminder` history events addressed to outstanding member indices. The
next request window is scheduled one `period` after the preceding round completes.

The winner's reports drive settlement. At a missed deadline the scheduler waits for confirmation
that every invoice was cancelled or refunded. The shared reducer projects the defaults and their
challenge period before a retry opens for the same winner. A partial settlement pauses the retry for
review. L1 claims, payouts and round closes require separate member-signed transactions. Locked
deposits, bond and pool in the coordinator response are projections until matched against the chain.
The reducer uses an internal accounting budget for mathematical checks. Actual member wallet balances
are never inferred from it or returned by the API.

## Draw, collateral and commission actions

| Path under `/v1/circles/:id`           | Actor and effect                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /round/confirm-draw`             | The organiser starts the request window after the indexed idle circle cell contains this round's commitment.                                                              |
| `POST /round/full-collateral`          | The selected winner exchanges their discount for a fully funded deposit. A linked circle requires the indexed updated deposit and vouch flag.                             |
| `POST /round/commission/invoice`       | The organiser supplies `hash`, `invoice`, `payee` and `replaces`. Use null for the first invoice. The browser retires an expired invoice before requesting a replacement. |
| `GET /round/commission/invoice`        | The winner can fetch the current encoded commission invoice.                                                                                                              |
| `POST /round/commission/confirm`       | After observing a settled payment, the organiser supplies the invoice `hash` and wallet `signature` over the exact receipt message in the round view.                     |
| `POST /round/commission/confirm-close` | The organiser or winner confirms the indexed Close round after the receipt is recorded.                                                                                   |

A nonzero commission pauses round completion after contribution settlement. The organiser's
browser monitors its own Fiber invoice and supplies a signed receipt. For a linked circle, the
receipt enables the final indexed close check. The organiser and winner authorise the CKB
transaction with their own locks. [Contract ABI](../../contracts/circle/README.md)
