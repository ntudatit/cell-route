# Circle script errors

| Exit code | Cause |
| --- | --- |
| 1 | Required cell syscall failed |
| 2 | Invalid script mode or state group, including a second circle from the same deployment |
| 3 | Invalid Molecule encoding, action shape, version or size |
| 4 | Type ID derivation or stored circle ID mismatch |
| 5 | Invalid transition or an unrelated change to state |
| 6 | Missing required account input lock |
| 7 | Duplicate membership or default |
| 8 | Missing reference header or unsatisfied relative timestamp condition |
| 9 | Deposit amount differs from the required top-up or initial deposit |
| 10 | Bond is insufficient or a proposed top-up does not increase it |
| 11 | Checked arithmetic could not represent an amount |
| 12 | Missing, unexpected, mismatched or underfunded vault |
| 13 | Incorrect net payout for a recipient and asset |
| 14 | Winner is unavailable or has already received |
| 15 | Incorrect contributor payment hashes or default claimant target |
| 16 | Invalid circle parameters, member data or fallback order |
| 17 | Missing, reused or malformed draw commitment, seed or proof |
