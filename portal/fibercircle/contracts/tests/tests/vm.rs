use circle::{Error, codec, state::*};
use ckb_hash::new_blake2b;
use ckb_testtool::ckb_types::{
    bytes::Bytes,
    core::{HeaderBuilder, TransactionBuilder, TransactionView},
    packed::{CellInput, CellOutput, OutPoint, Script, WitnessArgs},
    prelude::*,
};
use ckb_testtool::{
    builtin::ALWAYS_SUCCESS,
    ckb_script::{ScriptError, TransactionScriptError},
    context::Context,
};
use serde_json::Value;
use sha2::{Digest, Sha256};

const CKB: u64 = 100_000_000;
const CAPACITY: u64 = 5_000 * CKB;
const OWNER: u8 = 250;
const LP: u8 = 251;
const FUNDER: u8 = 252;
const NOW: u64 = 10_000;
const CYCLES: u64 = 20_000_000;

struct Lab {
    context: Context,
    deployed: OutPoint,
    anyone: OutPoint,
    type_script: Script,
    asset: Option<Script>,
    first: CellInput,
    header: ckb_testtool::ckb_types::packed::Byte32,
    live: Vec<(OutPoint, u64)>,
    draw_proof: Vec<u8>,
}

struct Spend<'a> {
    operation: Option<(Op, u8)>,
    signers: &'a [u8],
    since: u64,
    token_payouts: &'a [(u8, u128)],
    // Native reserves returned separately when the tests use a token vault.
    reserve_payouts: &'a [(u8, u128)],
}

impl<'a> Spend<'a> {
    fn action(op: Op, index: u8, signers: &'a [u8]) -> Self {
        Self {
            operation: Some((op, index)),
            signers,
            since: 0,
            token_payouts: &[],
            reserve_payouts: &[],
        }
    }
}

