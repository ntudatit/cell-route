use crate::{
    Error, Result,
    rules::{add, checked_bond, deposit_required, fee, owed, split},
};
use alloc::vec::Vec;
use sha2::{Digest, Sha256};

pub type Hash = [u8; 32];
pub const ZERO: Hash = [0; 32];
pub const NONE: u8 = u8::MAX;
pub const FORMING: u8 = 0;
pub const ACTIVE: u8 = 1;
pub const CLOSED: u8 = 2;
pub const IDLE: u8 = 0;
pub const OPEN: u8 = 1;
pub const RETRY: u8 = 2;
pub const ROLE_STATE: u8 = 0;
pub const ROLE_DEPOSIT: u8 = 1;
pub const ROLE_BOND: u8 = 2;
pub const ROLE_POOL: u8 = 3;
pub const RELATIVE_TIME: u64 = 0xC000_0000_0000_0000;
const SINCE_VALUE: u64 = 0x00FF_FFFF_FFFF_FFFF;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Params {
    pub id: Hash,
    pub organiser: Hash,
    pub liquidity_provider: Hash,
    pub asset: Hash,
    pub n: u8,
    pub contribution: u128,
    pub base_deposit: u128,
    pub commission: u128,
    pub period: u64,
    pub window: u64,
    pub challenge_window: u64,
    pub reserve: u64,
    pub fee_rate: u16,
    pub deposit_share: u16,
    pub lp_share: u16,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub round: u8,
    pub status: u8,
    pub phase: u8,
    pub winner: u8,
    pub deadline: u64,
    pub claim: u8,
    pub elapsed: bool,
}

