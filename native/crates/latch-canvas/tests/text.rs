//! Text against Chrome: `native/defs/canvas-text.json`, recorded by `tests/chrome/canvasText.ts` in
//! the app.

use latch_canvas::font::Font;
use serde_json::Value as J;
use std::path::Path;

fn table() -> J {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../defs/canvas-text.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// Font strings Chrome takes that native doesn't, each with why.
const KNOWN: &[(&str, &str)] = &[("12vw serif", "a viewport's unit"), ("calc(10px + 2px) serif", "maths")];

#[test]
fn fonts_read_as_chrome_reads_them() {
    let t = table();
    let (mut exact, mut wrong, mut known) = (0, Vec::new(), Vec::new());
    for case in t["fonts"].as_array().unwrap() {
        let s = case["font"].as_str().unwrap();
        let (taken, read) = (case["taken"].as_bool().unwrap(), case["read"].as_str().unwrap());
        let ours = Font::parse(s);
        if let Some((_, why)) = KNOWN.iter().find(|(k, _)| *k == s) {
            if ours.is_none() && taken {
                known.push(format!("{s:?} ({why})"));
            } else {
                wrong.push(format!(
                    "{s:?} is known not to be ported ({why}), but now reads {ours:?}: take it off KNOWN"
                ));
            }
            continue;
        }
        match (ours, taken) {
            (None, false) => exact += 1,
            (Some(f), true) if f.to_css() == read => exact += 1,
            (Some(f), true) => wrong.push(format!("{s:?}: Chrome reads {read:?}, native {:?}", f.to_css())),
            (Some(f), false) => wrong.push(format!("{s:?}: Chrome refuses it, native reads {:?}", f.to_css())),
            (None, true) => wrong.push(format!("{s:?}: Chrome reads {read:?}, native refuses it")),
        }
    }
    println!("{exact} font strings read as Chrome reads them, {} known: {}", known.len(), known.join(", "));
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
