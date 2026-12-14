use crate::{Error, Result};

const BPS: u128 = 10_000;

pub fn add(a: u128, b: u128) -> Result<u128> {
    a.checked_add(b).ok_or(Error::Arithmetic)
}

pub fn owed(contribution: u128, remaining: u8) -> Result<u128> {
    contribution
        .checked_mul(remaining.into())
        .ok_or(Error::Arithmetic)
}

fn scaled(amount: u128, rate: u16, ceil: bool) -> Result<u128> {
    let rate = u128::from(rate);
    if rate > BPS {
        return Err(Error::Parameters);
    }
    // Split into quotient and remainder so scaling an otherwise valid u128 never overflows.
    // Fee and LP divisions round down. Deposit division rounds up.
    let remainder = amount % BPS * rate;
    let fraction = if ceil {
        remainder.div_ceil(BPS)
    } else {
        remainder / BPS
    };
    add(amount / BPS * rate, fraction)
}

pub fn fee(c: u128, remaining: u8, fee_rate: u16, lp_rate: u16) -> Result<(u128, u128, u128)> {
    let amount = scaled(owed(c, remaining)?, fee_rate, false)?;
    let lp = scaled(amount, lp_rate, false)?;
    Ok((amount, lp, amount - lp))
}

pub fn deposit_required(debt: u128, share: u16) -> Result<u128> {
    scaled(debt, share, true)
}

pub fn checked_bond(debts: impl IntoIterator<Item = (u128, u128)>) -> Result<u128> {
    debts.into_iter().try_fold(0, |total, (debt, deposit)| {
        add(total, debt.saturating_sub(deposit))
    })
}

pub fn split(pool: u128, eligible: u8) -> (u128, u128) {
    // Floor each share and send the entire remainder to the LP.
    match u128::from(eligible) {
        0 => (0, pool),
        n => (pool / n, pool % n),
    }
}
