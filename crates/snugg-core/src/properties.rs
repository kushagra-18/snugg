//! Rules that must hold for any input, checked with generated ones.

use proptest::prelude::*;
use serde_json::{Value, json};

use crate::crypto::{self, Kind, RecoveryKey, VaultHeader};
use crate::store::{self, Operation, Snapshot};
use crate::vault::tests as fixtures;

const VERSIONS: [&str; 2] =
    ["v:00000000000000000000000000000001", "v:00000000000000000000000000000002"];

/// One write, drawn from few enough choices that they often collide.
fn a_set() -> impl Strategy<Value = store::Set> {
    let version = (0..3i64, 0..3usize, any::<bool>()).prop_map(|(at, parent, empty)| {
        let parent = ["", &VERSIONS[0][2..], &VERSIONS[1][2..]][parent];
        if empty {
            Value::Null
        } else {
            json!({ "at": at, "size": 1, "body": "x", "parent": parent })
        }
    });
    let write = prop_oneof![
        Just(("kind".to_owned(), json!("note"))),
        "[a-c]".prop_map(|n| ("name".to_owned(), json!(n))),
        any::<bool>().prop_map(|f| ("favorite".to_owned(), json!(f))),
        Just(("deleted".to_owned(), json!(true))),
        any::<bool>().prop_map(|m| ("in:c1".to_owned(), json!(m))),
        "[0-9a-f]{32}".prop_map(|o| ("thumb".to_owned(), json!(o))),
        (0..2usize).prop_map(|v| ("current".to_owned(), json!(VERSIONS[v][2..]))),
        (0..2usize, version).prop_map(|(v, value)| (VERSIONS[v].to_owned(), value)),
    ];
    (0..2, write).prop_map(|(item, (field, value))| (format!("item:{item}"), field, value))
}

/// Operations as devices really make them: one device never uses a clock twice.
fn operations() -> impl Strategy<Value = Vec<Operation>> {
    prop::collection::vec((0..3u8, prop::collection::vec(a_set(), 1..4)), 1..14).prop_map(|all| {
        let mut clocks = [0i64; 3];
        all.into_iter()
            .map(|(device, mut sets)| {
                clocks[device as usize] += 1;
                let lamport = clocks[device as usize];
                let mut seen = std::collections::HashSet::new();
                sets.retain(|s| seen.insert((s.0.clone(), s.1.clone())));
                Operation { v: 1, device: format!("{device}"), lamport, sets }
            })
            .collect()
    })
}

/// Everything a person could notice, and everything sync depends on.
fn state(db: &rusqlite::Connection) -> String {
    let registers = store::snapshot(db, vec![]).unwrap().registers;
    let mut items = db.prepare("SELECT id, name, favorite, excerpt, conflict FROM items").unwrap();
    let items: Vec<(String, String, bool, String, bool)> = items
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    json!([registers, items]).to_string()
}

fn database() -> (tempfile::TempDir, rusqlite::Connection) {
    let dir = tempfile::tempdir().unwrap();
    let key = crypto::SecretKey::from_slice(&[7; 32]).unwrap();
    let db = store::open(&dir.path().join("index.db"), &key).unwrap();
    db.execute_batch("PRAGMA synchronous = OFF").unwrap();
    (dir, db)
}

fn merged<'a>(operations: impl IntoIterator<Item = &'a Operation>) -> String {
    let (_dir, mut db) = database();
    let tx = db.transaction().unwrap();
    operations.into_iter().for_each(|o| store::apply(&tx, o).unwrap());
    tx.commit().unwrap();
    state(&db)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 60, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn merging_ignores_order_and_repetition(
        (operations, shuffled) in operations().prop_flat_map(|o| {
            let order: Vec<usize> = (0..o.len()).chain(0..o.len() / 2).collect();
            (Just(o), Just(order).prop_shuffle())
        })
    ) {
        let expected = merged(&operations);
        prop_assert_eq!(&merged(shuffled.iter().map(|n| &operations[*n])), &expected);

        // A snapshot of any part, plus the rest, is the same as the whole.
        let (_dir, mut half) = database();
        let tx = half.transaction().unwrap();
        operations.iter().step_by(2).for_each(|o| store::apply(&tx, o).unwrap());
        tx.commit().unwrap();
        let bytes = serde_json::to_vec(&store::snapshot(&half, vec![]).unwrap()).unwrap();
        let snapshot: Snapshot = serde_json::from_slice(&bytes).unwrap();
        let (_dir, mut db) = database();
        let tx = db.transaction().unwrap();
        operations.iter().skip(1).step_by(2).for_each(|o| store::apply(&tx, o).unwrap());
        store::apply_snapshot(&tx, &snapshot).unwrap();
        tx.commit().unwrap();
        prop_assert_eq!(&state(&db), &expected);
    }

    #[test]
    fn hostile_input_is_refused_and_never_panics(bytes in prop::collection::vec(any::<u8>(), 0..400)) {
        prop_assert!(VaultHeader::parse(&bytes).is_err());
        let _ = RecoveryKey::parse(&String::from_utf8_lossy(&bytes));
        let _ = serde_json::from_slice::<Operation>(&bytes);
    }
}

#[test]
fn any_change_to_an_encrypted_file_is_noticed() {
    let (_dir, vault, _) = fixtures::vault();
    let id = crypto::new_id();
    let sealed =
        crypto::encrypt_bytes(vault.keys(), Kind::Operation, &id, b"meet at noon").unwrap();
    proptest!(|(at in 0..sealed.len(), flip in 1..=255u8, cut in 0..sealed.len(), extra in 1..40usize)| {
        let open = |data: &[u8]| crypto::decrypt_bytes(vault.keys(), Kind::Operation, &id, data);
        let mut changed = sealed.clone();
        changed[at] ^= flip;
        prop_assert!(open(&changed).is_err());
        prop_assert!(open(&sealed[..cut]).is_err());
        let mut longer = sealed.clone();
        longer.extend(vec![0; extra]);
        prop_assert!(open(&longer).is_err());
        prop_assert!(crypto::decrypt_bytes(vault.keys(), Kind::Snapshot, &id, &sealed).is_err());
    });
}
