use crate::{
    Error, Result, codec,
    rules::add,
    state::{self, Auth, Hash, NONE, Op, Payout, ROLE_STATE, State, Vault, ZERO, check},
};
use alloc::vec::Vec;
use ckb_std::{
    ckb_constants::Source,
    ckb_types::{packed::Script, prelude::*},
    error::SysError,
    high_level::{
        load_cell, load_cell_capacity, load_cell_data, load_cell_lock_hash,
        load_cell_occupied_capacity, load_cell_type_hash, load_header, load_input_since,
        load_script, load_script_hash, load_witness_args,
    },
};

const TYPE_MODE: u8 = 0;
const LOCK_MODE: u8 = 1;

fn syscall<T>(result: core::result::Result<T, SysError>) -> Result<T> {
    result.map_err(|_| Error::Syscall)
}

fn same_program(a: &Script, b: &Script) -> bool {
    a.code_hash() == b.code_hash() && a.hash_type() == b.hash_type()
}

fn matches_state_type(candidate: &Script, script: &Script) -> bool {
    let a = candidate.args().raw_data();
    a.len() == 33 && a[0] == TYPE_MODE && same_program(candidate, script)
}

fn present(index: usize, source: Source) -> Result<bool> {
    match load_cell(index, source) {
        Ok(_) => Ok(true),
        Err(SysError::IndexOutOfBound) => Ok(false),
        Err(_) => Err(Error::Syscall),
    }
}

fn lock_mode(script: &Script, state_type: Hash) -> Result<()> {
    // A matching live state input forces the type group to run in the same transaction.
    for index in 0.. {
        let output = match load_cell(index, Source::Input) {
            Ok(output) => output,
            Err(SysError::IndexOutOfBound) => break,
            Err(_) => return Err(Error::Syscall),
        };
        if let Some(candidate) = output.type_().to_opt()
            && matches_state_type(&candidate, script)
            && syscall(load_cell_type_hash(index, Source::Input))? == Some(state_type)
        {
            return Ok(());
        }
    }
    Err(Error::Vault)
}

struct ExternalCell {
    index: usize,
    lock: Hash,
    capacity: u64,
    asset: Option<Hash>,
}

fn vault_amount(index: usize, source: Source, state: &State) -> Result<u128> {
    let capacity = syscall(load_cell_capacity(index, source))?;
    let minimum = syscall(load_cell_occupied_capacity(index, source))?;
    let asset = syscall(load_cell_type_hash(index, source))?;
    let data = syscall(load_cell_data(index, source))?;
    let reserve = state.params.reserve;
    check(reserve >= minimum && capacity >= reserve, Error::Vault)?;
    if state.params.asset == ZERO {
        check(asset.is_none() && data.is_empty(), Error::Vault)?;
        Ok(u128::from(capacity - reserve))
    } else {
        check(
            asset == Some(state.params.asset) && capacity == reserve,
            Error::Vault,
        )?;
        Ok(u128::from_le_bytes(
            data.as_slice().try_into().map_err(|_| Error::Vault)?,
        ))
    }
}

fn scan(
    script: &Script,
    hash: &Hash,
    state: &State,
    source: Source,
    state_present: bool,
) -> Result<Vec<ExternalCell>> {
    let mut external = Vec::new();
    let mut seen_state = false;
    let mut expected = if state_present {
        state.vaults()
    } else {
        Vec::new()
    };
    for index in 0.. {
        let cell = match load_cell(index, source) {
            Ok(cell) => cell,
            Err(SysError::IndexOutOfBound) => break,
            Err(_) => return Err(Error::Syscall),
        };
        let lock = cell.lock();
        let args = lock.args().raw_data();
        let cell_type = syscall(load_cell_type_hash(index, source))?;
        if cell
            .type_()
            .to_opt()
            .is_some_and(|candidate| matches_state_type(&candidate, script))
        {
            // Two circles using the same deployment may not count one payout twice.
            check(cell_type == Some(*hash), Error::Group)?;
        }
        if same_program(&lock, script)
            && args.first() == Some(&LOCK_MODE)
            && args.get(1..33) == Some(hash)
        {
            check(args.len() == 35, Error::Vault)?;
            let role = args[33];
            let member = args[34];
            if role == ROLE_STATE {
                check(
                    member == NONE && cell_type == Some(*hash) && !seen_state,
                    Error::Vault,
                )?;
                check(
                    syscall(load_cell_capacity(index, source))?
                        >= syscall(load_cell_occupied_capacity(index, source))?,
                    Error::Vault,
                )?;
                seen_state = true;
            } else {
                let mut slot = Vault {
                    role,
                    member,
                    amount: 0,
                };
                let position = expected
                    .iter()
                    .position(|v| v.role == slot.role && v.member == slot.member)
                    .ok_or(Error::Vault)?;
                slot.amount = vault_amount(index, source, state)?;
                check(slot == expected.swap_remove(position), Error::Vault)?;
            }
        } else {
            check(cell_type != Some(*hash), Error::Vault)?;
            external.push(ExternalCell {
                index,
                lock: syscall(load_cell_lock_hash(index, source))?,
                capacity: syscall(load_cell_capacity(index, source))?,
                asset: cell_type,
            });
        }
    }
    check(
        seen_state == state_present && expected.is_empty(),
        Error::Vault,
    )?;
    Ok(external)
}

