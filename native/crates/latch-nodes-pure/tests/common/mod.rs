//! Shared by the replay tests.

use latch_value::Value;
use std::path::PathBuf;

/// The vectors directory: `$LATCH_VECTORS`, else `native/vectors`. `None` (the replay is skipped)
/// when it doesn't exist, unless `LATCH_VECTORS_REQUIRED` is set, as CI does.
pub fn vectors_dir() -> Option<PathBuf> {
    let dir = std::env::var_os("LATCH_VECTORS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors"));
    if dir.is_dir() {
        return Some(dir);
    }
    if std::env::var_os("LATCH_VECTORS_REQUIRED").is_some() {
        panic!("no vectors at {}: run `LATCH_VECTORS={0} npm run test:unit` first", dir.display());
    }
    eprintln!("skipped: no vectors at {} (LATCH_VECTORS=<dir> npm run test:unit writes them)", dir.display());
    None
}

pub enum Cmp {
    Exact,
    /// Numbers within the node's ulp allowance; the largest distance seen.
    Ulps(u64),
    Diff,
}

/// Distance in ulps between two finite numbers of the same sign; `None` otherwise.
fn ulp_distance(a: f64, b: f64) -> Option<u64> {
    if !a.is_finite() || !b.is_finite() || a.is_sign_negative() != b.is_sign_negative() {
        return None;
    }
    Some((a.to_bits() as i64 - b.to_bits() as i64).unsigned_abs())
}

/// Compare an expected (TypeScript) value with a native one. Numbers must match bit for bit (any
/// NaN equals any NaN; -0 is not 0) unless `ulps` allows a distance.
pub fn compare(expected: &Value, got: &Value, ulps: u64) -> Cmp {
    match (expected, got) {
        (Value::Num(x), Value::Num(y)) => {
            if x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan()) {
                Cmp::Exact
            } else {
                match ulp_distance(*x, *y) {
                    Some(d) if d <= ulps => Cmp::Ulps(d),
                    _ => Cmp::Diff,
                }
            }
        }
        (Value::Array(xs), Value::Array(ys)) => {
            if xs.len() != ys.len() {
                return Cmp::Diff;
            }
            merge(xs.iter().zip(ys).map(|(x, y)| compare(x, y, ulps)))
        }
        (Value::Object(xs), Value::Object(ys)) => {
            // Ordered: key order shows in JSON.stringify and in iteration.
            if xs.len() != ys.len() || xs.keys().zip(ys.keys()).any(|(a, b)| a != b) {
                return Cmp::Diff;
            }
            merge(xs.values().zip(ys.values()).map(|(x, y)| compare(x, y, ulps)))
        }
        (a, b) => {
            if a == b {
                Cmp::Exact
            } else {
                Cmp::Diff
            }
        }
    }
}

pub fn merge(results: impl Iterator<Item = Cmp>) -> Cmp {
    let mut out = Cmp::Exact;
    for r in results {
        out = match (out, r) {
            (Cmp::Diff, _) | (_, Cmp::Diff) => return Cmp::Diff,
            (Cmp::Ulps(a), Cmp::Ulps(b)) => Cmp::Ulps(a.max(b)),
            (Cmp::Ulps(a), Cmp::Exact) | (Cmp::Exact, Cmp::Ulps(a)) => Cmp::Ulps(a),
            (Cmp::Exact, Cmp::Exact) => Cmp::Exact,
        };
    }
    out
}
