//! HTML Select against Chrome: every case in `native/defs/html-select.json` (recorded in Chrome by
//! `tests/chrome/htmlSelect.ts`) through `select_html`, which must return what Chrome did, except
//! for the differences listed in [`KNOWN`].

use latch_html::select_html;
use serde_json::Value;

/// Cases native answers differently, by selector (and page, where the selector alone would cover
/// more), with why.
const KNOWN: &[(&str, Option<&str>, &str)] = &[
    // Constraint validation isn't ported: native says so instead of matching (select.rs).
    ("input:valid", None, "constraint validation"),
    (":invalid", None, "constraint validation"),
    (":out-of-range", None, "constraint validation"),
    // Chrome drops an `s`-flagged attribute selector from a forgiving list; native rejects the
    // whole list (the crate reads the flag, which Chrome doesn't know).
    (r#":is([a="b" s], p)"#, None, "`s` flag inside :is()"),
    // Chrome 150 nests a button started inside a button; html5ever closes the first, as the
    // HTML standard says (no change to the standard found as of 2026-12-16).
    ("button", Some("<button><button>x</button></button>"), "nested buttons"),
];

#[test]
fn every_case_matches_chrome() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../defs/html-select.json");
    let table: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("the table")).expect("JSON");
    let cases = table["cases"].as_array().expect("cases");
    let mut differ = Vec::new();
    let mut known = 0;
    let mut hit = vec![false; KNOWN.len()];
    for c in cases {
        let s = |k: &str| c[k].as_str().expect("a string");
        let (html, selector, attribute) = (s("html"), s("selector"), s("attribute"));
        let want = match c["error"].as_str() {
            Some(e) => Err(e.to_owned()),
            None => Ok(c["value"]
                .as_array()
                .expect("values")
                .iter()
                .map(|v| v.as_str().expect("a string").to_owned())
                .collect()),
        };
        let got = select_html(html, selector, attribute);
        if got == want {
            continue;
        }
        if let Some(i) = KNOWN.iter().position(|(k, page, _)| *k == selector && page.is_none_or(|p| p == html)) {
            hit[i] = true;
            known += 1;
            continue;
        }
        let short: String = html.chars().take(80).collect();
        differ.push(format!("{short:?} {selector:?} {attribute:?}\n    want {want:?}\n    got  {got:?}"));
    }
    println!("{} cases from {}: {} differ, {known} known", cases.len(), table["chrome"], differ.len());
    assert!(differ.is_empty(), "{} of {} differ:\n{}", differ.len(), cases.len(), differ.join("\n"));
    let stale: Vec<_> = KNOWN.iter().zip(hit).filter(|(_, h)| !h).map(|(k, _)| k).collect();
    assert!(stale.is_empty(), "listed as known but no longer different: {stale:?}");
}
