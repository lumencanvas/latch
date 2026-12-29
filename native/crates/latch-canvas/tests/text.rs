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

/// How far the ink's box may be from Chrome's: Chrome reaches it through Core Text's variable
/// outlines and single floats in an order native doesn't replay (`text`'s doc).
const INK: f64 = 1.0 / 4096.0;

/// `measureText` against Chrome's, case by case: the table was measured on macOS, in its fonts.
#[test]
fn text_measures_as_chrome_measures_it() {
    use latch_canvas::{Fonts, NoImages, Surface, TextMetrics};
    use latch_core::canvas::{Op, Prop};

    let t = table();
    if !cfg!(target_os = "macos") {
        println!("skipped: canvas-text.json was measured on {}, in its fonts", t["os"]);
        return;
    }
    let mut fonts = Fonts::system();
    type Field = (&'static str, fn(&TextMetrics) -> f64);
    let fields: [Field; 10] = [
        ("width", |m| m.width),
        ("actualBoundingBoxLeft", |m| m.actual_bounding_box_left),
        ("actualBoundingBoxRight", |m| m.actual_bounding_box_right),
        ("actualBoundingBoxAscent", |m| m.actual_bounding_box_ascent),
        ("actualBoundingBoxDescent", |m| m.actual_bounding_box_descent),
        ("fontBoundingBoxAscent", |m| m.font_bounding_box_ascent),
        ("fontBoundingBoxDescent", |m| m.font_bounding_box_descent),
        ("hangingBaseline", |m| m.hanging_baseline),
        ("alphabeticBaseline", |m| m.alphabetic_baseline),
        ("ideographicBaseline", |m| m.ideographic_baseline),
    ];
    let (mut exact, mut wrong) = (0, Vec::new());
    for case in t["cases"].as_array().unwrap() {
        let mut s = Surface::new(10, 10);
        let set = |p: Prop, k: &str| case[k].as_str().map(|v| Op::Set(p, v.into()));
        for op in [set(Prop::Font, "font"), set(Prop::TextBaseline, "baseline"), set(Prop::TextAlign, "align")]
            .into_iter()
            .flatten()
        {
            s.apply(&op, &mut NoImages, &mut fonts);
        }
        let text = case["text"].as_str().unwrap();
        let m = s.measure(text, &mut fonts);
        let off: Vec<String> = fields
            .iter()
            .filter_map(|(name, get)| {
                let chrome = case["metrics"][name].as_f64()?;
                let ours = get(&m);
                // The ink's box within `INK`; the rest exactly.
                let within = if name.starts_with("actual") { INK } else { 0.0 };
                ((ours - chrome).abs() > within).then(|| format!("{name} {ours} (Chrome {chrome})"))
            })
            .collect();
        if off.is_empty() {
            exact += 1;
        } else {
            wrong.push(format!(
                "{:?} in {:?} {} {}: {}",
                text,
                case["font"].as_str().unwrap(),
                case["baseline"],
                case["align"],
                off.join(", ")
            ));
        }
    }
    println!("{exact} measures as Chrome's");
    assert!(wrong.is_empty(), "{} of {} differ:\n{}", wrong.len(), exact + wrong.len(), wrong.join("\n"));
}
