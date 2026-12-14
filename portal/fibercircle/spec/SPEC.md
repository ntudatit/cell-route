# FiberCircle implementation spec

This is the build-oriented summary of `docs/01-proposal.md`. Where the two differ, ask the user.
All parameter values are starting proposals, not validated with users.

## 1. Actors

| Actor | What they do | What they can never do |
| --- | --- | --- |
| Organiser | Creates the circle, approves members, vouches for members, locks a bond, co-signs "open round", earns a commission | Hold or redirect the pot |
| Member | Locks a deposit, pays each round's contribution, asks for a round, receives the pot once per cycle | Receive twice in one cycle |
| Winner | The member receiving in the current round. Issues the round's invoices and settles them | Open a round that breaks the bond limit |
| Hub | Team-run Fiber node that routes payments between members | Hold a preimage or settle on anyone's behalf |
| Coordinator (backend) | Schedules rounds, runs the draw, tracks status, sends reminders | Hold keys or preimages; move funds |
| Liquidity provider | Funds the hub's side of member channels; earns 20% of early-payout fees | — |

## 2. Parameters (per circle)

| Name | Meaning | Starting value |
| --- | --- | --- |
| `n` | Number of members | 5 to 20 |
| `contribution` (c) | Paid by each member each round, except the winner | e.g. 100 RUSD |
| `period` | Time between rounds | 1 day for the target user |
| `window` | Time members have to pay in a round | about 2 hours |
| `base_deposit` | Locked by every member at joining | 2 × c |
| `deposit_share` | Share of the amount still owed that a winner must hold as deposit | 100% for a new member, 50% for a member the organiser vouches for |
| `fee_rate` | Early-payout fee per remaining round, as a share of c | 10% |
| `lp_share` | Share of each fee paid to the liquidity provider | 20% |
| `commission` | Paid by the winner to the organiser each round | set by the organiser |
| `bond` | Locked by the organiser | at least half a pot; about 1.6 pots lets every member take the pot at a 50% deposit |

Pot = (n − 1) × c. One cycle = n rounds when nobody misses a window.

## 3. One round

1. Coordinator announces the round and opens requests.
2. Members who have not received may ask for the round. Requests are signed and visible to the circle.
3. Draw (section 6). With no requests, the next member in `fallback_order` is the winner.
4. Winner opens the round on L1: pays the fee, tops up the deposit, posts one payment hash per contributor.
   The organiser co-signs. The script enforces the bond limit.
5. Each other member pays c to the winner over Fiber, by hold invoice issued from the winner's node.
6. When all payments are held, the winner settles them all and receives the pot.
   If someone misses the window, the held payments are released (cancel, or expiry as fallback) and the round is re-run.
7. Winner pays the commission to the organiser over Fiber. Round is closed on L1; the winner is marked as received.

The all-or-nothing rule in step 6 is app policy. The winner holds the preimages and could settle early;
that harms no one, because each payment is owed to the winner anyway.

## 4. Rules and formulas

All amounts are integers in the asset's smallest unit. Rounds are numbered from 1.
Let `k` = number of rounds still to come after the current one, counting only members who will still receive.
With no departures, k = n − r for round r.

**R1. Early-payout fee.** `fee = fee_rate × c × k`. Paid by the winner when opening the round.
`lp_cut = floor(fee × lp_share)`; `pool_cut = fee − lp_cut`. The last winner pays no fee.

**R2. Amount owed.** After receiving, the winner owes `owed = c × k`. It falls by c each round they pay.

**R3. Deposit.** Before receiving, a member holds `base_deposit`. To open a round, the winner's deposit must be
at least `required = ceil(owed × deposit_share)`, where `owed` is what they will owe after receiving (R2); they top
up if the base deposit is short. After receiving, the requirement stays `ceil(owed × deposit_share)` as `owed`
falls, and the excess is released when each round closes. A member who completes the cycle gets the whole
deposit back.

