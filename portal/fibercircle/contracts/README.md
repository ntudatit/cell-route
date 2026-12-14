# FiberCircle CKB contracts

The workspace and binary entry scaffold came from the upstream CKB templates at revision
`f90b1e2c52de1e60dc6aca437de8f43d7aed9c14`. The build uses Rust 1.95.0,
`riscv64imac-unknown-none-elf`, `ckb-std` 1.1.0, `ckb-testtool` 1.1.1 and
`moleculec` 0.9.2. [Upstream template](https://github.com/nervosnetwork/ckb-script-templates/tree/f90b1e2c52de1e60dc6aca437de8f43d7aed9c14)

Run these commands from `contracts/`.

~~~sh
make build
make test
~~~

Windows without Make can run the same Cargo commands.

~~~powershell
cargo build --locked --release --target riscv64imac-unknown-none-elf -p circle --bin circle
cargo test --locked -p circle-tests
~~~

The tests execute the RISC-V binary in CKB-VM. They use mock account locks for transaction role
checks and a mock UDT type for the token path. Consensus signature verification, actual RUSD
cells, and elapsed block time need chain tests. Vectors come directly from
[`spec/test-vectors.json`](../spec/test-vectors.json).

Regenerate the checked-in schema bindings from this directory using Molecule 0.9.2.

~~~sh
moleculec --language rust --schema-file circle/schema/circle.mol > circle/src/generated.rs
~~~

See the [script ABI](circle/README.md), [error codes](ERRORS.md), and
[Testnet approval plan](deployment/TESTNET.md).
