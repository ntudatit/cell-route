use crate::{
    Error, Result, generated as wire,
    state::{DefaultRecord, DrawAnchor, Member, NONE, Op, Params, Payment, Round, State, check},
};
use alloc::vec::Vec;
use molecule::prelude::*;

const VERSION: u8 = 1;

fn byte(v: Byte) -> u8 {
    v.as_slice()[0]
}

fn flag(v: Byte) -> Result<bool> {
    match byte(v) {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(Error::Encoding),
    }
}

fn fixed<const N: usize>(bytes: impl Entity) -> [u8; N] {
    bytes
        .as_slice()
        .try_into()
        .expect("Molecule fixed-width field")
}

pub fn decode(bytes: &[u8]) -> Result<State> {
    let (data, draw) = if bytes.get(4..8) == Some(&12u32.to_le_bytes()) {
        let wrapper = wire::AnchoredCircle::from_slice(bytes).map_err(|_| Error::Encoding)?;
        let anchor = wrapper.draw();
        (
            wrapper.circle(),
            Some(DrawAnchor {
                commitment: fixed(anchor.commitment()),
                seed: fixed(anchor.seed()),
                transcript: fixed(anchor.transcript()),
            }),
        )
    } else {
        (
            wire::Circle::from_slice(bytes).map_err(|_| Error::Encoding)?,
            None,
        )
    };
    check(
        data.version().as_slice()[0] == VERSION
            && data.members().len() <= 20
            && data.payments().len() <= 19
            && data.defaults().len() <= 380
            && data.fallback().len() <= 20,
        Error::Encoding,
    )?;
    let rules = data.rules();
    let r = data.round();
    let p = Params {
        id: fixed(rules.id()),
        organiser: fixed(rules.organiser()),
        liquidity_provider: fixed(rules.liquidity_provider()),
        asset: fixed(rules.asset()),
        n: byte(rules.n()),
        contribution: u128::from_le_bytes(fixed(rules.contribution())),
        base_deposit: u128::from_le_bytes(fixed(rules.base_deposit())),
        commission: u128::from_le_bytes(fixed(rules.commission())),
        period: u64::from_le_bytes(fixed(rules.period())),
        window: u64::from_le_bytes(fixed(rules.window())),
        challenge_window: u64::from_le_bytes(fixed(rules.challenge_window())),
        reserve: u64::from_le_bytes(fixed(rules.reserve())),
        fee_rate: u16::from_le_bytes(fixed(rules.fee_rate())),
        deposit_share: u16::from_le_bytes(fixed(rules.deposit_share())),
        lp_share: u16::from_le_bytes(fixed(rules.lp_share())),
    };
    let mut members = Vec::with_capacity(data.members().len());
    for m in data.members() {
        members.push(Member {
            lock: fixed(m.lock()),
            fiber_key: fixed(m.fiber_key()),
            vouched: flag(m.vouched())?,
            received: flag(m.received())?,
            deposit: u128::from_le_bytes(fixed(m.deposit())),
            owed: u128::from_le_bytes(fixed(m.owed())),
        });
    }
    let mut defaults = Vec::with_capacity(data.defaults().len());
    for d in data.defaults() {
        defaults.push(DefaultRecord {
            round: byte(d.round()),
            member: byte(d.member()),
            credited: flag(d.credited())?,
        });
    }
    Ok(State {
        params: p,
        round: Round {
            round: byte(r.round()),
            status: byte(r.status()),
            phase: byte(r.phase()),
            winner: byte(r.winner()),
            deadline: u64::from_le_bytes(fixed(r.deadline())),
            claim: byte(r.claim()),
            elapsed: flag(r.elapsed())?,
        },
        bond: u128::from_le_bytes(fixed(data.bond())),
        pool: u128::from_le_bytes(fixed(data.pool())),
        members,
        payments: data
            .payments()
            .into_iter()
            .map(|p| Payment {
                member: byte(p.member()),
                hash: fixed(p.hash()),
            })
            .collect(),
        defaults,
        fallback: data.fallback().into_iter().map(byte).collect(),
        draw,
    })
}

fn array<T: Entity>(bytes: &[u8]) -> T {
    T::from_slice(bytes).expect("Molecule fixed-width input")
}