impl Lab {
    fn new(udt: bool) -> Self {
        let mut context = Context::new_with_deterministic_rng();
        let binary = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../target/riscv64imac-unknown-none-elf/release/circle"
        ))
        .expect("build the RISC-V circle first");
        let deployed = context.deploy_cell(binary.into());
        let anyone = context.deploy_cell(ALWAYS_SUCCESS.clone());
        let first_lock = context
            .build_script(&anyone, Bytes::from(vec![OWNER]))
            .unwrap();
        let first_point = context.create_cell(cell(first_lock, CAPACITY), Bytes::new());
        let first = CellInput::new_builder()
            .previous_output(first_point)
            .build();
        let mut h = new_blake2b();
        h.update(first.as_slice());
        h.update(&0u64.to_le_bytes());
        let mut args = [0; 33];
        h.finalize(&mut args[1..]);
        let type_script = context
            .build_script(&deployed, Bytes::copy_from_slice(&args))
            .unwrap();
        let asset = udt.then(|| {
            context
                .build_script(&anyone, Bytes::from_static(b"fixture-udt"))
                .unwrap()
        });
        let reference = HeaderBuilder::default().timestamp(NOW * 1_000).build();
        let header = reference.hash();
        context.insert_header(reference);
        Self {
            context,
            deployed,
            anyone,
            type_script,
            asset,
            first,
            header,
            live: Vec::new(),
            draw_proof: Vec::new(),
        }
    }

    fn account(&mut self, user: u8) -> Script {
        self.context
            .build_script(&self.anyone, Bytes::from(vec![user]))
            .unwrap()
    }

    fn lock_hash(&mut self, user: u8) -> Hash {
        hash(&self.account(user))
    }

    fn vault_lock(&mut self, role: u8, member: u8) -> Script {
        let bytes: Vec<_> = [1]
            .into_iter()
            .chain(hash(&self.type_script))
            .chain([role, member])
            .collect();
        self.context
            .build_script(&self.deployed, Bytes::from(bytes))
            .unwrap()
    }

    fn empty(&mut self, n: u8, c: u128, bond: u128, collateral: u16) -> State {
        let p = Params {
            id: self.type_script.args().raw_data()[1..].try_into().unwrap(),
            organiser: self.lock_hash(OWNER),
            liquidity_provider: self.lock_hash(LP),
            asset: self.asset.as_ref().map_or(ZERO, hash),
            n,
            contribution: c,
            base_deposit: 2 * c,
            commission: 0,
            period: 30,
            window: 10,
            challenge_window: 5,
            reserve: 200 * CKB,
            fee_rate: 1_000,
            deposit_share: collateral,
            lp_share: 2_000,
        };
        State {
            params: p,
            round: Round::idle(1, FORMING),
            bond,
            pool: 0,
            members: Vec::new(),
            payments: Vec::new(),
            defaults: Vec::new(),
            fallback: (0..n).collect(),
            draw: None,
        }
    }

    fn compose(&mut self, next: &State, spend: Spend) -> TransactionView {
        let mut inputs = Vec::new();
        let mut in_capacity = 0;
        if spend.operation.is_none() {
            inputs.push(self.first.clone());
            in_capacity += CAPACITY;
        } else {
            for (index, (point, capacity)) in self.live.iter().enumerate() {
                inputs.push(
                    CellInput::new_builder()
                        .previous_output(point.clone())
                        .since(if index == 0 { spend.since } else { 0 })
                        .build(),
                );
                in_capacity += capacity;
            }
        }
        let mut outputs = Vec::new();
        let mut data = Vec::new();
        outputs.push(
            cell(self.vault_lock(ROLE_STATE, NONE), CAPACITY)
                .as_builder()
                .type_(Some(self.type_script.clone()).pack())
                .build(),
        );
        data.push(Bytes::from(codec::encode(next)).pack());
        for v in next.vaults() {
            let lock = self.vault_lock(v.role, v.member);
            let (output, raw) = self.asset_cell(lock, next.params.reserve, v.amount);
            outputs.push(output);
            data.push(raw.pack());
        }
        for &signer in spend.signers {
            let lock = self.account(signer);
            let input = self
                .context
                .create_cell(cell(lock.clone(), CAPACITY), Bytes::new());
            inputs.push(CellInput::new_builder().previous_output(input).build());
            outputs.push(cell(lock, CAPACITY));
            data.push(Bytes::new().pack());
            in_capacity += CAPACITY;
        }
        for &(recipient, amount) in spend.token_payouts {
            let lock = self.account(recipient);
            // Add to an existing wallet cell so sub-CKByte test-vector amounts form valid outputs.
            let (before, raw_before) = self.asset_cell(lock.clone(), CAPACITY, 0);
            let input = self.context.create_cell(before, raw_before);
            inputs.push(CellInput::new_builder().previous_output(input).build());
            let (after, raw) = self.asset_cell(lock, CAPACITY, amount);
            outputs.push(after);
            data.push(raw.pack());
            in_capacity += CAPACITY;
        }
        for &(recipient, amount) in spend.reserve_payouts {
            let lock = self.account(recipient);
            outputs.push(cell(lock, u64::try_from(amount).unwrap()));
            data.push(Bytes::new().pack());
        }
        let funding_lock = self.account(FUNDER);
        let funding = 100_000 * CKB;
        let point = self
            .context
            .create_cell(cell(funding_lock.clone(), funding), Bytes::new());
        inputs.push(CellInput::new_builder().previous_output(point).build());
        in_capacity += funding;
        let out_capacity: u64 = outputs
            .iter()
            .map(|output| {
                let value: u64 = output.capacity().unpack();
                value
            })
            .sum();
        outputs.push(cell(funding_lock, in_capacity - out_capacity - 10_000));
        data.push(Bytes::new().pack());
        let mut builder = TransactionBuilder::default()
            .inputs(inputs)
            .outputs(outputs)
            .outputs_data(data);
        if let Some((op, actor)) = spend.operation {
            let mut action = vec![op as u8, actor];
            if op == Op::Open {
                action.extend_from_slice(&self.draw_proof);
            }
            builder = builder.witness(
                WitnessArgs::new_builder()
                    .input_type(Some(Bytes::from(action)).pack())
                    .build()
                    .as_bytes()
                    .pack(),
            );
        }
        if matches!(spend.operation, Some((Op::Open, _))) {
            builder = builder.header_dep(self.header.clone());
        }
        self.context.complete_tx(builder.build())
    }

    fn asset_cell(&self, lock: Script, reserve: u64, amount: u128) -> (CellOutput, Bytes) {
        if let Some(asset) = &self.asset {
            (
                cell(lock, reserve)
                    .as_builder()
                    .type_(Some(asset.clone()).pack())
                    .build(),
                Bytes::copy_from_slice(&amount.to_le_bytes()),
            )
        } else {
            (
                cell(lock, reserve + u64::try_from(amount).unwrap()),
                Bytes::new(),
            )
        }
    }

    fn accept(&mut self, next: &State, spend: Spend) {
        let transaction = self.compose(next, spend);
        self.context
            .verify_tx(&transaction, CYCLES)
            .unwrap_or_else(|error| {
                panic!(
                    "round {} phase {} failed: {error:?}",
                    next.round.round, next.round.phase
                )
            });
        self.live.clear();
        for index in 0..next.vaults().len() + 1 {
            let output = transaction.outputs().get(index).unwrap();
            let raw = transaction.outputs_data().get(index).unwrap().raw_data();
            let point = OutPoint::new(transaction.hash(), index as u32);
            self.live.push((point.clone(), output.capacity().unpack()));
            self.context.create_cell_with_out_point(point, output, raw);
        }
    }

    fn reject(&mut self, next: &State, spend: Spend, expected: Error) {
        let transaction = self.compose(next, spend);
        self.reject_tx(&transaction, expected);
    }

    fn reject_tx(&self, tx: &TransactionView, expected: Error) {
        let failure = self
            .context
            .verify_tx(tx, CYCLES)
            .expect_err("transaction accepted");
        let script_error = failure
            .root_cause()
            .downcast_ref::<TransactionScriptError>()
            .unwrap_or_else(|| panic!("expected a script validation failure: {failure:?}"));
        assert!(
            matches!(script_error.script_error(), ScriptError::ValidationFailure(_, code) if *code == expected as i8),
            "expected {expected:?}, got {failure:?}"
        );
    }

    fn join(&mut self, current: &State, member: u8, vouched: bool) -> State {
        let mut next = current.clone();
        let mut fiber_key = [member; 33];
        fiber_key[0] = 2;
        next.members.push(Member {
            lock: self.lock_hash(member),
            fiber_key,
            vouched,
            received: false,
            deposit: current.params.base_deposit,
            owed: 0,
        });
        next
    }

    fn start(&mut self, mut state: State, vouched: bool) -> State {
        self.accept(
            &state,
            Spend {
                operation: None,
                signers: &[],
                since: 0,
                token_payouts: &[],
                reserve_payouts: &[],
            },
        );
        for index in 0..state.params.n {
            state = self.join(&state, index, vouched);
            self.accept(&state, Spend::action(Op::Join, index, &[OWNER, index]));
        }
        state.round.status = ACTIVE;
        self.accept(&state, Spend::action(Op::Start, NONE, &[OWNER]));
        state
    }
}

