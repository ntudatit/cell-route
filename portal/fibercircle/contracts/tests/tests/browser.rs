use ckb_testtool::{
    builtin::ALWAYS_SUCCESS,
    ckb_types::{
        bytes::Bytes,
        core::HeaderBuilder,
        packed::{CellOutput, Script, Transaction},
        prelude::*,
    },
    context::Context,
};
use serde_json::Value;

#[test]
#[ignore = "generate contracts/target/browser.json with CIRCLE_VM_FIXTURE=1 in Vitest first"]
fn web_full_cycle() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../target");
    let fixture: Value =
        serde_json::from_slice(&std::fs::read(path.join("browser.json")).unwrap()).unwrap();
    let binary = std::fs::read(path.join("riscv64imac-unknown-none-elf/release/circle")).unwrap();
    let mut ctx = Context::new_with_deterministic_rng();
    let header = HeaderBuilder::default()
        .timestamp(fixture["timestamp"].as_u64().unwrap())
        .build();
    let txs = fixture["txs"].as_array().unwrap();
    assert_eq!(txs.len(), 23);
    for (step, encoded) in txs.iter().enumerate() {
        let hex = encoded.as_str().unwrap();
        let bytes: Vec<_> = (2..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect();
        let tx = Transaction::from_slice(&bytes).unwrap().into_view();
        if step == 0 {
            for (i, data) in [Bytes::from(binary.clone()), ALWAYS_SUCCESS.clone()]
                .into_iter()
                .enumerate()
            {
                let mut hash = [0u8; 32];
                hash[31] = 100 + i as u8;
                let ty = Script::new_builder()
                    .code_hash(hash.pack())
                    .hash_type(1u8)
                    .build();
                let output = CellOutput::new_builder().type_(Some(ty).pack()).build();
                ctx.create_cell_with_out_point(
                    tx.cell_deps().get(i).unwrap().out_point(),
                    output,
                    data,
                );
            }
        }
        for h in tx.header_deps() {
            ctx.headers.insert(h, header.clone());
        }
        // The first input belongs to the wallet. Circle state and vaults resolve from earlier outputs.
        let wallet = tx.outputs().into_iter().last().unwrap().lock();
        let fund = CellOutput::new_builder()
            .lock(wallet)
            .capacity(500_000_000_000u64)
            .build();
        ctx.create_cell_with_out_point(
            tx.inputs().get(0).unwrap().previous_output(),
            fund,
            Bytes::new(),
        );
        if step >= 10 {
            // The penultimate output is the fee sponsor's change.
            let change = tx.outputs().get(tx.outputs().len() - 2).unwrap();
            let funding = change.as_builder().capacity(500_000_000_000u64).build();
            ctx.create_cell_with_out_point(
                tx.inputs().get(1).unwrap().previous_output(),
                funding,
                Bytes::new(),
            );
        }
        ctx.verify_tx(&tx, 30_000_000)
            .unwrap_or_else(|e| panic!("step {step}: {e:?}"));
        for (i, (output, data)) in tx.outputs_with_data_iter().enumerate() {
            ctx.create_cell_with_out_point(tx.output_pts()[i].clone(), output, data);
        }
    }
}