pub fn encode(s: &State) -> Vec<u8> {
    let p = &s.params;
    let rules = wire::Rules::new_builder()
        .id(array::<wire::Hash>(&p.id))
        .organiser(array::<wire::Hash>(&p.organiser))
        .liquidity_provider(array::<wire::Hash>(&p.liquidity_provider))
        .asset(array::<wire::Hash>(&p.asset))
        .n(Byte::new(p.n))
        .contribution(array::<wire::Uint128>(&p.contribution.to_le_bytes()))
        .base_deposit(array::<wire::Uint128>(&p.base_deposit.to_le_bytes()))
        .commission(array::<wire::Uint128>(&p.commission.to_le_bytes()))
        .period(array::<wire::Uint64>(&p.period.to_le_bytes()))
        .window(array::<wire::Uint64>(&p.window.to_le_bytes()))
        .challenge_window(array::<wire::Uint64>(&p.challenge_window.to_le_bytes()))
        .reserve(array::<wire::Uint64>(&p.reserve.to_le_bytes()))
        .fee_rate(array::<wire::Uint16>(&p.fee_rate.to_le_bytes()))
        .deposit_share(array::<wire::Uint16>(&p.deposit_share.to_le_bytes()))
        .lp_share(array::<wire::Uint16>(&p.lp_share.to_le_bytes()))
        .build();
    let r = &s.round;
    let round = wire::Round::new_builder()
        .round(Byte::new(r.round))
        .status(Byte::new(r.status))
        .phase(Byte::new(r.phase))
        .winner(Byte::new(r.winner))
        .deadline(array::<wire::Uint64>(&r.deadline.to_le_bytes()))
        .claim(Byte::new(r.claim))
        .elapsed(Byte::new(r.elapsed.into()))
        .build();
    let members = s
        .members
        .iter()
        .map(|m| {
            wire::Member::new_builder()
                .lock(array::<wire::Hash>(&m.lock))
                .fiber_key(array::<wire::Pubkey>(&m.fiber_key))
                .vouched(Byte::new(m.vouched.into()))
                .received(Byte::new(m.received.into()))
                .deposit(array::<wire::Uint128>(&m.deposit.to_le_bytes()))
                .owed(array::<wire::Uint128>(&m.owed.to_le_bytes()))
                .build()
        })
        .collect();
    let payments = s
        .payments
        .iter()
        .map(|p| {
            wire::Payment::new_builder()
                .member(Byte::new(p.member))
                .hash(array::<wire::Hash>(&p.hash))
                .build()
        })
        .collect();
    let defaults = s
        .defaults
        .iter()
        .map(|d| {
            wire::Default::new_builder()
                .round(Byte::new(d.round))
                .member(Byte::new(d.member))
                .credited(Byte::new(d.credited.into()))
                .build()
        })
        .collect();
    let circle = wire::Circle::new_builder()
        .version(Byte::new(VERSION))
        .rules(rules)
        .round(round)
        .bond(array::<wire::Uint128>(&s.bond.to_le_bytes()))
        .pool(array::<wire::Uint128>(&s.pool.to_le_bytes()))
        .members(wire::Members::new_builder().set(members).build())
        .payments(wire::Payments::new_builder().set(payments).build())
        .defaults(wire::Defaults::new_builder().set(defaults).build())
        .fallback(
            wire::Order::new_builder()
                .set(s.fallback.iter().copied().map(Byte::new).collect())
                .build(),
        )
        .build();
    if let Some(anchor) = &s.draw {
        let draw = wire::DrawAnchor::new_builder()
            .commitment(array::<wire::Hash>(&anchor.commitment))
            .seed(array::<wire::Hash>(&anchor.seed))
            .transcript(array::<wire::Hash>(&anchor.transcript))
            .build();
        wire::AnchoredCircle::new_builder()
            .circle(circle)
            .draw(draw)
            .build()
            .as_slice()
            .to_vec()
    } else {
        circle.as_slice().to_vec()
    }
}

pub fn decode_action(bytes: &[u8]) -> Result<(Op, u8, &[u8])> {
    let (header, proof) = bytes.split_at_checked(2).ok_or(Error::Encoding)?;
    let action = wire::Action::from_slice(header).map_err(|_| Error::Encoding)?;
    let op = Op::try_from(byte(action.opcode()))?;
    let member = byte(action.member());
    let indexed = matches!(
        op,
        Op::Join | Op::Open | Op::ClaimDefault | Op::SettleDefault | Op::FullCollateral
    );
    check(indexed == (member != NONE), Error::Encoding)?;
    check(op == Op::Open || proof.is_empty(), Error::Encoding)?;
    Ok((op, member, proof))
}