fn hash(script: &Script) -> Hash {
    script.calc_script_hash().as_slice().try_into().unwrap()
}
fn cell(lock: Script, capacity: u64) -> CellOutput {
    CellOutput::new_builder()
        .capacity(capacity)
        .lock(lock)
        .build()
}

fn open(old: &State, winner: u8, deposit: u128, pool_cut: u128) -> State {
    let mut next = old.clone();
    next.round.phase = OPEN;
    next.round.winner = winner;
    next.round.deadline = NOW + old.params.window;
    next.round.elapsed = false;
    next.pool += pool_cut;
    next.members[winner as usize].deposit = deposit;
    next.payments = (0..old.params.n)
        .filter(|&member| {
            member != winner
                && !old
                    .defaults
                    .iter()
                    .any(|d| d.round == old.round.round && d.member == member && d.credited)
        })
        .map(|member| Payment {
            member,
            hash: [member + 1; 32],
        })
        .collect();
    next
}

fn close(old: &State) -> (State, Vec<(u8, u128)>) {
    let mut next = old.clone();
    let k = old.params.n - old.round.round;
    let mut pay = Vec::new();
    for (index, member) in next.members.iter_mut().enumerate() {
        if index as u8 == old.round.winner {
            member.received = true;
            member.owed = old.params.contribution * u128::from(k);
        } else if member.received
            && !old
                .defaults
                .iter()
                .any(|d| d.member as usize == index && d.round == old.round.round && d.credited)
        {
            member.owed -= old.params.contribution;
        }
        if member.received {
            let share = if member.vouched {
                old.params.deposit_share
            } else {
                10_000
            };
            let deposit = member
                .deposit
                .min((member.owed * u128::from(share)).div_ceil(10_000));
            if member.deposit > deposit {
                pay.push((index as u8, member.deposit - deposit));
            }
            member.deposit = deposit;
        }
    }
    next.round = Round::idle(old.round.round + 1, ACTIVE);
    next.payments.clear();
    if old.draw.is_some() {
        next.draw = Some(DrawAnchor::default());
    }
    (next, pay)
}

