# FiberCircle on CKB Testnet

Open **Apps → FiberCircle** in the CellRoute Testnet portal. The portal renders
the app at `/fibercircle` with the shared sidebar, header and browser history.
Choose **Open sample circle** to inspect simulated data at `/fibercircle/sample`.
FiberCircle uses the connected portal wallet for signatures and CKB transactions.
The coordinator accepts JoyID and CKB secp256k1 signatures. A signed login
message opens a separate coordinator session for the current wallet.

## Local setup

In `portal`, run `npm ci` and `npm run dev` with Node 24 and npm 11. The portal
prepares the workspace dependencies and builds its rules before serving the app.
Use the portal origin, normally `http://localhost:5173`. No second web server is needed.

For live features run `npm run circle:coordinator` from `portal` in another terminal.
Set `COORDINATOR_WEB_ORIGIN` in `fibercircle/.env.coordinator` to the exact
portal origin. The default development proxy forwards `/fibercircle-api` to
`127.0.0.1:8081`. Check `/fibercircle-api/health` before connecting a wallet.

## Testnet configuration

Use `portal/.env.local` or the web build environment. Rebuild after changes.

| Web variable | Value |
| --- | --- |
| VITE_COORDINATOR_URL | Public HTTPS origin of the coordinator. Defaults to /fibercircle-api on the portal origin. Configure a reachable endpoint on static hosting. |
| VITE_CKB_RPC_URL | Optional Pudge RPC override |
| VITE_FIBER_HUB_MULTIADDR | Browser-reachable WS on loopback or WSS on HTTPS with a peer ID |
| VITE_FIBER_HUB_PUBKEY | Compressed public key of the 0.10.1 Testnet hub |
| VITE_CKB_CIRCLE_CODE_HASH | Reviewed code cell Type ID script hash |
| VITE_CIRCLE_TX_HASH | Deployment transaction hash |
| VITE_CIRCLE_OUTPUT_INDEX | Decimal code output index |

Set the coordinator variables in `portal/fibercircle/.env.coordinator` from [.env.example](.env.example).
Use the same code hash for `CKB_CIRCLE_CODE_HASH`. Point `FIBER_INVOICE_RPC_URL` at a private
parse-only endpoint. [Invoice parser](infra/testnet/parse-invoice.mjs) listens on 127.0.0.1:8230.
Set `FIBER_RPC_PORT` to the private hub RPC port when starting the parser. Keep keys and invoice
preimages out of the coordinator. The browser Fiber node has its own payment identity. Never enter production credentials.

The optional Docker Compose profile `fibercircle` starts a coordinator on the
internal network. Configure `PUBLIC_ORIGIN`, `CIRCLE_CODE_HASH` and
`CIRCLE_INVOICE_PARSER_URL`. Nginx proxies the coordinator through `/fibercircle-api/`.
Only `/fibercircle-runtime.html` uses cross-origin isolation for the payment node.
For a rehearsal, build with `VITE_CIRCLE_SAMPLE_ONLY=true`. The sample prevents sign-in,
ignores saved sessions and opens the example even for deep links. To enable a live deployment,
set the public endpoints and verified deployment settings, omit the sample-only override and rebuild.
Only the payment runtime needs COOP/COEP. The wallet page must allow the JoyID popup.

## First-round rehearsal

1. Follow [manual approval](contracts/deployment/TESTNET.md) for Pudge and fund five distinct Testnet wallets and their Fiber channels. Check hub-side liquidity for the full pot.
2. Choose CKB, zero early fee and zero commission. For five members at 1 CKB each, use a 2 CKB base deposit and at least a 2 CKB bond. Fund state capacity, vault reserves, collateral and fees separately. Deposits and bond remain locked after this round.
3. Create and sign the circle, then invite the organiser as the first member. Approve each member without vouching. Each signs the deposit in approval order. Start, activate on CKB, publish the seed commitment and verify it before requests open.
4. The single-signer path requires the organiser to win. For a deterministic rehearsal, nobody requests the round, so the first eligible member wins by the published fallback order. Verify the draw, approve and publish invoices, then sign Open. Wait for an indexed match before paying.
5. Each of the other four members pays their own hold invoice. The winner settles, signs Close and checks the indexed close. Record transaction and payment hashes and compare wallet balances before declaring success.

## Verification

From `portal/fibercircle`, run `npm run ci:lint`, `npm test` and `npm run ci:build`.
See [contract tests](contracts/README.md) for the CKB-VM suite.

The sample contribution is simulated. Automated tests use fixture wallet locks, simulated payments
and a local indexer. The integrated browser connected to a loopback Pudge hub on 14 December 2026.
The protected Vercel build served both portal and sample HTML. The static sample was also tested
locally in Vietnamese. It opened no wallet and sent no coordinator API requests. The integrated
contract build passed eleven Rust tests including a ten-transaction browser fixture.
The contract is unaudited.

## Pudge run on 14 December 2026

The operator approved the contract deployment. The test used six local CCC secp256k1 wallets,
one for deployment and five for participants. Five independent fnn v0.10.1 participant nodes
connected to a loopback hub. The integrated coordinator authenticated the wallets, checked
invoices and indexed the live state. The operator ran the same TypeScript transaction builder
as the web client from a local test driver. No JoyID or mobile device was used.

All five participants locked their deposits. No one requested an early payout. The organiser
was the first member in fallback order and received four direct payments of 1 Testnet CKB.
All four invoices reached Received before the winner settled them. The sending nodes reported
Success, the receiving node reported Paid, and its channel balance increased by 400,000,000
shannons. The close transaction advanced the circle to round 2. The organiser's bond, vault
reserves and member deposits remain locked. This run covers one round with zero commission
and zero early fee. It does not establish full-cycle withdrawal, RUSD, independent operators,
or a public hosted service.

The [deployment](deployments/testnet.json) and [round receipt](deployments/round-1.json)
contain public hashes only and the winner channel balance observations. From this directory,
run `npm run ci:build:coordinator` and `node verify-round.mjs` to check the live contract
and all ten committed transitions without a wallet. The open cell proves which invoice hashes
were recorded. Payment status is an off-chain observation and cannot be inferred from L1.

On a Windows operator workstation, `node pudge-wallets.mjs` creates or reopens the six local
Testnet wallets under `%LOCALAPPDATA%\CellRoute\Pudge`. Keys are protected by Windows DPAPI
for the current user. The tool checks signed login, wrong-wallet rejection, replay rejection
and balances against the local coordinator and Pudge. It never submits a transaction.
Keep the Windows profile and encrypted wallet file available for future access to the test cells.
