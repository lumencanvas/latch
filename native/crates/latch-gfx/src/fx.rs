//! `runImageFx` (`registry/visual/shared.ts`) and the uniform coercions it uses
//! (`services/visual/fxUniforms.ts`): a preset's stages rendered on the node's source, or with none
//! for a generator, through the host's renderer ([`latch_core::gfx::Gfx`]).

use crate::presets::{Preset, UniformDefinition};
use latch_core::gfx::{Gfx, Shader, Uniform, UniformValue, render_id_owned};
use latch_core::net::Net;
use latch_core::shared::Shared;
use latch_core::{Ctx, Outputs};
use latch_value::number::{js_max, js_min, js_round, js_trim, to_number};
use latch_value::{Map, UNDEFINED, Value, strict_eq};
use std::collections::HashMap;

/// `DEFAULT_COLOR_COUNT`.
const DEFAULT_COLOR_COUNT: f64 = 8.0;

pub(crate) const UNSUPPORTED: &str = "Unsupported source. Connect a texture or video feed.";

/// `x || 0`.
fn or_zero(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() { 0.0 } else { x }
}

/// `truthy` in fxUniforms.ts: `true`, `'true'`, or a number above 0.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n > 0.0,
        Value::Str(s) => s == "true",
        _ => false,
    }
}

/// `selectIndex(u, raw)`: a finite number clamped to the options, else the option whose value is
/// `raw`, else the default's, else 0.
fn select_index(u: &UniformDefinition, raw: &Value) -> f64 {
    let last = u.options.len() as f64 - 1.0;
    if let Value::Num(n) = raw
        && n.is_finite()
    {
        return js_max(0.0, js_min(last, js_round(*n)));
    }
    if let Some(i) = u.options.iter().position(|o| strict_eq(o, raw)) {
        return i as f64;
    }
    u.options.iter().position(|o| strict_eq(o, &u.default)).map_or(0.0, |d| d as f64)
}

/// `parseColor(raw)`: `#rgb`, `#rrggbb` or `[r, g, b]` (0–1), else none.
fn parse_color(raw: &Value) -> Option<[f64; 3]> {
    if let Value::Array(a) = raw
        && a.len() >= 3
    {
        return Some([0, 1, 2].map(|i| or_zero(to_number(&a[i]))));
    }
    let Value::Str(s) = raw else { return None };
    let h = js_trim(s);
    let h = h.strip_prefix('#').unwrap_or(h);
    // Doubled code unit by code unit when it's three long; anything not ASCII fails the test after.
    let h: String = if h.encode_utf16().count() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.into() };
    if h.len() != 6 || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let byte = |i: usize| f64::from(u8::from_str_radix(&h[i..i + 2], 16).expect("hex")) / 255.0;
    Some([byte(0), byte(2), byte(4)])
}

/// `colorList(raw)`.
fn color_list(raw: &Value) -> Vec<[f64; 3]> {
    match raw {
        Value::Array(a) => a.iter().filter_map(parse_color).collect(),
        _ => Vec::new(),
    }
}

/// `flatColors(colors, count)`: `count * 3` numbers, padded with the last colour.
fn flat_colors(colors: &[[f64; 3]], count: f64) -> Vec<f64> {
    let last = colors.last().copied().unwrap_or([0.0; 3]);
    let mut out = Vec::new();
    let mut i = 0usize;
    while (i as f64) < count {
        out.extend(colors.get(i).copied().unwrap_or(last));
        i += 1;
    }
    out
}

fn uniform(name: &str, ty: &'static str, value: UniformValue) -> Uniform {
    Uniform { name: name.to_owned(), ty, value }
}