fn balance(cells: &[ExternalCell], lock: Hash, asset: Hash, source: Source) -> Result<u128> {
    let mut total = 0;
    for cell in cells.iter().filter(|cell| cell.lock == lock) {
        if asset == ZERO {
            total = add(total, cell.capacity.into())?;
        } else if cell.asset == Some(asset) {
            let data = syscall(load_cell_data(cell.index, source))?;
            let amount = data.get(..16).ok_or(Error::Payout)?;
            total = add(
                total,
                u128::from_le_bytes(amount.try_into().map_err(|_| Error::Payout)?),
            )?;
        }
    }
    Ok(total)
}

fn validate_payouts(
    payouts: Vec<Payout>,
    asset: Hash,
    inputs: &[ExternalCell],
    outputs: &[ExternalCell],
) -> Result<()> {
    let mut totals: Vec<(Hash, Hash, u128)> = Vec::new();
    for entry in payouts {
        let currency = if entry.reserve { ZERO } else { asset };
        if let Some((_, _, total)) = totals
            .iter_mut()
            .find(|(lock, token, _)| *lock == entry.lock && *token == currency)
        {
            *total = add(*total, entry.amount)?;
        } else {
            totals.push((entry.lock, currency, entry.amount));
        }
    }
    for (lock, currency, expected) in totals {
        let before = balance(inputs, lock, currency, Source::Input)?;
        let after = balance(outputs, lock, currency, Source::Output)?;
        check(after == add(before, expected)?, Error::Payout)?;
    }
    Ok(())
}

pub fn verify() -> Result<()> {
    let script = syscall(load_script())?;
    let args = script.args().raw_data();
    if args.first() == Some(&LOCK_MODE) && args.len() == 35 {
        return lock_mode(&script, args[1..33].try_into().map_err(|_| Error::Group)?);
    }
    check(
        args.first() == Some(&TYPE_MODE) && args.len() == 33,
        Error::Group,
    )?;
    let hash = syscall(load_script_hash())?;
    check(
        present(0, Source::GroupOutput)?
            && !present(1, Source::GroupOutput)?
            && !present(1, Source::GroupInput)?,
        Error::Group,
    )?;
    ckb_std::type_id::check_type_id(1, 32).map_err(|_| Error::TypeId)?;
    let output_data = syscall(load_cell_data(0, Source::GroupOutput))?;
    let new = codec::decode(&output_data)?;
    check(new.params.id.as_slice() == &args[1..], Error::TypeId)?;
    let updating = present(0, Source::GroupInput)?;
    let old = if updating {
        check(
            syscall(load_cell_capacity(0, Source::GroupInput))?
                == syscall(load_cell_capacity(0, Source::GroupOutput))?,
            Error::Vault,
        )?;
        Some(codec::decode(&syscall(load_cell_data(
            0,
            Source::GroupInput,
        ))?)?)
    } else {
        None
    };
    let inputs = scan(
        &script,
        &hash,
        old.as_ref().unwrap_or(&new),
        Source::Input,
        updating,
    )?;
    let outputs = scan(&script, &hash, &new, Source::Output, true)?;
    let signers: Vec<Hash> = inputs.iter().map(|cell| cell.lock).collect();
    if let Some(old) = old {
        let witness = syscall(load_witness_args(0, Source::GroupInput))?;
        let action = witness.input_type().to_opt().ok_or(Error::Encoding)?;
        let action_bytes = action.raw_data();
        let (op, index, draw_proof) = codec::decode_action(&action_bytes)?;
        let header_seconds = if op == Op::Open {
            let header = load_header(0, Source::HeaderDep).map_err(|_| Error::Deadline)?;
            // Header time is in milliseconds. Round down to whole seconds for the deadline.
            Some(
                u64::from_le_bytes(
                    header
                        .raw()
                        .timestamp()
                        .as_slice()
                        .try_into()
                        .map_err(|_| Error::Deadline)?,
                ) / 1000,
            )
        } else {
            None
        };
        let auth = Auth {
            signers: &signers,
            since: syscall(load_input_since(0, Source::GroupInput))?,
            header_seconds,
            draw_proof,
        };
        let payouts = state::transition(&old, &new, op, index, &auth)?;
        validate_payouts(payouts, old.params.asset, &inputs, &outputs)
    } else {
        state::create(
            &new,
            &Auth {
                signers: &signers,
                since: 0,
                header_seconds: None,
                draw_proof: &[],
            },
        )
    }
}
