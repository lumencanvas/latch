//! `sort_by` against V8's `Array.prototype.sort`. `tests/sort_v8.mjs` sorted arrays from a seeded
//! generator under comparators consistent and not (NaN, contradictions) in Node, and kept a hash
//! of each order; this makes the same arrays and checks the same orders, which pins V8's TimSort
//! step for step (binary insertion, runs, merges, galloping).

use latch_value::sort::sort_by;

/// mulberry32, as the script has it: 32-bit steps, `Math.imul` as a wrapping multiply.
fn mulberry32(seed: u32) -> impl FnMut() -> f64 {
    let mut a = seed;
    move || {
        a = a.wrapping_add(0x6d2b_79f5);
        let mut t = a;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
}

fn floor(x: f64) -> i64 {
    x.floor() as i64
}

fn pattern(name: &str, seed: u32, n: usize) -> Vec<i64> {
    let mut rand = mulberry32(seed);
    let n64 = n as i64;
    match name {
        "ties" => (0..n).map(|_| floor(rand() * 8.0)).collect(),
        "spread" => (0..n).map(|_| floor(rand() * 1000.0)).collect(),
        "ascending" => (0..n64).map(|i| i * 2 + floor(rand() * 2.0)).collect(),
        "descending" => (0..n64).map(|i| (n64 - i) * 2 + floor(rand() * 2.0)).collect(),
        "runs" => {
            let mut out = Vec::new();
            while out.len() < n {
                let len = 1 + floor(rand() * 40.0);
                let start = floor(rand() * 1000.0);
                let down = rand() < 0.5;
                for i in 0..len {
                    if out.len() >= n {
                        break;
                    }
                    out.push(if down { start - i } else { start + i });
                }
            }
            out
        }
        "invariant" => {
            let mut out = Vec::new();
            let mut top = 10_000;
            for len in [1200, 800, 250, 200, 300, 120, 60] {
                let mut base = top - 2000;
                while base % 7 == 0 || (base + len - 1) % 7 == 0 {
                    base += 1;
                }
                out.extend(base..base + len);
                top = base;
            }
            out
        }
        other => panic!("no pattern {other}"),
    }
}

fn comparator(name: &str) -> fn(i64, i64) -> f64 {
    match name {
        "ascending" => |a, b| (a - b) as f64,
        "descending" => |a, b| (b - a) as f64,
        "equal" => |_, _| 0.0,
        "nan7" => |a, b| if a % 7 == 0 || b % 7 == 0 { f64::NAN } else { (a - b) as f64 },
        "hash" => |a, b| ((a * 31 + b * 17) % 5 - 2) as f64,
        "parity" => |a, b| if (a ^ b) & 1 == 1 { -1.0 } else { 1.0 },
        "scaled" => |a, b| (a - b) as f64 * 0.001,
        other => panic!("no comparator {other}"),
    }
}

fn fnv1a(indices: &[usize]) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for &i in indices {
        for byte in [i & 0xff, (i >> 8) & 0xff] {
            h ^= byte as u32;
            h = h.wrapping_mul(0x0100_0193);
        }
    }
    h
}

#[test]
fn sorts_as_v8_does_whatever_the_comparator_says() {
    let rows: Vec<(String, String, usize, u32, u32)> =
        serde_json::from_str(include_str!("sort_v8.json")).expect("the recording parses");
    assert_eq!(rows.len(), 707);
    let mut wrong = Vec::new();
    for (pattern_name, comparator_name, size, seed, want) in &rows {
        let values = pattern(pattern_name, *seed, *size);
        let cmp = comparator(comparator_name);
        let mut items: Vec<(i64, usize)> = values.iter().copied().zip(0..).collect();
        sort_by(&mut items, |a, b| cmp(a.0, b.0));
        let order: Vec<usize> = items.iter().map(|e| e.1).collect();
        if fnv1a(&order) != *want {
            wrong.push(format!("{pattern_name}/{comparator_name}/{size}"));
        }
    }
    assert!(wrong.is_empty(), "{} of {} differ: {:?}", wrong.len(), rows.len(), &wrong[..wrong.len().min(12)]);
}

#[test]
fn undefined_is_never_compared_and_goes_last() {
    use latch_value::Value;
    use latch_value::sort::sort_values_by;
    let mut v = vec![Value::Num(3.0), Value::Undefined, Value::Num(1.0), Value::Undefined, Value::Num(2.0)];
    sort_values_by(&mut v, |a, b| match (a, b) {
        (Value::Num(a), Value::Num(b)) => a - b,
        _ => panic!("compared undefined"),
    });
    assert_eq!(v, vec![Value::Num(1.0), Value::Num(2.0), Value::Num(3.0), Value::Undefined, Value::Undefined]);
}
