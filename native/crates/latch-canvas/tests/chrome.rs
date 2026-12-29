//! What Chrome's canvas does, recorded in Chrome (`tests/chrome/*.ts` in the app; the tables are
//! `native/defs/canvas-*.json`), checked case by case.

use latch_canvas::color;
use serde_json::Value as J;
use tiny_skia::{Paint, Pixmap, Rect, Transform};

/// Colours Chrome takes and native doesn't: CSS maths, `color-mix()` and relative colours, which
/// aren't ported (crate docs). The test fails when one of them starts being taken, so the list
/// can't go stale.
const KNOWN: &[&str] = &[
    "color-mix(in srgb, red, blue)",
    "rgb(from red r g b)",
    "rgb(calc(255),0,0)",
    "rgb(calc(100 + 155) 0 0)",
    "hsl(calc(60 * 2) 100% 50%)",
];

/// A fill with `c` on a fresh canvas, read back as `getImageData` reads it (unpremultiplied).
fn fill(c: color::Rgba) -> [u8; 4] {
    let mut px = Pixmap::new(4, 4).unwrap();
    let mut paint = Paint::default();
    paint.set_color(c.to_skia());
    px.fill_rect(Rect::from_xywh(0.0, 0.0, 4.0, 4.0).unwrap(), &paint, Transform::identity(), None);
    let p = px.pixel(1, 1).unwrap().demultiply();
    [p.red(), p.green(), p.blue(), p.alpha()]
}

/// Whether Chrome keeps the colour in 8 bits from the start (hex, keywords, `rgb()` of numbers), so
/// an opaque one must come out exact.
fn eight_bit(s: &str) -> bool {
    let s = s.to_ascii_lowercase();
    !s.contains('(') || (s.trim_start().starts_with("rgb") && !s.contains('%'))
}

#[test]
fn colours_read_and_draw_as_chrome_reads_and_draws_them() {
    let table: J = serde_json::from_str(include_str!("../../../defs/canvas-colors.json")).unwrap();
    let cases = table["cases"].as_array().unwrap();
    let (mut exact, mut within) = (0, 0);
    let mut wrong = Vec::new();
    for case in cases {
        let s = case["color"].as_str().unwrap();
        let taken = case["taken"].as_bool().unwrap();
        let native = color::parse(s);
        if KNOWN.contains(&s) {
            assert!(taken && native.is_none(), "{s:?} is in KNOWN but no longer differs");
            continue;
        }
        if native.is_some() != taken {
            wrong.push(format!(
                "{s:?}: Chrome {} it, native {}",
                if taken { "takes" } else { "refuses" },
                if taken { "refuses" } else { "takes" }
            ));
            continue;
        }
        let Some(c) = native else { continue };
        let chrome: Vec<u8> = case["pixel"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u8).collect();
        let ours = fill(c);
        let off = (0..4).map(|i| ours[i].abs_diff(chrome[i])).max().unwrap();
        let strict = eight_bit(s) && chrome[3] == 255;
        match off {
            0 => exact += 1,
            1 if !strict => within += 1,
            _ => wrong.push(format!("{s:?}: Chrome {chrome:?}, native {ours:?}")),
        }
    }
    println!(
        "{} colours from {}: {exact} exact, {within} within 1, {} wrong, {} known",
        cases.len(),
        table["chrome"],
        wrong.len(),
        KNOWN.len()
    );
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