**R4. Bond limit.** For every member who has received (including the winner of the round being opened),
`uncovered = max(0, owed − deposit)`. The round may open only if `sum(uncovered) <= bond`.

**R5. Missed window (member who has not yet received, or who has).** After the deadline the winner claims a
default. One contribution moves to the winner. Use the member's deposit first and cover any remainder from
the organiser's bond. Record the default. For a member who has already received, this payment fulfills the
outstanding contribution for the round and carries forward if the round is retried. A member who has yet to
receive still owes their contribution on retry and must restore their deposit before they can receive. Any
recorded default disqualifies the member from surplus.

**R6. Surplus split.** When the circle closes, the surplus pool (all `pool_cut` plus forfeited deposits) is
split equally among members with no recorded default. Division dust goes to the liquidity provider.

**R7. Leaving before receiving.** Whole deposit goes to the surplus pool. The member's round is removed.
At the end, each member who received before the leaver left repays the one contribution they got from the leaver.

**R8. Leaving after receiving.** Allowed only by paying every remaining contribution in advance.
Otherwise it is a default every round (R5) until deposit and bond have paid it all.

Worked numbers for these rules are in `spec/test-vectors.json`. Your implementation must reproduce them exactly.

## 5. On-chain model (CKB L1)

One **circle cell** per circle; its type script validates every state change. Separate cells, releasable only
by that script: one **deposit cell** per member, one **bond cell**, one **surplus pool cell**.

Circle cell data:

| Field | Type | Meaning |
| --- | --- | --- |
| `circle_id` | Type ID | Fixed at creation |
| `organiser` | Lock hash | Organiser's address |
| `asset` | Script hash | RUSD type script hash, or empty for CKB |
| `contribution` | u128 | c |
| `period`, `window` | u64 | Seconds |
| `fee_rate`, `deposit_share`, `lp_share` | u16 | Basis points |
| `commission` | u128 | Per round |
| `members` | List | Lock hash, Fiber node public key, vouched flag, received flag |
| `fallback_order` | List | Order used when nobody asks |
| `round` | u8 | Current round |
| `winner` | u8 | Member index of the current winner |
| `deadline` | u64 | When the current window closes |
| `payment_hashes` | List | One per contributor for the current round |
| `defaults` | List | Member index and round |
| `status` | u8 | Forming, active, closed |

Transactions and what the script must check:

| Transaction | Signed by | Checks |
| --- | --- | --- |
| Create circle | Organiser | Fields well formed; bond cell of required size exists; status forming |
| Join | New member | Added once; base deposit cell created |
| Start | Organiser | Circle is full; status becomes active |
| Open round | Winner + organiser | Winner has not received; fee paid and split (R1); deposit meets R3; bond limit holds (R4); one payment hash per contributor; deadline = now + window. If the organiser does not co-sign in time, the next member in `fallback_order` may open alone |
| Close round | Winner | Winner marked received; round + 1; hashes cleared; excess deposit released (R3) |
| Claim default | Winner | Deadline passed; challenge period starts |
| Answer claim | Accused member | Preimage hashes to their payment hash; claim void |
| Settle default | Winner | Challenge period over; cover one contribution from deposit then bond per R5; default recorded |
| Leave | Leaving member | Before receiving only (R7) |
| Close circle | Any member | Final round closed; deposits returned; surplus split (R6); bond released |

Scope: Create, Join, Start, Open round, Close round, Claim/Settle default (winner-signed) and Close circle are
core. Fee split, bond cell and bond limit on L1 are stretch. Answer claim and Leave are after the hackathon.

## 6. The draw

Hackathon version (commit-reveal, run by the coordinator):

1. Before requests open, publish `commit = hash(seed)` to the circle (and on L1 if cheap).
2. Collect signed requests; publish the list, sorted by member index.
3. Reveal `seed`. `winner = requests[ hash(seed || circle_id || round || request_list) mod len(requests) ]`.
4. Any member can recompute. The app shows a "verify this draw" view.

