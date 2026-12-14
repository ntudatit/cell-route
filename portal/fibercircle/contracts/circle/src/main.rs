#![cfg_attr(target_arch = "riscv64", no_std)]
#![cfg_attr(target_arch = "riscv64", no_main)]

#[cfg(target_arch = "riscv64")]
ckb_std::entry!(program_entry);
// By default, the following heap configuration is used:
// * 16KB fixed heap
// * 1.2MB(rounded up to be 16-byte aligned) dynamic heap
// * Minimal memory block in dynamic heap is 64 bytes
// For more details, please refer to ckb-std's default_alloc macro
// and the buddy-alloc alloc implementation.
#[cfg(target_arch = "riscv64")]
ckb_std::default_alloc!(16384, 1258306, 64);

#[cfg(target_arch = "riscv64")]
pub fn program_entry() -> i8 {
    circle::chain::verify().map_or_else(|error| error as i8, |_| 0)
}

#[cfg(not(target_arch = "riscv64"))]
fn main() {}