#[test]
fn opens_only_the_winner_of_an_organiser_attested_commitment() {
    let mut lab = Lab::new(false);
    let mut initial = lab.empty(5, 100, 200, 5_000);
    initial.draw = Some(DrawAnchor::default());
    let state = lab.start(initial, true);
    let seed = [42; 32];
    let ticket: Hash = Sha256::digest(b"member signature").into();
    let commitment: Hash = Sha256::digest(seed).into();
    let mut committed = state.clone();
    committed.draw = Some(DrawAnchor {
        commitment,
        ..DrawAnchor::default()
    });
    lab.reject(
        &committed,
        Spend::action(Op::CommitDraw, NONE, &[1]),
        Error::Signer,
    );
    lab.accept(&committed, Spend::action(Op::CommitDraw, NONE, &[OWNER]));
    lab.reject(
        &committed,
        Spend::action(Op::CommitDraw, NONE, &[OWNER]),
        Error::Draw,
    );

    let mut transcript = Sha256::new();
    transcript.update(seed);
    transcript.update(state.params.id);
    transcript.update([1, 1, 1]);
    transcript.update(ticket);
    lab.draw_proof = seed.into_iter().chain([1, 1]).chain(ticket).collect();
    let mut opened = open(&committed, 1, 200, 32);
    opened.draw = Some(DrawAnchor {
        commitment,
        seed,
        transcript: transcript.finalize().into(),
    });
    lab.reject(&opened, Spend::action(Op::Open, 1, &[1]), Error::Signer);
    lab.reject(
        &open(&committed, 2, 200, 32),
        Spend::action(Op::Open, 2, &[OWNER, 2]),
        Error::Winner,
    );
    lab.draw_proof[0] = 99;
    lab.reject(
        &opened,
        Spend::action(Op::Open, 1, &[OWNER, 1]),
        Error::Draw,
    );
    lab.draw_proof[0] = seed[0];
    lab.accept(
        &opened,
        Spend {
            token_payouts: &[(LP, 8)],
            ..Spend::action(Op::Open, 1, &[OWNER, 1])
        },
    );
    let (closed, payouts) = close(&opened);
    lab.accept(
        &closed,
        Spend {
            token_payouts: &payouts,
            ..Spend::action(Op::CloseRound, NONE, &[1])
        },
    );
    lab.reject(
        &open(&closed, 0, 200, 24),
        Spend::action(Op::Open, 0, &[OWNER, 0]),
        Error::Draw,
    );
    let mut next_commit = closed;
    next_commit.bond = 350;
    lab.accept(&next_commit, Spend::action(Op::TopUpBond, NONE, &[OWNER]));
    next_commit.draw = Some(DrawAnchor {
        commitment,
        ..DrawAnchor::default()
    });
    lab.accept(&next_commit, Spend::action(Op::CommitDraw, NONE, &[OWNER]));
    lab.draw_proof = seed.into_iter().chain([0]).collect();
    let mut fallback = open(&next_commit, 0, 200, 24);
    let mut transcript = Sha256::new();
    transcript.update(seed);
    transcript.update(state.params.id);
    transcript.update([2, 0]);
    fallback.draw = Some(DrawAnchor {
        commitment,
        seed,
        transcript: transcript.finalize().into(),
    });
    let spend = Spend {
        token_payouts: &[(LP, 6)],
        ..Spend::action(Op::Open, 0, &[0])
    };
    lab.reject(&fallback, spend, Error::Deadline);
    lab.accept(
        &fallback,
        Spend {
            since: RELATIVE_TIME | state.params.period,
            token_payouts: &[(LP, 6)],
            ..Spend::action(Op::Open, 0, &[0])
        },
    );
}

#[test]
fn commissioned_round_requires_winner_and_organiser_locks() {
    let mut lab = Lab::new(false);
    let mut initial = lab.empty(5, 100, 200, 5_000);
    initial.params.commission = 3;
    let state = lab.start(initial, true);
    let opened = open(&state, 0, 200, 32);
    lab.accept(
        &opened,
        Spend {
            token_payouts: &[(LP, 8)],
            ..Spend::action(Op::Open, 0, &[OWNER, 0])
        },
    );
    let (closed, payouts) = close(&opened);
    for signer in [0, OWNER] {
        lab.reject(
            &closed,
            Spend {
                token_payouts: &payouts,
                ..Spend::action(Op::CloseRound, NONE, &[signer])
            },
            Error::Signer,
        );
    }
    lab.accept(
        &closed,
        Spend {
            token_payouts: &payouts,
            ..Spend::action(Op::CloseRound, NONE, &[0, OWNER])
        },
    );
}

