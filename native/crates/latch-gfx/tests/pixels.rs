//! The renderer's pixels against Chrome's (docs/agents/plans/N4_GRAPHICS_2026-12.md §2): every
//! preset stage, rendered natively from the picture the browser rendered from, with the uniform
//! values it used, diffed per channel; then the effect materials, and Shader's cases (its own
//! code, compiled as the node compiled it), and the shaders nodes compile for themselves (Corner
//! Pin's, Pixel At's…) under their nodes' values. `tests/pixels/chrome.ts` writes the browser's half;
//! `LATCH_PIXELS` names its directory. Needs a GPU; skipped (said so) without `LATCH_PIXELS`.

#![cfg(feature = "gpu")]

use latch_core::gfx::{Gfx, Uniform, UniformDef, UniformValue};
use latch_gfx::gpu::Renderer;
use latch_gfx::{effects, presets};
use latch_value::Value;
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
    // The effect materials, each case as the browser set it.
    let src2 = r.upload("picture2", w, h, &fs::read(dir.join("input2.rgba")).expect("input2.rgba"));
    let mut cases: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter_map(|f| f.strip_prefix("effect.")?.strip_suffix(".json").map(str::to_owned))
        .collect();
    cases.sort();
    let mut effects_seen = 0;
    for case in cases {
        let name = format!("effect.{case}");
        let expected = fs::read(dir.join(format!("{name}.rgba"))).unwrap();
        let spec: J = serde_json::from_slice(&fs::read(dir.join(format!("{name}.json"))).unwrap()).unwrap();
        let key = spec["key"].as_str().unwrap();
        let shader = match r.effect(key, effects::source_of(key)) {
            Ok(s) => s,
            Err(e) => {
                failed.push(format!("{name}: {e}"));
                continue;
            }
        };
        for (u, v) in spec["uniforms"].as_object().unwrap() {
            let vals: Vec<Value> = match v {
                J::String(p) if p == "input" => vec![src.clone()],
                J::String(_) => vec![src2.clone()],
                J::Array(a) => a.iter().map(|x| Value::Num(x.as_f64().unwrap())).collect(),
                x => vec![Value::Num(x.as_f64().unwrap())],
            };
            r.set_uniform(shader, u, &vals).unwrap();
        }
        let out = r.render(shader, &[], &name, Some(f64::from(w)), Some(f64::from(h)));
        let Some((_, _, got)) = out.and_then(|t| r.read(&t)) else {
            failed.push(format!("{name}: rendered nothing"));
            continue;
        };
        effects_seen += 1;
        let (mut max, mut over) = (0u8, 0usize);
        for (a, b) in expected.iter().zip(&got) {
            max = max.max(a.abs_diff(*b));
            over += usize::from(a.abs_diff(*b) > 1);
        }
        rows.push(format!("{name:32} max {max:3}  over 1/255 {over}"));
        if expected.len() != got.len() || max > 1 {
            failed.push(format!("{name}: max {max}, {over} channels over 1/255"));
        }
    }
    // Shader's cases: the code it compiled, with the definitions it compiled with and the values
    // its material held, at its own size.
    let mut cases: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter_map(|f| f.strip_prefix("shader.")?.strip_suffix(".json").map(str::to_owned))
        .collect();
    cases.sort();
    let mut shaders_seen = 0;
    for case in cases {
        let name = format!("shader.{case}");
        let expected = fs::read(dir.join(format!("{name}.rgba"))).unwrap();
        let spec: J = serde_json::from_slice(&fs::read(dir.join(format!("{name}.json"))).unwrap()).unwrap();
        let defs: Vec<UniformDef> = spec["defs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| UniformDef {
                name: d["name"].as_str().unwrap().to_owned(),
                ty: d["type"].as_str().unwrap().to_owned(),
                default: latch_value::tagged::decode(&d["default"]).unwrap(),
                count: d["count"].as_f64(),
            })
            .collect();
        let code = spec["code"].as_str().unwrap();
        let shader = match r.compile_shader(code, spec["vertex"].as_str(), spec["shadertoy"] == true, &defs) {
            Ok(s) => s,
            Err(e) => {
                failed.push(format!("{name}: {e}"));
                continue;
            }
        };
        let mut uniforms: Vec<Uniform> = spec["values"]
            .as_object()
            .unwrap()
            .iter()
            .filter_map(|(k, v)| Some(Uniform { name: k.clone(), ty: "float", value: value(v)? }))
            .collect();
        for (s, picture) in spec["samplers"].as_object().unwrap() {
            let tex = if picture == "input" { src.clone() } else { src2.clone() };
            uniforms.push(Uniform { name: s.clone(), ty: "sampler2D", value: UniformValue::Texture(Some(tex)) });
        }
        let size = Some(512.0);
        let Some((_, _, got)) = r.render(shader, &uniforms, &name, size, size).and_then(|t| r.read(&t)) else {
            failed.push(format!("{name}: rendered nothing"));
            continue;
        };
        shaders_seen += 1;
        let (mut max, mut over) = (0u8, 0usize);
        for (a, b) in expected.iter().zip(&got) {
            max = max.max(a.abs_diff(*b));
            over += usize::from(a.abs_diff(*b) > 1);
        }
        rows.push(format!("{name:32} max {max:3}  over 1/255 {over}"));
        if expected.len() != got.len() || max > 1 {
            failed.push(format!("{name}: max {max}, {over} channels over 1/255"));
        }
    }
    // The nodes' own shaders, as `compileFxMaterial` compiles them, at the pictures' size.
    let mut cases: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter_map(|f| f.strip_prefix("node.")?.strip_suffix(".json").map(str::to_owned))
        .collect();
    cases.sort();
    let mut nodes_seen = 0;
    for case in cases {
        let name = format!("node.{case}");
        let expected = fs::read(dir.join(format!("{name}.rgba"))).unwrap();
        let spec: J = serde_json::from_slice(&fs::read(dir.join(format!("{name}.json"))).unwrap()).unwrap();
        let preset = presets::node_shader(spec["id"].as_str().unwrap()).expect("a node shader");
        let shader = match r.compile(&preset.stages.last().unwrap().code, &preset.defs) {
            Ok(s) => s,
            Err(e) => {
                failed.push(format!("{name}: {e}"));
                continue;
            }
        };
        let mut uniforms: Vec<Uniform> = spec["values"]
            .as_array()
            .unwrap()
            .iter()
            .map(|u| Uniform {
                name: u["name"].as_str().unwrap().to_owned(),
                ty: "float",
                value: value(&u["value"]).expect("a number value"),
            })
            .collect();
        uniforms.push(Uniform {
            name: "iChannel0".into(),
            ty: "sampler2D",
            value: UniformValue::Texture(Some(src.clone())),
        });
        let out = r.render(shader, &uniforms, &name, Some(f64::from(w)), Some(f64::from(h)));
        let Some((_, _, got)) = out.and_then(|t| r.read(&t)) else {
            failed.push(format!("{name}: rendered nothing"));
            continue;
        };
        nodes_seen += 1;
        let (mut max, mut over) = (0u8, 0usize);
        for (a, b) in expected.iter().zip(&got) {
            max = max.max(a.abs_diff(*b));
            over += usize::from(a.abs_diff(*b) > 1);
        }
        rows.push(format!("{name:32} max {max:3}  over 1/255 {over}"));
        if expected.len() != got.len() || max > 1 {
            failed.push(format!("{name}: max {max}, {over} channels over 1/255"));
        }
    }
    eprintln!("{}", rows.join("\n"));
    assert!(nodes_seen >= 6, "{nodes_seen} node shader cases");
    assert!(n >= 48, "{n} stages");
    assert!(shaders_seen >= 11, "{shaders_seen} shader cases");
    assert!(effects_seen >= 25, "{effects_seen} effect cases");
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}