Known weakness: the coordinator knows the seed and could add or drop a request. Signed, visible requests make
that detectable, not impossible. Later version: replace the seed with the hash of a CKB block at a height
fixed in advance, verified by the script.

## 7. Fiber usage

- Hub: one `fnn` node on a public server. Each member's wallet opens one channel to it and reuses it.
- Winner's node issues one hold invoice per contributor (payment hash only; the preimage is generated and
  stored in the winner's wallet before the invoice is created).
- Invoice expiry = the round's window. The docs give a final timelock range of 16 hours to 14 days.
- Contributor pays the invoice like any other. Winner settles with the preimage, or cancels.
- The hub needs enough balance on its side of the winner's channel to deliver a full pot. For 10 members at
  100 RUSD that is about 4,500 RUSD locked across the cycle and returned at the end. On testnet, fund it from the faucet.

## 8. Use cases (acceptance list)

Demo: Y = core, S = stretch, L = later.

| ID | Case | Demo |
| --- | --- | --- |
| S1 | Organiser signs up: passkey wallet, channel to hub | Y |
| S2 | Organiser locks the bond in a script-controlled cell | S |
| S3 | Organiser creates a circle with all parameters in section 2 | Y |
| S4 | Organiser shares an invite link or QR | Y |
| S5 | Member signs up, gets a channel, funds it | Y |
| S6 | Member sees rules, bond and organiser history; accepts the agreement; locks base deposit | Y |
| S7 | Organiser approves or rejects members and marks who is vouched for | Y |
| S8 | Organiser starts the circle (cancel flow: L) | Y |
| R1 | Round opens; everyone is notified | Y |
| R2 | Members ask for the round, seeing fee and required deposit first | Y |
| R3 | Winner chosen by draw; anyone can recheck | Y (seed commit: S) |
| R4 | Winner opens the round on L1 | Y |
| R5 | Members pay by hold invoice | Y |
| R6 | Winner settles, pays commission; round closes | Y (commission: S) |
| R7 | Nobody asks, or last round | Y |
| E1 | Slow payer gets reminders; organiser sees who is outstanding | Y |
| E2 | Member misses the window: refunds, penalty of one contribution, re-run | Y |
| E3 | Member who received stops paying: deposit first, then bond | Y, simplified |
| E4 | Wrongly accused member posts the preimage | L |
| E5 | Winner offline during the window: invoices expire, re-run | L |
| E6 | Leave before receiving (R7) or hand the slot to a replacement | L |
| E7 | Leave after receiving by prepaying | L |
| E8 | Organiser inactive: fallback order opens the round | L |
| E9 | Organiser colludes with an early winner: covered by deposit and bond | explain only |
| E10 | Bond fully reserved: script refuses; member tops up or waits | S |
| E11 | Hub down or device lost | L |
| C1 | Circle completes: deposits back, surplus split, bond released | Y |
| C2 | History shows on-time rounds and defaults | Y |
| C3 | Statement export | L |
| C4 | Next cycle with the same group | L |

## 9. Fallbacks for unverified behaviour

| If this fails in phase 01 | Do this instead | What is lost |
| --- | --- | --- |
| Cancelling a held payment | Let the invoice expire | Refunds arrive when the window ends |
| Browser node holding payments across a reload | Ordinary invoices that settle on arrival | Automatic refund on a failed round |
| Script verifying the invoice hash | Winner-signed default claims with organiser co-signature | On-chain defence for a wrongly accused member |
| Type script not finished by 12 Dec | Plain data cell; rules enforced in the app; declare it | On-chain enforcement |

## 10. Deliverables required by the hackathon

Project summary; target audience, market research, product-market fit and user acquisition; team name and
members; hosted product interface; video demonstration (including Fiber steps the UI hides); technical
breakdown of how Fiber is used; roadmap and go-to-market; a statement of what works and what is mocked.
Code must be available privately to the judges. Only new projects are eligible.