/// `fxUniformValues(uniforms, read)`: each uniform's value this frame, `read(name) ?? default`
/// coerced to its type. Samplers are the executor's to bind.
pub fn fx_uniform_values(uniforms: &[UniformDefinition], read: impl Fn(&str) -> Value) -> Vec<Uniform> {
    let mut out = Vec::new();
    for u in uniforms {
        let read = read(&u.name);
        let raw = if read.is_nullish() { &u.default } else { &read };
        match u.ty.as_str() {
            "float" => out.push(uniform(&u.name, "float", UniformValue::Num(or_zero(to_number(raw))))),
            "int" => out.push(uniform(&u.name, "int", UniformValue::Num(or_zero(js_round(to_number(raw)))))),
            "select" => out.push(uniform(&u.name, "int", UniformValue::Num(select_index(u, raw)))),
            "bool" => out.push(uniform(&u.name, "bool", UniformValue::Bool(truthy(raw)))),
            "vec3" => {
                let c = parse_color(raw).or_else(|| parse_color(&u.default)).unwrap_or([0.0; 3]);
                out.push(uniform(&u.name, "vec3", UniformValue::Nums(c.to_vec())));
            }
            ty @ ("vec2" | "vec4") => {
                let (n, ty) = if ty == "vec2" { (2, "vec2") } else { (4, "vec4") };
                let arr: &[Value] = match (raw, &u.default) {
                    (Value::Array(a), _) | (_, Value::Array(a)) => a,
                    _ => &[],
                };
                let nums = (0..n).map(|i| or_zero(to_number(arr.get(i).unwrap_or(&UNDEFINED)))).collect();
                out.push(uniform(&u.name, ty, UniformValue::Nums(nums)));
            }
            "color[]" => {
                let count = u.count.unwrap_or(DEFAULT_COLOR_COUNT);
                let mut colors = color_list(raw);
                if colors.is_empty() {
                    colors = color_list(&u.default);
                }
                out.push(uniform(&u.name, "vec3[]", UniformValue::Nums(flat_colors(&colors, count))));
                let n = js_min(count, colors.len() as f64);
                out.push(uniform(&format!("{}_count", u.name), "int", UniformValue::Num(n)));
            }
            _ => {}
        }
    }
    out
}

/// `img?.videoWidth || img?.width || 512`.
pub(crate) fn or_512(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() { 512.0 } else { x }
}

/// What a node keeps: its compiled stages by render id (`compiledShaderMaterials`, which Stop
/// clears).
#[derive(Default)]
pub struct FxState {
    compiled: HashMap<String, Shader>,
}

impl FxState {
    /// Stop or delete: the stages' materials disposed.
    pub fn dispose(&mut self, gfx: Option<&mut dyn Gfx>) {
        let compiled = std::mem::take(&mut self.compiled);
        if let Some(g) = gfx {
            for s in compiled.into_values() {
                g.free(s);
            }
        }
    }
}

/// The visual GC (`gcVisualState`): an edit that removes nodes frees their render targets.
#[derive(Default)]
pub struct VisualGc;

impl Shared for VisualGc {
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        if let Some(g) = net.gfx() {
            g.gc_render_targets(&|id| render_id_owned(id, valid));
        }
    }
}