fn finish(lab: &mut Lab, mut state: State, share: u128, dust: u128) {
    let mut pay: Vec<_> = (0..state.params.n)
        .filter(|i| !state.defaults.iter().any(|d| d.member == *i) && share > 0)
        .map(|i| (i, share))
        .collect();
    pay.push((OWNER, state.bond));
    if dust > 0 {
        pay.push((LP, dust));
    }
    let reserve = state.params.reserve as u128;
    let reserves: Vec<_> = (0..state.params.n)
        .map(|i| (i, reserve))
        .chain([(OWNER, reserve * 2)])
        .collect();
    state.round.status = CLOSED;
    state.bond = 0;
    state.pool = 0;
    let mut bad = pay.clone();
    bad[0].1 += 1;
    lab.reject(
        &state,
        Spend {
            token_payouts: &bad,
            reserve_payouts: &reserves,
            ..Spend::action(Op::CloseCircle, NONE, &[0])
        },
        Error::Payout,
    );
    lab.accept(
        &state,
        Spend {
            token_payouts: &pay,
            reserve_payouts: &reserves,
            ..Spend::action(Op::CloseCircle, NONE, &[0])
        },
    );
}

fn vectors() -> Value {
    serde_json::from_str(include_str!("../../../spec/test-vectors.json")).unwrap()
}
fn n(v: &Value) -> u128 {
    u128::from(v.as_u64().unwrap())
}

#[test]
fn ten_member_shared_vector_in_vm() {
    let v = vectors();
    let fixture = &v["ten_members_vouched_50pct"];
    let p = &fixture["params"];
    let mut lab = Lab::new(false);
    let initial = lab.empty(
        n(&p["n"]) as u8,
        n(&p["contribution"]),
        n(&v["bond_limit"]["bond_needed"]),
        n(&p["deposit_share_bp"]) as u16,
    );
    let mut state = lab.start(initial, true);
    for (index, row) in fixture["rounds"].as_array().unwrap().iter().enumerate() {
        let winner = index as u8;
        let deposit = n(&row["deposit_required"]).max(state.members[index].deposit);
        let opened = open(&state, winner, deposit, n(&row["pool_cut"]));
        let cut = n(&row["lp_cut"]);
        let lp = if cut > 0 { vec![(LP, cut)] } else { vec![] };
        let mut wrong = opened.clone();
        wrong.members[index].deposit -= 1;
        lab.reject(
            &wrong,
            Spend {
                token_payouts: &lp,
                ..Spend::action(Op::Open, winner, &[OWNER, winner])
            },
            Error::Deposit,
        );
        let mut wrong = opened.clone();
        wrong.pool += 1;
        lab.reject(
            &wrong,
            Spend {
                token_payouts: &lp,
                ..Spend::action(Op::Open, winner, &[OWNER, winner])
            },
            Error::Action,
        );
        if cut > 0 {
            lab.reject(
                &opened,
                Spend {
                    token_payouts: &[(LP, cut - 1)],
                    ..Spend::action(Op::Open, winner, &[OWNER, winner])
                },
                Error::Payout,
            );
        }
        lab.accept(
            &opened,
            Spend {
                token_payouts: &lp,
                ..Spend::action(Op::Open, winner, &[OWNER, winner])
            },
        );
        let (closed, releases) = close(&opened);
        lab.accept(
            &closed,
            Spend {
                token_payouts: &releases,
                ..Spend::action(Op::CloseRound, NONE, &[winner])
            },
        );
        assert_eq!(closed.members[index].owed, n(&row["owed_after"]));
        assert_eq!(closed.members[index].deposit, n(&row["deposit_required"]));
        state = closed;
    }
    assert_eq!(state.pool, n(&fixture["totals"]["surplus_pool"]));
    finish(
        &mut lab,
        state,
        n(&fixture["totals"]["share_each"]),
        n(&fixture["totals"]["dust_to_lp"]),
    );
}

