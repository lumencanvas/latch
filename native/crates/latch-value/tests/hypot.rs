//! `js_hypot` against V8's `Math.hypot` (recorded in Node: tests/hypot_v8.json holds each pair
//! and its answer as the bits of a double), bit for bit.

use latch_value::number::js_hypot;

#[test]
fn hypot_matches_v8_bit_for_bit() {
    let text = include_str!("hypot_v8.json");
    let rows: Vec<[String; 3]> = serde_json::from_str(text).expect("the recording parses");
    let bits = |h: &str| f64::from_bits(u64::from_str_radix(h, 16).expect("hex"));
    let mut wrong = Vec::new();
    for [a, b, want] in &rows {
        let (a, b, want) = (bits(a), bits(b), bits(want));
        let got = js_hypot(&[a, b]);
        if got.to_bits() != want.to_bits() && !(got.is_nan() && want.is_nan()) {
            wrong.push((a, b, got, want));
        }
    }
    assert!(rows.len() > 2000);
    assert!(wrong.is_empty(), "{} differ, first {:?}", wrong.len(), wrong.first());
    // libm's own hypot differs from V8's on some of them: the reason for the port.
    // libm on purpose: the test shows it differs, so the port can't use it.
    #[allow(clippy::disallowed_methods)]
    let libm = rows.iter().filter(|[a, b, w]| bits(a).hypot(bits(b)).to_bits() != bits(w).to_bits()).count();
    eprintln!("libm hypot differs from V8 on {libm} of {}", rows.len());
}
