//! The effect-shader nodes (`registry/visual/{blur,blend,color-correction,displacement,
//! transform-2d}`): each draws with an effect material every node of its kind shares
//! (`compileEffectShader`, [`latch_core::gfx::Effects`]), writing its uniforms onto it raw, as the
//! TypeScript does (`uniforms.u_x.value = …`); the renderer takes them as WebGL would.

use crate::fx::VisualGc;
use latch_core::gfx::{Gfx, Shader};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_round, to_js_string, to_number};
use latch_value::object::inherited;
use latch_value::{Map, Value};
use std::sync::LazyLock;

/// The effect sources by key (`native/defs/effects.json`, from `registry/visual/shared.ts`).
static SOURCES: LazyLock<Vec<(String, String)>> = LazyLock::new(|| {
    let list: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../../../defs/effects.json")).expect("effects.json parses");
    list.iter()
        .map(|e| (e["key"].as_str().expect("key").to_owned(), e["code"].as_str().expect("code").to_owned()))
        .collect()
});

/// The source of effect `key`.
pub fn source_of(key: &str) -> &'static str {
    SOURCES.iter().find(|(k, _)| k == key).map(|(_, c)| c.as_str()).unwrap_or_else(|| panic!("no effect '{key}'"))
}

/// Every effect, by key.
pub fn all() -> impl Iterator<Item = (&'static str, &'static str)> {
    SOURCES.iter().map(|(k, c)| (k.as_str(), c.as_str()))
}

/// `resolveEffectSource(key, …)`: a texture and its size (`image.width || 512`), a camera's drawn
/// on the key's canvas first ([`latch_core::gfx::effect_source`]), or `None` for anything else (no
/// bare canvas or video reaches a native node).
fn source(gfx: Option<&mut (dyn Gfx + '_)>, key: &str, input: &Value) -> Option<(Value, f64, f64)> {
    latch_core::gfx::effect_source(gfx?, key, input)
}

/// `(ctx.inputs.get(id) as T) ?? (ctx.controls.get(id) as T) ?? fallback`: raw.
fn raw(inputs: &Map, controls: &Map, id: &str, fallback: f64) -> Value {
    [inputs.get(id), controls.get(id)]
        .into_iter()
        .flatten()
        .find(|v| !v.is_nullish())
        .cloned()
        .unwrap_or(Value::Num(fallback))
}

/// `(ctx.controls.get(id) as T) ?? fallback`: raw.
fn control_or(controls: &Map, id: &str, fallback: f64) -> Value {
    controls.get(id).filter(|v| !v.is_nullish()).cloned().unwrap_or(Value::Num(fallback))
}

/// `(ctx.controls.get(id) as string) ?? fallback`, then `map[that] ?? missing` as the int WebGL
/// takes: an own key's number, an inherited one (`toString`, `__proto__`: a function or an object)
/// NaN, so 0.
fn lookup(controls: &Map, id: &str, fallback: &str, map: &[(&str, f64)], missing: f64) -> Value {
    let key = match controls.get(id) {
        Some(v) if !v.is_nullish() => to_js_string(v),
        _ => fallback.to_owned(),
    };
    Value::Num(match map.iter().find(|(k, _)| *k == key) {
        Some((_, n)) => *n,
        None if inherited(&key).is_some() => 0.0,
        None => missing,
    })
}

fn texture_only(v: Option<Value>) -> Outputs {
    let mut out = Outputs::new();
    out.insert("texture".into(), v.unwrap_or(Value::Null));
    out
}

fn failed(e: String) -> Outputs {
    let mut out = texture_only(None);
    out.insert("_error".into(), e.into());
    out
}

/// `getEffectShader(key) ?? compileEffectShader(SOURCE, key)`; a host without a renderer draws
/// nothing (see [`latch_core::gfx`]).
fn material(gfx: &mut Option<&mut dyn Gfx>, key: &str) -> Option<Result<Shader, String>> {
    gfx.as_deref_mut().map(|g| g.effect(key, source_of(key)))
}

/// `uniforms[name].value = …` (or `.value.set(…)`), as it throws.
fn set(g: &mut dyn Gfx, s: Shader, name: &str, v: &[Value]) -> Result<(), NodeError> {
    g.set_uniform(s, name, v).map_err(NodeError::new)
}

#[derive(Default)]
pub struct Blur;

impl Node for Blur {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let (inputs, controls, id) = (ctx.inputs, ctx.controls, ctx.node_id.to_owned());
        let mut gfx = ctx.net().and_then(|n| n.gfx());
        let src = source(gfx.as_deref_mut(), &id, inputs.get("texture").unwrap_or(&Value::Undefined));
        let radius = raw(inputs, controls, "radius", 1.0);
        // Number(passes ?? 2), finite or 2, rounded, held to 1..10.
        let raw_passes = to_number(&control_or(controls, "passes", 2.0));
        let passes = js_round(if raw_passes.is_finite() { raw_passes } else { 2.0 }).clamp(1.0, 10.0) as u32;
        let Some((texture, w, h)) = src else { return Ok(texture_only(None)) };
        let s = match material(&mut gfx, "_blur") {
            Some(Ok(s)) => s,
            Some(Err(e)) => return Ok(failed(e)),
            None => return Ok(texture_only(None)),
        };
        let g = gfx.expect("a material means a renderer");
        set(g, s, "u_resolution", &[Value::Num(w), Value::Num(h)])?;
        set(g, s, "u_radius", &[radius])?;
        // Ping-pong: H reads the source into `${id}_h`, V reads that into `id`.
        let mut from = texture;
        let mut result = None;
        for _ in 0..passes {
            set(g, s, "u_texture", &[from.clone()])?;
            set(g, s, "u_direction", &[Value::Num(0.0)])?;
            let Some(horizontal) = g.render(s, &[], &format!("{id}_h"), None, None) else {
                result = None;
                break;
            };
            set(g, s, "u_texture", &[horizontal])?;
            set(g, s, "u_direction", &[Value::Num(1.0)])?;
            result = g.render(s, &[], &id, None, None);
            from = result.clone().unwrap_or(Value::Null);
        }
        Ok(texture_only(result))
    }
}