#[test]
fn five_member_missed_window_shared_vector_in_vm() {
    let v = vectors();
    let fixture = &v["five_members_with_one_missed_window"];
    let p = &fixture["params"];
    let mut lab = Lab::new(true);
    let initial = lab.empty(
        n(&p["n"]) as u8,
        n(&p["contribution"]),
        100,
        n(&p["deposit_share_bp"]) as u16,
    );
    let mut state = lab.start(initial, true);
    let mut lp_total = 0;
    let mut nets = [0i64; 5];
    for (winner, name) in ["A", "B", "C", "D", "E"].into_iter().enumerate() {
        let amount = n(&fixture["fees_by_winner"][name]);
        let lp = amount * n(&p["lp_share_bp"]) / 10_000;
        lp_total += lp;
        nets[winner] -= amount as i64;
        let index = winner as u8;
        let due = state.params.contribution * (4 - winner) as u128;
        let deposit = (due / 2)
            .max(state.members[winner].deposit)
            .max(if winner == 3 {
                state.params.base_deposit
            } else {
                0
            });
        let opened = open(&state, index, deposit, amount - lp);
        let cut = if lp > 0 { vec![(LP, lp)] } else { vec![] };
        lab.accept(
            &opened,
            Spend {
                token_payouts: &cut,
                ..Spend::action(Op::Open, index, &[OWNER, index])
            },
        );
        let mut ready = opened;
        if name == "C" {
            ready.round.claim = 3;
            ready.round.elapsed = true;
            lab.reject(
                &ready,
                Spend {
                    since: RELATIVE_TIME | 9,
                    ..Spend::action(Op::ClaimDefault, 3, &[2])
                },
                Error::Deadline,
            );
            lab.accept(
                &ready,
                Spend {
                    since: RELATIVE_TIME | 10,
                    ..Spend::action(Op::ClaimDefault, 3, &[2])
                },
            );
            ready.round.claim = NONE;
            ready.members[3].deposit -= n(&p["contribution"]);
            ready.defaults.push(DefaultRecord {
                round: 3,
                member: 3,
                credited: false,
            });
            lab.reject(
                &ready,
                Spend {
                    since: RELATIVE_TIME | 4,
                    token_payouts: &[(2, 20)],
                    ..Spend::action(Op::SettleDefault, 3, &[2])
                },
                Error::Deadline,
            );
            lab.reject(
                &ready,
                Spend {
                    since: RELATIVE_TIME | 5,
                    token_payouts: &[(2, 21)],
                    ..Spend::action(Op::SettleDefault, 3, &[2])
                },
                Error::Payout,
            );
            lab.accept(
                &ready,
                Spend {
                    since: RELATIVE_TIME | 5,
                    token_payouts: &[(2, 20)],
                    ..Spend::action(Op::SettleDefault, 3, &[2])
                },
            );
            nets[2] += 20;
            nets[3] -= 20;
            ready.round.phase = RETRY;
            ready.round.elapsed = false;
            ready.round.deadline = 0;
            ready.payments.clear();
            lab.accept(&ready, Spend::action(Op::Retry, NONE, &[2]));
            ready = open(&ready, index, deposit, 0);
            lab.accept(&ready, Spend::action(Op::Open, index, &[OWNER, index]));
        }
        let (closed, release) = close(&ready);
        lab.accept(
            &closed,
            Spend {
                token_payouts: &release,
                ..Spend::action(Op::CloseRound, NONE, &[index])
            },
        );
        state = closed;
    }
    assert_eq!(state.pool, n(&fixture["surplus_pool"]));
    let dust = n(&fixture["dust_to_lp"]);
    let share = n(&fixture["share_each_of_ABCE"]);
    assert_eq!(lp_total, n(&fixture["lp_cut_floor_per_fee"]));
    assert_eq!(lp_total + dust, n(&fixture["lp_total"]));
    for (index, name) in ["A", "B", "C", "D", "E"].into_iter().enumerate() {
        if name != "D" {
            nets[index] += share as i64;
        }
        assert_eq!(
            nets[index],
            fixture["net_over_cycle"][name].as_i64().unwrap()
        );
    }
    assert_eq!(
        nets.iter().sum::<i64>() + (lp_total + dust) as i64,
        fixture["check_sum_of_nets_plus_lp_total"].as_i64().unwrap()
    );
    finish(&mut lab, state, share, dust);
}