impl Round {
    pub fn idle(round: u8, status: u8) -> Self {
        Self {
            round,
            status,
            phase: IDLE,
            winner: NONE,
            deadline: 0,
            claim: NONE,
            elapsed: false,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Member {
    pub lock: Hash,
    pub fiber_key: [u8; 33],
    pub vouched: bool,
    pub received: bool,
    pub deposit: u128,
    pub owed: u128,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub member: u8,
    pub hash: Hash,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DefaultRecord {
    pub round: u8,
    pub member: u8,
    pub credited: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct DrawAnchor {
    pub commitment: Hash,
    pub seed: Hash,
    pub transcript: Hash,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct State {
    pub params: Params,
    pub round: Round,
    pub bond: u128,
    pub pool: u128,
    pub members: Vec<Member>,
    pub payments: Vec<Payment>,
    pub defaults: Vec<DefaultRecord>,
    pub fallback: Vec<u8>,
    pub draw: Option<DrawAnchor>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u8)]
pub enum Op {
    Join = 1,
    Start = 2,
    Open = 3,
    CloseRound = 4,
    ClaimDefault = 5,
    SettleDefault = 6,
    Retry = 7,
    TopUpBond = 8,
    CloseCircle = 9,
    FullCollateral = 10,
    CommitDraw = 11,
}

impl TryFrom<u8> for Op {
    type Error = Error;
    fn try_from(value: u8) -> Result<Self> {
        match value {
            1 => Ok(Self::Join),
            2 => Ok(Self::Start),
            3 => Ok(Self::Open),
            4 => Ok(Self::CloseRound),
            5 => Ok(Self::ClaimDefault),
            6 => Ok(Self::SettleDefault),
            7 => Ok(Self::Retry),
            8 => Ok(Self::TopUpBond),
            9 => Ok(Self::CloseCircle),
            10 => Ok(Self::FullCollateral),
            11 => Ok(Self::CommitDraw),
            _ => Err(Error::Action),
        }
    }
}

pub struct Auth<'a> {
    pub signers: &'a [Hash],
    pub since: u64,
    pub header_seconds: Option<u64>,
    pub draw_proof: &'a [u8],
}

impl Auth<'_> {
    fn signer(&self, lock: &Hash) -> Result<()> {
        check(self.signers.contains(lock), Error::Signer)
    }

    fn elapsed(&self, seconds: u64) -> Result<()> {
        check(
            seconds == 0
                || (self.since & !SINCE_VALUE == RELATIVE_TIME
                    && self.since & SINCE_VALUE >= seconds),
            Error::Deadline,
        )
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Vault {
    pub role: u8,
    pub member: u8,
    pub amount: u128,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Payout {
    pub lock: Hash,
    pub amount: u128,
    pub reserve: bool,
}

impl State {
    pub fn vaults(&self) -> Vec<Vault> {
        if self.round.status == CLOSED {
            return Vec::new();
        }
        let mut vaults = Vec::with_capacity(self.members.len() + 2);
        vaults.push(Vault {
            role: ROLE_BOND,
            member: NONE,
            amount: self.bond,
        });
        vaults.push(Vault {
            role: ROLE_POOL,
            member: NONE,
            amount: self.pool,
        });
        for (index, member) in self.members.iter().enumerate() {
            vaults.push(Vault {
                role: ROLE_DEPOSIT,
                member: index as u8,
                amount: member.deposit,
            });
        }
        vaults
    }
}

pub fn check(condition: bool, err: Error) -> Result<()> {
    if condition { Ok(()) } else { Err(err) }
}

fn member(state: &State, index: u8) -> Result<&Member> {
    state.members.get(usize::from(index)).ok_or(Error::Winner)
}

fn credited(state: &State, index: u8) -> bool {
    state
        .defaults
        .iter()
        .any(|d| d.round == state.round.round && d.member == index && d.credited)
}

fn defaulted(state: &State, index: u8) -> bool {
    state.defaults.iter().any(|d| d.member == index)
}

fn share(params: &Params, member: &Member) -> u16 {
    if member.vouched {
        params.deposit_share
    } else {
        10_000
    }
}

fn remaining(state: &State) -> Result<u8> {
    state
        .params
        .n
        .checked_sub(state.round.round)
        .ok_or(Error::Winner)
}

fn coverage(state: &State) -> Result<()> {
    let prospective = if state.round.phase == OPEN || state.round.phase == RETRY {
        let m = member(state, state.round.winner)?;
        let due = owed(state.params.contribution, remaining(state)?)?;
        Some((due, deposit_required(due, share(&state.params, m))?))
    } else {
        None
    };
    let total = checked_bond(
        state
            .members
            .iter()
            .map(|m| (m.owed, m.deposit))
            .chain(prospective),
    )?;
    check(total <= state.bond, Error::Bond)
}

pub fn create(state: &State, auth: &Auth) -> Result<()> {
    let p = &state.params;
    auth.signer(&p.organiser)?;
    check(
        (5..=20).contains(&p.n)
            && p.organiser != ZERO
            && p.liquidity_provider != ZERO
            && p.contribution > 0
            && p.reserve > 0
            && p.window > 0
            && p.period > 0
            && p.window <= SINCE_VALUE
            && p.period <= SINCE_VALUE
            && p.challenge_window <= SINCE_VALUE,
        Error::Parameters,
    )?;
    fee(p.contribution, p.n - 1, p.fee_rate, p.lp_share)?;
    deposit_required(0, p.deposit_share)?;
    check(
        state.fallback.len() == usize::from(p.n)
            && (0..p.n).all(|index| state.fallback.contains(&index)),
        Error::Parameters,
    )?;
    // Round up so the initial bond covers at least half the pot.
    check(
        state.bond >= owed(p.contribution, p.n - 1)?.div_ceil(2),
        Error::Bond,
    )?;
    check(
        state.round == Round::idle(1, FORMING)
            && state.members.is_empty()
            && state.payments.is_empty()
            && state.defaults.is_empty()
            && state
                .draw
                .as_ref()
                .is_none_or(|draw| *draw == DrawAnchor::default())
            && state.pool == 0,
        Error::Action,
    )
}

fn active(state: &State, phase: u8) -> Result<()> {
    check(
        state.round.status == ACTIVE && state.round.phase == phase,
        Error::Action,
    )
}

fn winner_signed(state: &State, auth: &Auth) -> Result<()> {
    active(state, OPEN)?;
    auth.signer(&member(state, state.round.winner)?.lock)
}

fn reveal_draw(old: &State, index: u8, proof: &[u8], anchor: &DrawAnchor) -> Result<DrawAnchor> {
    let seed: Hash = proof
        .get(..32)
        .ok_or(Error::Draw)?
        .try_into()
        .map_err(|_| Error::Draw)?;
    let count = *proof.get(32).ok_or(Error::Draw)?;
    check(
        anchor.commitment != ZERO && Hash::from(Sha256::digest(seed)) == anchor.commitment,
        Error::Draw,
    )?;
    check(
        count <= old.params.n && proof.len() == 33 + usize::from(count) * 33,
        Error::Draw,
    )?;
    let mut previous = None;
    for ticket in proof[33..].chunks_exact(33) {
        let member_index = ticket[0];
        check(
            previous.is_none_or(|earlier| earlier < member_index)
                && member(old, member_index).is_ok_and(|m| !m.received),
            Error::Draw,
        )?;
        previous = Some(member_index);
    }
    let mut hasher = Sha256::new();
    hasher.update(seed);
    hasher.update(old.params.id);
    hasher.update([old.round.round]);
    hasher.update(&proof[32..]);
    let transcript: Hash = hasher.finalize().into();
    let winner = if count == 0 {
        old.fallback
            .iter()
            .copied()
            .find(|&i| member(old, i).is_ok_and(|m| !m.received))
    } else {
        let divisor = usize::from(count);
        let offset = transcript
            .iter()
            .fold(0, |r, &byte| (r * 256 + usize::from(byte)) % divisor);
        Some(proof[33 + offset * 33])
    };
    check(winner == Some(index), Error::Winner)?;
    Ok(DrawAnchor {
        commitment: anchor.commitment,
        seed,
        transcript,
    })
}

fn payout(out: &mut Vec<Payout>, lock: Hash, amount: u128, reserve: bool) {
    if amount > 0 {
        out.push(Payout {
            lock,
            amount,
            reserve,
        });
    }
}

pub fn transition(old: &State, new: &State, op: Op, index: u8, auth: &Auth) -> Result<Vec<Payout>> {
    let p = &old.params;
    let mut next = old.clone();
    let mut out = Vec::new();
    check(old.round.status != CLOSED, Error::Action)?;
    match op {
        Op::Join => {
            check(
                old.round.status == FORMING
                    && old.members.len() < usize::from(p.n)
                    && index as usize == old.members.len(),
                Error::Action,
            )?;
            let joining = member(new, index)?;
            check(
                joining.lock != ZERO && matches!(joining.fiber_key[0], 2 | 3),
                Error::Parameters,
            )?;
            check(
                old.members
                    .iter()
                    .all(|m| m.lock != joining.lock && m.fiber_key != joining.fiber_key),
                Error::Duplicate,
            )?;
            auth.signer(&joining.lock)?;
            if joining.vouched {
                auth.signer(&p.organiser)?;
            }
            check(joining.deposit == p.base_deposit, Error::Deposit)?;
            next.members.push(Member {
                received: false,
                owed: 0,
                ..joining.clone()
            });
        }
        Op::Start => {
            auth.signer(&p.organiser)?;
            check(
                old.round.status == FORMING && old.members.len() == usize::from(p.n),
                Error::Action,
            )?;
            next.round.status = ACTIVE;
        }
        Op::CommitDraw => {
            active(old, IDLE)?;
            auth.signer(&p.organiser)?;
            check(
                old.draw
                    .as_ref()
                    .is_none_or(|draw| *draw == DrawAnchor::default()),
                Error::Draw,
            )?;
            let draw = new.draw.as_ref().ok_or(Error::Draw)?;
            check(
                draw.commitment != ZERO && draw.seed == ZERO && draw.transcript == ZERO,
                Error::Draw,
            )?;
            next.draw = Some(draw.clone());
        }
        Op::Open => {
            check(
                old.round.status == ACTIVE && matches!(old.round.phase, IDLE | RETRY),
                Error::Action,
            )?;
            let candidate = member(old, index)?;
            check(
                !candidate.received && (old.round.phase != RETRY || old.round.winner == index),
                Error::Winner,
            )?;
            auth.signer(&candidate.lock)?;
            if let Some(anchor) = old.draw.as_ref().filter(|_| old.round.phase == IDLE) {
                if auth.draw_proof.get(32) != Some(&0) {
                    auth.signer(&p.organiser)?;
                }
                next.draw = Some(reveal_draw(old, index, auth.draw_proof, anchor)?);
            } else {
                check(auth.draw_proof.is_empty(), Error::Draw)?;
            }
            if !auth.signers.contains(&p.organiser) {
                let fallback = old
                    .fallback
                    .iter()
                    .copied()
                    .find(|&i| member(old, i).is_ok_and(|m| !m.received));
                check(fallback == Some(index), Error::Signer)?;
                auth.elapsed(p.period)?;
            }
            let mut supplied = new.payments.iter();
            for payer in (0..p.n).filter(|&i| i != index && !credited(old, i)) {
                let payment = supplied.next().ok_or(Error::Payments)?;
                check(
                    payment.member == payer && payment.hash != ZERO,
                    Error::Payments,
                )?;
            }
            check(
                supplied.next().is_none()
                    && new.payments.iter().enumerate().all(|(i, payment)| {
                        !new.payments[..i]
                            .iter()
                            .any(|earlier| earlier.hash == payment.hash)
                    }),
                Error::Payments,
            )?;
            let k = remaining(old)?;
            let required = deposit_required(owed(p.contribution, k)?, share(p, candidate))?;
            let required = if defaulted(old, index) {
                required.max(p.base_deposit)
            } else {
                required
            };
            let actual = member(new, index)?.deposit;
            check(actual == required.max(candidate.deposit), Error::Deposit)?;
            next.members[index as usize].deposit = actual;
            let (_, lp, pool) = fee(
                p.contribution,
                if old.round.phase == IDLE { k } else { 0 },
                p.fee_rate,
                p.lp_share,
            )?;
            next.pool = add(old.pool, pool)?;
            payout(&mut out, p.liquidity_provider, lp, false);
            next.round.phase = OPEN;
            next.round.winner = index;
            next.round.elapsed = false;
            next.round.deadline = auth
                .header_seconds
                .ok_or(Error::Deadline)?
                .checked_add(p.window)
                .ok_or(Error::Arithmetic)?;
            next.payments = new.payments.clone();
        }
        Op::CloseRound => {
            winner_signed(old, auth)?;
            if p.commission > 0 {
                auth.signer(&p.organiser)?;
            }
            check(old.round.claim == NONE, Error::Action)?;
            let k = remaining(old)?;
            for (i, m) in next.members.iter_mut().enumerate() {
                if i as u8 == old.round.winner {
                    m.received = true;
                    m.owed = owed(p.contribution, k)?;
                } else if m.received && !credited(old, i as u8) {
                    m.owed = m
                        .owed
                        .checked_sub(p.contribution)
                        .ok_or(Error::Arithmetic)?;
                }
                if m.received {
                    let locked = m.deposit.min(deposit_required(m.owed, share(p, m))?);
                    payout(&mut out, m.lock, m.deposit - locked, false);
                    m.deposit = locked;
                }
            }
            next.round = Round::idle(old.round.round + 1, ACTIVE);
            next.payments.clear();
            if old.draw.is_some() {
                next.draw = Some(DrawAnchor::default());
            }
        }
        Op::ClaimDefault => {
            winner_signed(old, auth)?;
            check(old.round.claim == NONE, Error::Action)?;
            check(
                old.payments.iter().any(|item| item.member == index),
                Error::Payments,
            )?;
            check(
                !old.defaults
                    .iter()
                    .any(|d| d.member == index && d.round == old.round.round),
                Error::Duplicate,
            )?;
            if !old.round.elapsed {
                auth.elapsed(p.window)?;
            }
            next.round.claim = index;
            next.round.elapsed = true;
        }
        Op::SettleDefault => {
            winner_signed(old, auth)?;
            check(index != NONE && old.round.claim == index, Error::Action)?;
            auth.elapsed(p.challenge_window)?;
            let defaulter = next.members.get_mut(index as usize).ok_or(Error::Winner)?;
            let used = p.contribution.min(defaulter.deposit);
            defaulter.deposit -= used;
            next.bond = old
                .bond
                .checked_sub(p.contribution - used)
                .ok_or(Error::Bond)?;
            if defaulter.received {
                defaulter.owed = defaulter
                    .owed
                    .checked_sub(p.contribution)
                    .ok_or(Error::Arithmetic)?;
            }
            next.defaults.push(DefaultRecord {
                round: old.round.round,
                member: index,
                credited: defaulter.received,
            });
            next.round.claim = NONE;
            payout(
                &mut out,
                member(old, old.round.winner)?.lock,
                p.contribution,
                false,
            );
        }
        Op::Retry => {
            winner_signed(old, auth)?;
            check(old.round.claim == NONE, Error::Action)?;
            if !old.round.elapsed {
                auth.elapsed(p.window)?;
            }
            next.round.phase = RETRY;
            next.round.deadline = 0;
            next.round.elapsed = false;
            next.payments.clear();
        }
        Op::TopUpBond => {
            auth.signer(&p.organiser)?;
            check(new.bond > old.bond, Error::Bond)?;
            next.bond = new.bond;
        }
        Op::FullCollateral => {
            check(
                old.round.status == ACTIVE
                    && (old.round.phase == IDLE
                        || (old.round.phase == RETRY && old.round.winner == index)),
                Error::Action,
            )?;
            let current = member(old, index)?;
            auth.signer(&current.lock)?;
            check(current.vouched && !current.received, Error::Deposit)?;
            let required = owed(p.contribution, remaining(old)?)?.max(current.deposit);
            check(member(new, index)?.deposit == required, Error::Deposit)?;
            next.members[index as usize].vouched = false;
            next.members[index as usize].deposit = required;
        }
        Op::CloseCircle => {
            active(old, IDLE)?;
            check(
                old.round.round == p.n + 1 && old.members.iter().all(|m| m.received && m.owed == 0),
                Error::Action,
            )?;
            check(
                old.members.iter().any(|m| auth.signers.contains(&m.lock)),
                Error::Signer,
            )?;
            let (share, dust) = split(
                old.pool,
                (0..p.n).filter(|&i| !defaulted(old, i)).count() as u8,
            );
            for (i, m) in next.members.iter_mut().enumerate() {
                payout(&mut out, m.lock, m.deposit, false);
                payout(&mut out, m.lock, u128::from(p.reserve), true);
                if !defaulted(old, i as u8) {
                    payout(&mut out, m.lock, share, false);
                }
                m.deposit = 0;
            }
            payout(&mut out, p.organiser, old.bond, false);
            payout(&mut out, p.organiser, u128::from(p.reserve) * 2, true);
            payout(&mut out, p.liquidity_provider, dust, false);
            next.bond = 0;
            next.pool = 0;
            next.round.status = CLOSED;
        }
    }
    check(&next == new, Error::Action)?;
    coverage(&next)?;
    Ok(out)
}
