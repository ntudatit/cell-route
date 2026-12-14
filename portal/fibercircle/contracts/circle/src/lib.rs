#![no_std]

extern crate alloc;

pub mod codec;
#[rustfmt::skip]
#[allow(dead_code, clippy::all)]
mod generated;
pub mod rules;
pub mod state;

#[cfg(target_arch = "riscv64")]
pub mod chain;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(i8)]
pub enum Error {
    Syscall = 1,
    Group = 2,
    Encoding = 3,
    TypeId = 4,
    Action = 5,
    Signer = 6,
    Duplicate = 7,
    Deadline = 8,
    Deposit = 9,
    Bond = 10,
    Arithmetic = 11,
    Vault = 12,
    Payout = 13,
    Winner = 14,
    Payments = 15,
    Parameters = 16,
    Draw = 17,
}

pub type Result<T> = core::result::Result<T, Error>;