#[test]
fn rejects_wrong_signer_duplicate_join_premature_start_and_unsafe_bond() {
    let mut lab = Lab::new(false);
    let initial = lab.empty(5, 100, 200, 5_000);
    let mut invented = initial.clone();
    invented.params.id[0] ^= 1;
    lab.reject(
        &invented,
        Spend {
            operation: None,
            signers: &[],
            since: 0,
            token_payouts: &[],
            reserve_payouts: &[],
        },
        Error::TypeId,
    );
    lab.accept(
        &initial,
        Spend {
            operation: None,
            signers: &[],
            since: 0,
            token_payouts: &[],
            reserve_payouts: &[],
        },
    );
    let mut premature = initial.clone();
    premature.round.status = ACTIVE;
    lab.reject(
        &premature,
        Spend::action(Op::Start, NONE, &[OWNER]),
        Error::Action,
    );
    let joined = lab.join(&initial, 0, true);
    lab.reject(
        &joined,
        Spend::action(Op::Join, 0, &[OWNER, 1]),
        Error::Signer,
    );
    lab.reject(&joined, Spend::action(Op::Join, 0, &[0]), Error::Signer);
    let mut underfunded = joined.clone();
    underfunded.members[0].deposit -= 1;
    lab.reject(
        &underfunded,
        Spend::action(Op::Join, 0, &[OWNER, 0]),
        Error::Deposit,
    );
    lab.accept(&joined, Spend::action(Op::Join, 0, &[OWNER, 0]));
    let mut duplicate = joined.clone();
    duplicate.members.push(joined.members[0].clone());
    lab.reject(
        &duplicate,
        Spend::action(Op::Join, 1, &[OWNER, 0]),
        Error::Duplicate,
    );
    let mut state = joined;
    for index in 1..5 {
        state = lab.join(&state, index, true);
        lab.accept(&state, Spend::action(Op::Join, index, &[OWNER, index]));
    }
    state.round.status = ACTIVE;
    lab.reject(&state, Spend::action(Op::Start, NONE, &[0]), Error::Signer);
    lab.accept(&state, Spend::action(Op::Start, NONE, &[OWNER]));
    let opened = open(&state, 0, 200, 32);
    lab.reject(
        &opened,
        Spend::action(Op::Open, 0, &[OWNER, 1]),
        Error::Signer,
    );
    lab.reject(&opened, Spend::action(Op::Open, 0, &[0]), Error::Deadline);
    let mut no_hash = opened.clone();
    no_hash.payments.pop();
    lab.reject(
        &no_hash,
        Spend::action(Op::Open, 0, &[OWNER, 0]),
        Error::Payments,
    );
    lab.accept(
        &opened,
        Spend {
            since: RELATIVE_TIME | 30,
            token_payouts: &[(LP, 8)],
            ..Spend::action(Op::Open, 0, &[0])
        },
    );
    let (closed, pay) = close(&opened);
    lab.reject(
        &closed,
        Spend::action(Op::CloseRound, NONE, &[1]),
        Error::Signer,
    );
    lab.accept(
        &closed,
        Spend {
            token_payouts: &pay,
            ..Spend::action(Op::CloseRound, NONE, &[0])
        },
    );
    lab.reject(
        &open(&closed, 0, 200, 24),
        Spend::action(Op::Open, 0, &[OWNER, 0]),
        Error::Winner,
    );
    lab.reject(
        &open(&closed, 1, 200, 24),
        Spend::action(Op::Open, 1, &[OWNER, 1]),
        Error::Bond,
    );
    let mut topped = closed;
    topped.bond += 150;
    lab.accept(&topped, Spend::action(Op::TopUpBond, NONE, &[OWNER]));
    lab.accept(
        &open(&topped, 1, 200, 24),
        Spend {
            token_payouts: &[(LP, 6)],
            ..Spend::action(Op::Open, 1, &[OWNER, 1])
        },
    );
}

#[test]
fn vaults_cannot_be_spent_without_matching_circle_input() {
    let mut lab = Lab::new(false);
    let initial = lab.empty(5, 20, 40, 5_000);
    let mut state = lab.start(initial, true);
    state = open(&state, 0, 40, 7);
    lab.accept(
        &state,
        Spend {
            token_payouts: &[(LP, 1)],
            ..Spend::action(Op::Open, 0, &[OWNER, 0])
        },
    );
    let destination = lab.account(0);
    for (point, capacity) in lab.live.iter().skip(1).take(3) {
        let tx = TransactionBuilder::default()
            .input(
                CellInput::new_builder()
                    .previous_output(point.clone())
                    .build(),
            )
            .output(cell(destination.clone(), *capacity))
            .output_data(Bytes::new().pack())
            .build();
        let tx = lab.context.complete_tx(tx);
        lab.reject_tx(&tx, Error::Vault);
    }
}