/// `runImageFx(ctx, preset)`, reading uniforms from `controls` (Color Map hands in its own).
pub fn run_image_fx(ctx: &mut Ctx<'_>, preset: &Preset, state: &mut FxState, controls: &Map) -> Outputs {
    ctx.shared::<VisualGc>();
    let inputs = ctx.inputs;
    let node_id = ctx.node_id;
    let total_time = ctx.total_time;
    // A generator's size; read only without a source, as `source?.w ?? …` does.
    let size = |id| {
        let n = ctx.num(id, 0.0);
        if n == 0.0 { None } else { Some(n) }
    };
    let (gen_w, gen_h) = if preset.generator { (size("width"), size("height")) } else { (None, None) };
    let mut gfx: Option<&mut dyn Gfx> = ctx.net().and_then(|n| n.gfx());
    let mut out = Outputs::new();

    let mut source: Option<(Value, f64, f64)> = None;
    if !preset.generator {
        let input = inputs.get("source").unwrap_or(&UNDEFINED);
        source = gfx.as_deref().and_then(|g| g.texture_size(input)).map(|(w, h)| (input.clone(), or_512(w), or_512(h)));
        if source.is_none() {
            out.insert("texture".into(), Value::Null);
            if input.truthy() {
                out.insert("_error".into(), UNSUPPORTED.into());
            }
            return out;
        }
    }
    let (width, height) = match &source {
        Some((_, w, h)) => (Some(*w), Some(*h)),
        None => (gen_w, gen_h),
    };

    if let Some(g) = gfx.as_deref_mut() {
        g.set_time(total_time);
    }
    // Control/port id === uniform name; a wired input overrides the control, then the default.
    let values = fx_uniform_values(&preset.uniforms, |name| match inputs.get(name) {
        Some(v) if !v.is_nullish() => v.clone(),
        _ => controls.get(name).cloned().unwrap_or(Value::Undefined),
    });

    let source_tex = source.map(|(t, _, _)| t);
    let mut previous = source_tex.clone();
    let n = preset.stages.len();
    for (i, stage) in preset.stages.iter().enumerate() {
        let key = if i == n - 1 { node_id.to_owned() } else { format!("{node_id}_p{i}") };
        let shader = match state.compiled.get(&key) {
            Some(s) => *s,
            None => {
                let compiled = match gfx.as_deref_mut() {
                    Some(g) => g.compile(&stage.code, &preset.defs),
                    None => Ok(Shader(0)),
                };
                match compiled {
                    Ok(s) => {
                        state.compiled.insert(key.clone(), s);
                        s
                    }
                    Err(e) => {
                        out.insert("texture".into(), Value::Null);
                        let msg = if preset.passes { format!("Pass {}: {e}", i + 1) } else { e };
                        out.insert("_error".into(), msg.into());
                        return out;
                    }
                }
            }
        };
        let scaled = |x: Option<f64>| x.map(|x| js_max(1.0, js_round(x * stage.scale)));
        let mut uniforms = values.clone();
        uniforms.push(uniform("iChannel0", "sampler2D", UniformValue::Texture(previous.take())));
        uniforms.push(uniform("iChannel1", "sampler2D", UniformValue::Texture(source_tex.clone())));
        previous = match gfx.as_deref_mut() {
            Some(g) => g.render(shader, &uniforms, &key, scaled(width), scaled(height)),
            None => None,
        };
    }
    out.insert("texture".into(), previous.unwrap_or(Value::Null));
    out.insert("_error".into(), Value::Null);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn def(ty: &str, default: Value) -> UniformDefinition {
        UniformDefinition {
            name: "u".into(),
            ty: ty.into(),
            default,
            options: Vec::new(),
            count: None,
            raw: Value::Undefined,
        }
    }

    #[test]
    fn colours_parse_as_the_app_parses_them() {
        assert_eq!(parse_color(&" #F00 ".into()), Some([1.0, 0.0, 0.0]));
        assert_eq!(parse_color(&"00ff00".into()), Some([0.0, 1.0, 0.0]));
        assert_eq!(parse_color(&"#12345".into()), None);
        assert_eq!(parse_color(&"#é1".into()), None);
        assert_eq!(parse_color(&"red".into()), None);
        let arr = Value::array(vec![Value::Num(0.5), Value::from("2"), Value::Num(f64::NAN)]);
        assert_eq!(parse_color(&arr), Some([0.5, 2.0, 0.0]));
        assert_eq!(parse_color(&Value::array(vec![Value::Num(1.0), Value::Num(2.0)])), None);
    }

    #[test]
    fn a_select_takes_a_clamped_number_an_option_or_the_default() {
        let mut u = def("select", "b".into());
        u.options = vec!["a".into(), "b".into(), "c".into()];
        let at = |raw: Value| select_index(&u, &raw);
        assert_eq!(at(Value::Num(7.0)), 2.0);
        assert!(at(Value::Num(-0.4)).is_sign_positive(), "Math.max(0, -0) is +0");
        assert_eq!(at("c".into()), 2.0);
        assert_eq!(at("z".into()), 1.0);
        assert_eq!(at(Value::Num(f64::INFINITY)), 1.0);
    }

    #[test]
    fn colour_lists_pad_with_the_last_and_count_what_they_hold() {
        let mut u = def("color[]", Value::array(vec!["#000".into()]));
        u.count = Some(2.5);
        let v = fx_uniform_values(&[u], |_| Value::array(vec!["#fff".into(), "junk".into()]));
        assert_eq!(v[0].value, UniformValue::Nums(vec![1.0; 9]));
        assert_eq!(v[1].name, "u_count");
        assert_eq!(v[1].value, UniformValue::Num(1.0));
    }
}
