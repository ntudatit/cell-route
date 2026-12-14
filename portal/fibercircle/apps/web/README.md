# FiberCircle web

From `portal/fibercircle`, run `npm ci`. Start the coordinator with `npm run start:coordinator`
and the web app with `npm run dev:web`. Open the web address printed by Vite. The home page
opens an interactive sample circle with English and Vietnamese controls.

## Coordinator and wallet

The app signs the coordinator's one-time challenge with JoyID on Pudge Testnet. Organisers
create circles, share links, approve members, and start the schedule. Members review fees and
deposits before signing a request. The schedule view can replay the published draw, and history
shows the coordinator's recorded decisions and reminders. The browser remembers the language
and a local list of visited circles.

Use the public values in `.env.example` for `VITE_COORDINATOR_URL`, `VITE_CKB_RPC_URL`,
and `VITE_CKB_NETWORK`. The coordinator's allowed web origin must match the address in the
browser.

## Payment setup on Testnet

The round view displays early fees, the LP cut and the surplus pool cut. If the guarantee is
fully committed, a selected winner can fund their remaining contributions in full and check the
new deposit on chain. On a linked circle, the organiser records and checks the seed commitment
before requests can open. The draw details show the transcript hash and the witness for Open round.

For a nonzero commission, the organiser creates an ordinary Fiber invoice in their own browser
node. The winner pays it from their node. The organiser checks receipt and signs the coordinator
message. After the organiser and winner authorise an external Close round transaction, either
can check the indexed close in the app. [Contract actions](../../contracts/circle/README.md)

Set `VITE_FIBER_HUB_MULTIADDR` to a browser-reachable `/ws/` or `/wss/` multiaddress for the
Testnet hub. Set `VITE_FIBER_HUB_PUBKEY` if the hub's Fiber public key is known. The multiaddress's
`p2p` suffix is a peer ID. The runtime reads the connected peer's Fiber public key separately.
The coordinator needs its private invoice parser endpoint as described in its runbook.
[Fiber browser node lab](https://www.fiber.world/labs/browser-node) · [Coordinator runbook](../coordinator/README.md)

Payment setup opens `/fibercircle/fiber-runtime.html` in a separate tab. Serve that route with COOP
`same-origin` and COEP `require-corp`. The application page permits the JoyID popup. The local
Vite and Vercel configurations include the route-specific headers. The runtime keeps its node
and funding keys and held-payment secrets in browser-local storage. Its payment commands stay
inside the browser. The coordinator sees only encoded requests, payment hashes and status reports.

The funding address and readiness state are visible in payment setup. Contributions require a
matching open circle record from the coordinator's chain indexer. An organiser can attach a
deployed circle's Type ID under Technical details. The first-round CKB composer runs in local VM fixtures. JoyID signing and a funded round through
the deployed app remain unverified. See the [integration guide](../../README.md).

The dashboard photograph of Đà Lạt Market is by Jeremy Brady. [Photograph](https://unsplash.com/photos/woman-sitting-at-a-vibrant-fruit-stand-675E30NDIVo) · [Unsplash license](https://unsplash.com/license)