/// Vertex code that doesn't compile, or doesn't hand on what the fragment stage reads, is an error
/// for the node to show, as in the app (where each of these is one too), and the next shader draws.
#[test]
fn a_vertex_shader_that_does_not_fit_is_an_error() {
    let mut r = Renderer::default();
    let blank = r.upload("blank", 1, 1, &[0, 0, 0, 255]);
    if r.read(&blank).is_none() {
        eprintln!("no GPU adapter: skipped");
        return;
    }
    let main = "void mainImage(out vec4 c, in vec2 f) { c = vec4(f, 0.0, 1.0); }";
    let reads = "varying vec3 a;\nvoid main() { gl_FragColor = vec4(a, 1.0); }";
    let mut refused = |fragment: &str, vertex: &str, says: &str| {
        let e = r.compile_shader(fragment, Some(vertex), false, &[]).expect_err(vertex);
        assert!(e.contains(says), "{vertex}: {e}");
    };
    refused(main, "void main() { gl_Position = vec4(position, 1.0); }", "no varying vUv");
    refused(main, "varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(positoin, 1.0); }", "Vertex shader: ");
    refused(main, "varying vec2 vUv;", "Vertex shader: ");
    refused(main, "void main() {", "ERROR");
    // One the two stages have by different types.
    refused(reads, "varying vec2 a;\nvoid main() { a = uv; gl_Position = vec4(position, 1.0); }", "ERROR");
    let fits = "varying vec3 a;\nvoid main() { a = vec3(uv, 1.0); gl_Position = vec4(position, 1.0); }";
    let shader = r.compile_shader(reads, Some(fits), false, &[]).unwrap();
    let drawn = r.render(shader, &[], "fits", Some(2.0), Some(2.0)).and_then(|t| r.read(&t)).unwrap();
    assert_eq!(&drawn.2[..4], [64, 64, 255, 255]);
}
