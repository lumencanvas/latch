//! The renderer's pixels against Chrome's (docs/agents/plans/N4_GRAPHICS_2026-12.md §2): every
//! preset stage, rendered natively from the picture the browser rendered from, with the uniform
//! values it used, diffed per channel. `tests/pixels/chrome.ts` writes the browser's half;
//! `LATCH_PIXELS` names its directory. Needs a GPU; skipped (said so) without `LATCH_PIXELS`.

#![cfg(feature = "gpu")]

use latch_core::gfx::{Gfx, Uniform, UniformValue};
use latch_gfx::gpu::Renderer;
use latch_gfx::presets;
use serde_json::Value as J;
use std::{fs, path::PathBuf};

/// Within 1/255 per channel everywhere, except these: their `fract(sin(x) * 43758.5)` hash differs
/// between ANGLE and Metal (§2), so they're held only to a mean.
const HASHED: &[&str] = &["film-grain.0", "watercolor.0"];

fn value(v: &J) -> Option<UniformValue> {
    match v {
        J::Number(n) => Some(UniformValue::Num(n.as_f64()?)),
        J::Bool(b) => Some(UniformValue::Bool(*b)),
        J::Array(a) => Some(UniformValue::Nums(a.iter().filter_map(J::as_f64).collect())),
        _ => None,
    }
}

#[test]
fn every_preset_stage_matches_chrome() {
    let Some(dir) = std::env::var_os("LATCH_PIXELS").map(PathBuf::from) else {
        eprintln!("LATCH_PIXELS unset: the pixel check skipped (tests/pixels/chrome.ts writes it)");
        return;
    };
    let meta: J = serde_json::from_slice(&fs::read(dir.join("meta.json")).expect("meta.json")).unwrap();
    let (w, h) = (meta["width"].as_u64().unwrap() as u32, meta["height"].as_u64().unwrap() as u32);
    let input = fs::read(dir.join("input.rgba")).expect("input.rgba");
    let mut r = Renderer::default();
    let src = r.upload("picture", w, h, &input);
    assert!(r.read(&src).is_some(), "no GPU adapter");

    let mut rows = Vec::new();
    let mut failed = Vec::new();
    let mut n = 0;
    for p in presets::all() {
        for (i, stage) in p.stages.iter().enumerate() {
            let name = format!("{}.{i}", p.id);
            let Ok(expected) = fs::read(dir.join(format!("{name}.rgba"))) else {
                failed.push(format!("{name}: not in {}", dir.display()));
                continue;
            };
            n += 1;
            let values: serde_json::Map<String, J> =
                serde_json::from_slice(&fs::read(dir.join(format!("{name}.json"))).unwrap()).unwrap();
            let shader = match r.compile(&stage.code, &p.defs) {
                Ok(s) => s,
                Err(e) => {
                    failed.push(format!("{name}: {e}"));
                    continue;
                }
            };
            let mut uniforms: Vec<Uniform> = values
                .iter()
                .filter_map(|(k, v)| Some(Uniform { name: k.clone(), ty: "float", value: value(v)? }))
                .collect();
            let samplers = ["iChannel0", "iChannel1", "iChannel2", "iChannel3"]
                .into_iter()
                .map(str::to_owned)
                .chain(p.defs.iter().filter(|d| d.ty == "sampler2D").map(|d| d.name.clone()));
            for s in samplers {
                uniforms.push(Uniform { name: s, ty: "sampler2D", value: UniformValue::Texture(Some(src.clone())) });
            }
            let out = r.render(shader, &uniforms, &format!("px_{name}"), Some(f64::from(w)), Some(f64::from(h)));
            let Some((_, _, got)) = out.and_then(|t| r.read(&t)) else {
                failed.push(format!("{name}: rendered nothing"));
                continue;
            };
            let (mut max, mut sum, mut over) = (0u8, 0u64, 0usize);
            for (a, b) in expected.iter().zip(&got) {
                let d = a.abs_diff(*b);
                max = max.max(d);
                sum += u64::from(d);
                over += usize::from(d > 1);
            }
            let mean = sum as f64 / expected.len() as f64;
            rows.push(format!("{name:32} max {max:3}  mean {mean:.3}  over 1/255 {over}"));
            let ok = if HASHED.contains(&name.as_str()) { mean < 0.5 } else { max <= 1 };
            if expected.len() != got.len() || !ok {
                failed.push(format!("{name}: max {max}, mean {mean:.3}, {over} channels over 1/255"));
            }
        }
    }
    eprintln!("{}", rows.join("\n"));
    assert!(n >= 48, "{n} stages");
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}