const BLEND_MODES: &[(&str, f64)] = &[
    ("normal", 0.0),
    ("add", 1.0),
    ("multiply", 2.0),
    ("screen", 3.0),
    ("overlay", 4.0),
    ("difference", 5.0),
    ("subtract", 6.0),
    ("lighten", 7.0),
    ("darken", 8.0),
    ("soft-light", 9.0),
    ("hard-light", 10.0),
    ("color-dodge", 11.0),
    ("color-burn", 12.0),
    ("over", 13.0),
];

#[derive(Default)]
pub struct Blend;

impl Node for Blend {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let (inputs, controls, id) = (ctx.inputs, ctx.controls, ctx.node_id.to_owned());
        let mut gfx = ctx.net().and_then(|n| n.gfx());
        let wired = |port: &str| inputs.get(port).filter(|v| v.truthy());
        let a = wired("a").and_then(|v| source(gfx.as_deref_mut(), &id, v));
        let b = wired("b").and_then(|v| source(gfx.as_deref_mut(), &format!("{id}::b"), v));
        let mix = raw(inputs, controls, "mix", 0.5);
        let mode = lookup(controls, "mode", "normal", BLEND_MODES, 0.0);
        let (a, b) = match (a, b) {
            (None, None) => return Ok(texture_only(None)),
            // One side only passes through: the shared material would keep another node's other side.
            (Some((t, _, _)), None) | (None, Some((t, _, _))) => return Ok(texture_only(Some(t))),
            (Some(a), Some(b)) => (a, b),
        };
        let s = match material(&mut gfx, "_blend") {
            Some(Ok(s)) => s,
            Some(Err(e)) => return Ok(failed(e)),
            None => return Ok(texture_only(None)),
        };
        let g = gfx.expect("a material means a renderer");
        set(g, s, "u_mix", &[mix])?;
        set(g, s, "u_mode", &[mode])?;
        set(g, s, "u_texture0", &[a.0])?;
        set(g, s, "u_texture1", &[b.0])?;
        // At A's size: the shader has no u_texture to take one from.
        Ok(texture_only(g.render(s, &[], &id, Some(a.1), Some(a.2))))
    }
}

#[derive(Default)]
pub struct ColorCorrection;

