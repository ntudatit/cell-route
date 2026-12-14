use circle::rules::{checked_bond, deposit_required, fee, owed, split};
use serde_json::Value;

fn number(v: &Value) -> u128 {
    u128::from(v.as_u64().expect("unsigned integer fixture"))
}

#[test]
fn ten_members_match_rules_and_bond_peak() {
    let v: Value = serde_json::from_str(include_str!("../../../spec/test-vectors.json")).unwrap();
    let example = &v["ten_members_vouched_50pct"];
    let p = &example["params"];
    let n = number(&p["n"]) as u8;
    let c = number(&p["contribution"]);
    let pot = owed(c, n - 1).unwrap();
    assert_eq!(pot, number(&p["pot"]));
    assert_eq!(2 * c, number(&p["base_deposit"]));
    let basis = number(&p["deposit_share_bp"]) as u16;
    let mut fees = 0;
    let mut cuts = 0;
    let mut pool = 0;
    let mut peak = 0;
    let mut liquidity = 0;
    for (index, row) in example["rounds"].as_array().unwrap().iter().enumerate() {
        let round = index as u8 + 1;
        let k = n - round;
        assert_eq!(u128::from(round), number(&row["round"]));
        assert_eq!(u128::from(k), number(&row["rounds_remaining"]));
        let (amount, lp, part) = fee(
            c,
            k,
            number(&p["fee_rate_bp"]) as u16,
            number(&p["lp_share_bp"]) as u16,
        )
        .unwrap();
        assert_eq!(
            (amount, lp, part),
            (
                number(&row["fee"]),
                number(&row["lp_cut"]),
                number(&row["pool_cut"])
            )
        );
        assert_eq!(pot - amount, number(&row["payout"]));
        let debt = owed(c, k).unwrap();
        let deposit = deposit_required(debt, basis).unwrap();
        assert_eq!(debt, number(&row["owed_after"]));
        assert_eq!(deposit, number(&row["deposit_required"]));
        assert_eq!(
            deposit as i64 - number(&p["base_deposit"]) as i64,
            row["deposit_change"].as_i64().unwrap()
        );
        assert_eq!(debt - deposit, number(&row["uncovered"]));
        let full = &v["ten_members_new_100pct"][index];
        assert_eq!(number(&full["round"]), u128::from(round));
        assert_eq!(
            deposit_required(debt, 10_000).unwrap(),
            number(&full["deposit_required"])
        );
        assert_eq!(
            debt - deposit_required(debt, 10_000).unwrap(),
            number(&full["uncovered"])
        );
        let bond = checked_bond((0..=index).map(|prior| {
            let due = owed(
                c,
                n - 1 - if prior == index { index } else { index - 1 } as u8,
            )
            .unwrap();
            (due, deposit_required(due, basis).unwrap())
        }))
        .unwrap();
        assert_eq!(bond, number(&v["bond_limit"]["per_round"][index]));
        peak = peak.max(bond);
        liquidity += pot - owed(c, round - 1).unwrap();
        fees += amount;
        cuts += lp;
        pool += part;
    }
    assert_eq!(peak, number(&v["bond_limit"]["bond_needed"]));
    assert_eq!(liquidity, number(&v["hub_liquidity"]["total"]));
    let totals = &example["totals"];
    let (share, dust) = split(pool, n);
    assert_eq!(fees, number(&totals["fees"]));
    assert_eq!(cuts, number(&totals["lp"]));
    assert_eq!(pool, number(&totals["surplus_pool"]));
    assert_eq!(share, number(&totals["share_each"]));
    assert_eq!(dust, number(&totals["dust_to_lp"]));
    for row in example["rounds"].as_array().unwrap() {
        assert_eq!(share, number(&row["surplus_share"]));
        assert_eq!(
            share as i64 - number(&row["fee"]) as i64,
            row["net_over_cycle"].as_i64().unwrap()
        );
    }
}

#[test]
fn exact_rounding_and_checked_arithmetic() {
    assert_eq!(fee(11, 2, 3333, 2500).unwrap(), (7, 1, 6));
    assert_eq!(deposit_required(33, 5000).unwrap(), 17);
    assert_eq!(deposit_required(u128::MAX, 10_000).unwrap(), u128::MAX);
    assert!(owed(u128::MAX, 2).is_err());
    assert!(checked_bond([(u128::MAX, 0), (1, 0)]).is_err());
    assert_eq!(split(7, 3), (2, 1));
    assert_eq!(split(7, 0), (0, 7));
}
