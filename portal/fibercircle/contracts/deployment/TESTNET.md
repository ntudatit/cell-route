# Circle contract deployment approval

Deployed on CKB Pudge Testnet on 14 December 2026 after manual approval.
CCC verified the committed transaction, live code, binary and Type ID. See the
[deployment record](../../deployments/testnet.json). The upgrade lock uses the operator's
Testnet secp256k1 wallet. The fee was 2,006,500 shannons.

| CellRoute local artifact verified on 14 December 2026 | Value |
| --- | --- |
| Binary | `contracts/target/riscv64imac-unknown-none-elf/release/circle` |
| Binary size | 99,776 bytes |
| SHA-256 | `f37828d249c7150e6f904cefe732298dbdde5979fd12bf717a9dc47c13a2e59f` |
| Minimum code-cell capacity | 99,902 Testnet CKB for the binary, Type ID and standard secp256k1 lock, plus separate funds for transaction fees and change |
| Code reference | `hash_type: type`, using the deployed code cell's Type ID script hash |
| Deployment transaction and code cell outpoint | `0xe1da253a4c13a712c3cc9b554724d9d922bdb90d1231b3245e2dba6ab8bb15d7:0` |

## Review the artifact and prepare an unsigned transaction

Build and test locally with the [contract instructions](../README.md). The CellRoute CI workflow
does not deploy the contract. The operator must approve the unsigned transaction and sign it with
their own Pudge keystore.

Run from `portal/fibercircle/contracts/`. The first command reports the checksum and capacity for the local build.
Repeat the review if building a different artifact. Keep the draft transaction and migration files
under `target/`. If using the CI artifact, place its verified executable in
`target/riscv64imac-unknown-none-elf/release/circle` or use that file in the deployment TOML.

~~~sh
node deployment/prepare-testnet.mjs
mkdir -p target/testnet-deploy/migrations
node deployment/prepare-testnet.mjs --lock-args "$UPGRADE_LOCK_ARGS" > target/testnet-deploy/deployment.toml
ckb-cli --url https://testnet.ckbapp.dev/ deploy gen-txs \
  --deployment-config target/testnet-deploy/deployment.toml \
  --migration-dir target/testnet-deploy/migrations \
  --from-address "$TESTNET_DEPLOYER_ADDRESS" \
  --info-file target/testnet-deploy/deploy-tx.json
~~~

The config generator accepts the public 20-byte lock arguments from the chosen Testnet secp256k1
upgrade address. Set `TESTNET_DEPLOYER_ADDRESS` to the funded public `ckt1…` address. The operator
should review the funding inputs, code output, occupied capacity, change, fee and upgrade lock
before requesting approval. [CKB CLI v2.0.0](https://github.com/nervosnetwork/ckb-cli/releases/tag/v2.0.0) · [CKB CLI deployment commands](https://github.com/nervosnetwork/ckb-cli/wiki/Deploy-contracts) · [CKB Type ID](https://docs.nervos.org/docs/script/type-id)

## After manual approval

The operator signs with the local Testnet account and submits on Pudge.

~~~sh
ckb-cli --url https://testnet.ckbapp.dev/ deploy sign-txs \
  --from-account "$TESTNET_DEPLOYER_ADDRESS" \
  --info-file target/testnet-deploy/deploy-tx.json --add-signatures
ckb-cli --url https://testnet.ckbapp.dev/ deploy apply-txs \
  --migration-dir target/testnet-deploy/migrations \
  --info-file target/testnet-deploy/deploy-tx.json
~~~

Once committed, record the transaction hash, output index and Type ID script hash. Consumers use
that script hash and outpoint as the code reference and cell dep.

From `portal/fibercircle`, install the npm lockfile and record the public result:

~~~sh
npm ci
npm run --silent deploy:contracts:testnet -- --record "$DEPLOYMENT_TX_HASH" "$CODE_OUTPUT_INDEX"
~~~

The command reads the committed Pudge transaction and live code cell, checks its initial Type ID and
compares the bytes against the reviewed binary. It then writes `deployments/testnet.json`. Pass the
reviewed binary path as a third positional value after `--record` if it differs from the local release
path. The JSON's `codeHash` is the Type ID script hash used for `CKB_CIRCLE_CODE_HASH`. The `typeId`
field contains the Type ID args of the code cell. Each individual circle has its own separate Type ID.

Then run the CCC smoke on Pudge with the [circle ABI](../circle/README.md). Create the circle, record
the first two joins, complete the minimum five-member roster, start, commit the draw, open a round
and close it. For nonzero commission, have the organiser confirm the Fiber receipt before both
parties sign Close round.
Record committed transaction hashes in the deployment report. Never include wallet keys or preimages.
