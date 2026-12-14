# Circle type script

The Circle state uses the versioned [Molecule schema](schema/circle.mol). Integers use little-endian
encoding. A zero asset hash selects CKB in shannons. A nonzero asset hash selects a 16-byte
little-endian UDT amount owned by the vault lock.

| Action | State inputs → outputs | Required input authorisations | Checks |
| --- | --- | --- | --- |
| Create | 0 → 1 | Organiser | Unique Type ID, immutable parameters, empty forming roster, initial bond at least half the full pot |
| Join | 1 → 1 | New member, and organiser for a vouch | Append one unique lock and Fiber key, fund base deposit |
| Start | 1 → 1 | Organiser | Full roster, activate circle |
| Commit draw | 1 → 1 | Organiser | Record one SHA-256 seed commitment in an active, idle round |
| Open | 1 → 1 | Winner and organiser, or eligible fallback winner after the relative period | Winner eligibility, anchored reveal if enabled, hashes for outstanding payers, reference header plus window, deposit top-up, fee split and bond coverage |
| Close round | 1 → 1 | Winner, plus organiser for a nonzero commission | Increment round, clear the active draw anchor, mark winner received, reduce prior debts, release excess deposits |
| Claim default | 1 → 1 | Winner | Elapsed window, eligible contributor, no existing claim or duplicate |
| Settle default | 1 → 1 | Winner | Elapsed challenge period, pay winner from deposit then bond, credit a past winner and preserve coverage |
| Retry | 1 → 1 | Winner | Elapsed window, no pending claim, retain winner, charged fee and contribution credits |
| Top up bond | 1 → 1 | Organiser | Increase bond with other fields held constant |
| Fund full collateral | 1 → 1 | Eligible member | Exchange the member's vouch discount for full collateral for their remaining contributions. The member must be the retained winner during a retry. |
| Close circle | 1 → 1 | Any member | All rounds complete, deposits and bond returned, surplus and LP dust split, closed state retained |

Updates consume and recreate all live vaults for the circle. Each vault uses the same deployed
program in lock mode and names the state type hash and its role. Lock mode requires the matching
state input. Type mode checks vault contents and exact payouts. It records signed winner
attestations for off-chain payments. The script cannot observe a Fiber transfer.

## Transaction encoding

- State type args are `0x00 || id[32]`. The ID is the CKB Type ID hash of the first input and the
  state output's physical index. State updates keep one state cell with the same args and capacity.
- Vault and state lock args use `0x01 || state_type_hash[32] || role[1] || member_index[1]`.
  Roles 0, 1, 2 and 3 identify the state, a member deposit, the bond and the pool. Use
  `0xff` for roles without a member index. Set these locks and the state type to the same deployed
  program reference. A UDT vault uses the selected UDT type script.
- Put the two-byte Molecule action in `WitnessArgs.input_type` on the state input. Opcodes 1–11
  follow Join, Start, Open, Close round, Claim, Settle, Retry, Top up bond, Close circle, Fund full
  collateral and Commit draw. Join, Open, Claim, Settle and Fund full collateral use a member
  index. Other actions use `0xff`.
- State timestamps and relative `since` values use seconds. The open transaction's first header
  dependency supplies the display timestamp. First claim or retry requires relative time on the open
  cell. Settlement requires relative time on the claim cell. An intervening state replacement can
  delay the relative timer. A completed claim proves that the payment window elapsed.
- The vault capacity reserve covers occupied bytes. For native CKB vaults, capacity above that
  reserve represents the amount. UDT vault capacity equals the reserve and the token amount is in
  the cell data. Round close returns excess deposits and circle close returns the vault reserves.
  The retained closed state cell keeps its own capacity.
- Payouts use exact net changes for the recipient locks. Small native CKB payouts may need an
  existing recipient cell as an authorised input to meet occupied-capacity rules. The UDT path
  supports small token payouts with separately funded CKB capacity. Use another input lock for
  transaction fees when a signer also receives an exact payout.

## Draw anchor and commission

Create an `AnchoredCircle` with a zeroed `DrawAnchor`, or wrap a legacy `Circle` when committing its
first draw. The wrapper adds 108 bytes. Reserve the state-cell capacity at creation for the wrapper,
full roster, active payments and defaults. Commit draw uses witness `0x0bff` and puts the 32-byte
commitment in the output. Leave the output seed and transcript zero until Open.

The first anchored Open uses `0x03 || winner[1] || seed[32] || ticket_count[1] || tickets`. Each
ticket is the member index followed by the SHA-256 hash of their UTF-8 signature string. Tickets are
unique, eligible and sorted by member index. The script checks SHA-256 of the seed against the
commitment and hashes the seed, 32-byte circle Type ID, one-byte round, ticket count and tickets.
Interpret the hash as a big-endian integer and take it modulo the ticket count to select a ticket.
An empty list uses the fallback order. The organiser attests to the signed request list with their
input lock. After the relative period, a fallback winner can submit an empty list with their own
input lock. A retry keeps the previous winner and reveal and uses the two-byte Open action.

A nonzero commission requires both the winner's and the organiser's input locks for Close round
(`0x04ff`). The organiser checks settlement on their Fiber node before signing. The CKB script
checks the input authorisations, and the coordinator records the separately signed receipt.
Tests use fixture locks. Deployed wallets must use locks that authenticate their holders.