impl Node for ColorCorrection {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let (inputs, controls, id) = (ctx.inputs, ctx.controls, ctx.node_id.to_owned());
        let mut gfx = ctx.net().and_then(|n| n.gfx());
        let src = source(gfx.as_deref_mut(), &id, inputs.get("texture").unwrap_or(&Value::Undefined));
        let brightness = raw(inputs, controls, "brightness", 0.0);
        let contrast = raw(inputs, controls, "contrast", 1.0);
        let saturation = raw(inputs, controls, "saturation", 1.0);
        // A wired hue is in turns already (a finite number); the slider is degrees.
        let hue = match inputs.get("hue") {
            Some(Value::Num(n)) if n.is_finite() => *n,
            _ => to_number(&control_or(controls, "hue", 0.0)) / 360.0,
        };
        let gamma = raw(inputs, controls, "gamma", 1.0);
        let Some((texture, _, _)) = src else { return Ok(texture_only(None)) };
        let s = match material(&mut gfx, "_color_correct") {
            Some(Ok(s)) => s,
            Some(Err(e)) => return Ok(failed(e)),
            None => return Ok(texture_only(None)),
        };
        let g = gfx.expect("a material means a renderer");
        set(g, s, "u_texture", &[texture])?;
        set(g, s, "u_brightness", &[brightness])?;
        set(g, s, "u_contrast", &[contrast])?;
        set(g, s, "u_saturation", &[saturation])?;
        set(g, s, "u_hue", &[Value::Num(hue)])?;
        set(g, s, "u_gamma", &[gamma])?;
        Ok(texture_only(g.render(s, &[], &id, None, None)))
    }
}

const CHANNELS: &[(&str, f64)] = &[("r", 0.0), ("g", 1.0), ("b", 2.0), ("rg", 3.0), ("rgb", 4.0)];

#[derive(Default)]
pub struct Displacement;

impl Node for Displacement {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let (inputs, controls, id) = (ctx.inputs, ctx.controls, ctx.node_id.to_owned());
        let mut gfx = ctx.net().and_then(|n| n.gfx());
        let src = source(gfx.as_deref_mut(), &id, inputs.get("texture").unwrap_or(&Value::Undefined));
        let map = match inputs.get("displacement") {
            Some(v) if v.truthy() => source(gfx.as_deref_mut(), &format!("{id}::disp"), v),
            _ => None,
        };
        let strength = raw(inputs, controls, "strength", 0.1);
        let channel = lookup(controls, "channel", "rg", CHANNELS, 3.0);
        let Some((texture, _, _)) = src else { return Ok(texture_only(None)) };
        let Some((map, _, _)) = map else { return Ok(texture_only(Some(texture))) };
        let s = match material(&mut gfx, "_displacement") {
            Some(Ok(s)) => s,
            Some(Err(e)) => return Ok(failed(e)),
            None => return Ok(texture_only(None)),
        };
        let g = gfx.expect("a material means a renderer");
        set(g, s, "u_texture", &[texture])?;
        set(g, s, "u_displacement", &[map])?;
        set(g, s, "u_strength", &[strength])?;
        set(g, s, "u_channel", &[channel])?;
        Ok(texture_only(g.render(s, &[], &id, None, None)))
    }
}

#[derive(Default)]
pub struct Transform2d;

impl Node for Transform2d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let (inputs, controls, id) = (ctx.inputs, ctx.controls, ctx.node_id.to_owned());
        let mut gfx = ctx.net().and_then(|n| n.gfx());
        let src = source(gfx.as_deref_mut(), &id, inputs.get("texture").unwrap_or(&Value::Undefined));
        let tx = raw(inputs, controls, "translateX", 0.0);
        let ty = raw(inputs, controls, "translateY", 0.0);
        let rotate = raw(inputs, controls, "rotate", 0.0);
        let sx = raw(inputs, controls, "scaleX", 1.0);
        let sy = raw(inputs, controls, "scaleY", 1.0);
        let px = control_or(controls, "pivotX", 0.5);
        let py = control_or(controls, "pivotY", 0.5);
        let Some((texture, _, _)) = src else { return Ok(texture_only(None)) };
        let s = match material(&mut gfx, "_transform2d") {
            Some(Ok(s)) => s,
            Some(Err(e)) => return Ok(failed(e)),
            None => return Ok(texture_only(None)),
        };
        // (rotate * Math.PI) / 180
        let radians = to_number(&rotate) * std::f64::consts::PI / 180.0;
        let g = gfx.expect("a material means a renderer");
        set(g, s, "u_texture", &[texture])?;
        set(g, s, "u_translate", &[tx, ty])?;
        set(g, s, "u_rotate", &[Value::Num(radians)])?;
        set(g, s, "u_scale", &[sx, sy])?;
        set(g, s, "u_pivot", &[px, py])?;
        Ok(texture_only(g.render(s, &[], &id, None, None)))
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<Blur>("blur"),
    Ported::new::<Blend>("blend"),
    Ported::new::<ColorCorrection>("color-correction"),
    Ported::new::<Displacement>("displacement"),
    Ported::new::<Transform2d>("transform-2d"),
];