#[test]
fn fully_reserved_bond_covers_a_past_winner_without_double_charging_retry() {
    let mut lab = Lab::new(false);
    let initial = lab.empty(5, 100, 630, 1_000);
    let state = lab.start(initial, true);
    let opened = open(&state, 0, 200, 32);
    lab.accept(
        &opened,
        Spend {
            token_payouts: &[(LP, 8)],
            ..Spend::action(Op::Open, 0, &[OWNER, 0])
        },
    );
    let (closed, released) = close(&opened);
    assert_eq!(closed.members[0].deposit, 40);
    lab.accept(
        &closed,
        Spend {
            token_payouts: &released,
            ..Spend::action(Op::CloseRound, NONE, &[0])
        },
    );
    let mut second = open(&closed, 1, 200, 24);
    lab.accept(
        &second,
        Spend {
            token_payouts: &[(LP, 6)],
            ..Spend::action(Op::Open, 1, &[OWNER, 1])
        },
    );
    second.round.claim = 0;
    second.round.elapsed = true;
    lab.accept(
        &second,
        Spend {
            since: RELATIVE_TIME | 10,
            ..Spend::action(Op::ClaimDefault, 0, &[1])
        },
    );
    second.round.claim = NONE;
    second.members[0].deposit = 0;
    second.members[0].owed = 300;
    second.bond -= 60;
    second.defaults.push(DefaultRecord {
        round: 2,
        member: 0,
        credited: true,
    });
    let mut short = second.clone();
    short.bond -= 1;
    lab.reject(
        &short,
        Spend {
            since: RELATIVE_TIME | 5,
            token_payouts: &[(1, 100)],
            ..Spend::action(Op::SettleDefault, 0, &[1])
        },
        Error::Action,
    );
    lab.accept(
        &second,
        Spend {
            since: RELATIVE_TIME | 5,
            token_payouts: &[(1, 100)],
            ..Spend::action(Op::SettleDefault, 0, &[1])
        },
    );
    second.round.phase = RETRY;
    second.round.deadline = 0;
    second.round.elapsed = false;
    second.payments.clear();
    lab.accept(&second, Spend::action(Op::Retry, NONE, &[1]));
    let retried = open(&second, 1, 200, 0);
    assert!(retried.payments.iter().all(|payer| payer.member != 0));
    lab.accept(&retried, Spend::action(Op::Open, 1, &[OWNER, 1]));
    let (closed, released) = close(&retried);
    assert_eq!(closed.members[0].owed, 300);
    assert_eq!(closed.bond, 570);
    lab.accept(
        &closed,
        Spend {
            token_payouts: &released,
            ..Spend::action(Op::CloseRound, NONE, &[1])
        },
    );
}

#[test]
fn winner_can_fund_full_collateral_when_the_guarantee_is_committed() {
    let mut lab = Lab::new(false);
    let initial = lab.empty(5, 100, 200, 5_000);
    let state = lab.start(initial, true);
    let first = open(&state, 0, 200, 32);
    lab.accept(
        &first,
        Spend {
            token_payouts: &[(LP, 8)],
            ..Spend::action(Op::Open, 0, &[OWNER, 0])
        },
    );
    let (closed, released) = close(&first);
    lab.accept(
        &closed,
        Spend {
            token_payouts: &released,
            ..Spend::action(Op::CloseRound, NONE, &[0])
        },
    );
    let second = open(&closed, 1, 200, 24);
    lab.reject(
        &second,
        Spend {
            token_payouts: &[(LP, 6)],
            ..Spend::action(Op::Open, 1, &[OWNER, 1])
        },
        Error::Bond,
    );
    let mut funded = closed.clone();
    funded.members[1].vouched = false;
    funded.members[1].deposit = 300;
    lab.reject(
        &funded,
        Spend::action(Op::FullCollateral, 1, &[OWNER]),
        Error::Signer,
    );
    let mut short = funded.clone();
    short.members[1].deposit -= 1;
    lab.reject(
        &short,
        Spend::action(Op::FullCollateral, 1, &[1]),
        Error::Deposit,
    );
    lab.accept(&funded, Spend::action(Op::FullCollateral, 1, &[1]));
    let second = open(&funded, 1, 300, 24);
    lab.accept(
        &second,
        Spend {
            token_payouts: &[(LP, 6)],
            ..Spend::action(Op::Open, 1, &[OWNER, 1])
        },
    );
    let (closed, released) = close(&second);
    assert_eq!(closed.members[1].deposit, 300);
    lab.accept(
        &closed,
        Spend {
            token_payouts: &released,
            ..Spend::action(Op::CloseRound, NONE, &[1])
        },
    );
}
