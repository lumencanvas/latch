//! Shader (`registry/visual/shader/node.ts`): the user's GLSL on the host's renderer, the uniforms
//! it declares its ports and controls, and the `ShaderPresets.ts` helpers it runs on them:
//! `parseUniformsFromCode`, `generateInputsFromUniforms`, `generateControlsFromUniforms`, and a
//! preset loaded into Code (the engine stores what the node's special outputs ask for).
//!
//! The parser runs the browser's own regular expressions (on `latch_value::regexp`, JavaScript's
//! semantics), so comments, case and line ends read as they do there.

use crate::fx::VisualGc;
use crate::presets::{self, Preset, UniformDefinition};
use latch_core::gfx::{Gfx, Shader, Uniform, UniformDef, UniformValue, texture_name};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::jsstr::{from_units, units};
use latch_value::number::{js_round, js_trim, parse_int, to_js_string, to_number};
use latch_value::object::get;
use latch_value::regexp::RegExp;
use latch_value::{Map, UNDEFINED, Value, strict_eq};
use std::sync::LazyLock;

/// Which preset's code is in Code, kept in the node's data (`PRESET_LOADED`).
const PRESET_LOADED: &str = "_presetLoaded";

fn re(pattern: &str, flags: &str) -> RegExp {
    RegExp::new(pattern, flags).unwrap_or_else(|e| panic!("{e}"))
}

static BLOCK_COMMENT: LazyLock<RegExp> = LazyLock::new(|| re(r"\/\*[\s\S]*?\*\/", "g"));
static LINE_COMMENT: LazyLock<RegExp> = LazyLock::new(|| re(r"\/\/.*$", "gm"));
/// `UNIFORM_REGEX`.
static UNIFORM: LazyLock<RegExp> = LazyLock::new(|| {
    re(
        r"uniform\s+(?:(?:lowp|mediump|highp)\s+)?(float|int|bool|vec2|vec3|vec4|ivec2|ivec3|ivec4|bvec2|bvec3|bvec4|mat2|mat3|mat4|sampler2D|samplerCube)\s+(\w+)(?:\s*\[\s*(\d+)\s*\])?\s*;",
        "gi",
    )
});
/// The label's steps, in order.
static LABEL: LazyLock<[(RegExp, &str); 5]> = LazyLock::new(|| {
    [
        (re("^u_", ""), ""),
        (re("_", "g"), " "),
        (re("([a-z])([A-Z])", "g"), "$1 $2"),
        (re(r"(\d+)", "g"), " $1"),
        (re(r"\s+", "g"), " "),
    ]
});
/// `generateControlsFromUniforms`'s colour test for a `vec3`.
static COLOUR: LazyLock<RegExp> = LazyLock::new(|| re(r"(?:^|_)colou?r(?:_|$|\d)", "i"));

/// `BUILT_IN_UNIFORMS`: declared, but not ports.
const BUILT_IN: &[&str] = &[
    "iTime",
    "iResolution",
    "iMouse",
    "iFrame",
    "iDate",
    "iTimeDelta",
    "iChannel0",
    "iChannel1",
    "iChannel2",
    "iChannel3",
    "iChannelTime",
    "iChannelResolution",
    "iSampleRate",
    "u_time",
    "u_resolution",
    "u_mouse",
    "u_frame",
    "u_texture",
    "u_texture0",
    "u_texture1",
    "u_texture2",
    "u_texture3",
];

/// A uniform the node reads and compiles with: one its code declares (`parseUniformsFromCode`),
/// or a preset's definition.
#[derive(Debug, Clone, PartialEq)]
pub struct Detected {
    pub name: String,
    pub ty: String,
    pub default: Value,
    /// `count`, as a definition holds it (a preset's colour list).
    pub count: Option<f64>,
    /// The definition, as the node outputs it (`_detectedUniforms`).
    pub raw: Value,
}

impl Detected {
    fn of(u: &UniformDefinition) -> Detected {
        Detected {
            name: u.name.clone(),
            ty: u.ty.clone(),
            default: u.default.clone(),
            count: u.count,
            raw: u.raw.clone(),
        }
    }

    fn def(&self) -> UniformDef {
        UniformDef { name: self.name.clone(), ty: self.ty.clone(), default: self.default.clone(), count: self.count }
    }
}

fn nums(ns: &[f64]) -> Value {
    Value::array(ns.iter().map(|n| Value::Num(*n)).collect())
}

fn object(pairs: Vec<(&str, Value)>) -> Value {
    Value::object(pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

/// The label `parseUniformsFromCode` makes of a name: `u_myParam2` → `My Param 2`.
fn label(name: &str) -> String {
    let mut s = name.to_owned();
    for (re, with) in LABEL.iter() {
        s = re.replace(&s, with);
    }
    let s = js_trim(&s);
    let mut chars = s.chars();
    match chars.next() {
        // `^.`: a name is word characters, so never a line end.
        Some(c) => c.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// `hasWord(word)`: `word` (lower case) as a snake_case word of `name` (then `_`, a digit or the
/// end), as a camelCase one, or the whole name.
fn has_word(name: &str, word: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let (n, w) = (lower.as_bytes(), word.as_bytes());
    let snake = (0..=n.len().saturating_sub(w.len())).any(|i| {
        let end = i + w.len();
        end <= n.len()
            && (i == 0 || n[i - 1] == b'_')
            && &n[i..end] == w
            && (end == n.len() || n[end] == b'_' || n[end].is_ascii_digit())
    });
    let camel: String = word[..1].to_ascii_uppercase() + &word[1..];
    snake || name.contains(&camel) || lower == word
}

/// `parseUniformsFromCode(code)`.
pub fn parse_uniforms_from_code(code: &str) -> Vec<Detected> {
    let clean = LINE_COMMENT.replace(&BLOCK_COMMENT.replace(code, ""), "");
    let su = units(&clean);
    let mut out: Vec<Detected> = Vec::new();
    // `seenNames`: a name is taken by its first declaration, even one of a type left out (a
    // matrix), so a later one under another type (an `#else` branch) isn't a uniform either.
    let mut seen: Vec<String> = Vec::new();
    let mut last = 0;
    while let Some(m) = UNIFORM.exec_at(&su, last) {
        last = m.end;
        let raw_type = m.group(&su, 1).unwrap_or_default().to_ascii_lowercase();
        let name = m.group(&su, 2).unwrap_or_default();
        if BUILT_IN.contains(&name.as_str()) || seen.contains(&name) {
            continue;
        }
        seen.push(name.clone());
        let ty = match raw_type.as_str() {
            "float" => "float",
            "int" | "bool" => "int",
            "vec2" | "ivec2" | "bvec2" => "vec2",
            "vec3" | "ivec3" | "bvec3" => "vec3",
            "vec4" | "ivec4" | "bvec4" => "vec4",
            "sampler2d" => "sampler2D",
            "samplercube" => "samplerCube",
            _ => continue,
        };
        let lower = name.to_ascii_lowercase();
        let w = |word: &str| has_word(&name, word);
        let is_color = w("color")
            || w("colour")
            || lower.contains("rgb")
            || lower.ends_with("col")
            || lower.starts_with("col_")
            || lower == "col";
        let is_scale = w("scale") || w("zoom");
        let is_speed = w("speed") || w("velocity");
        let is_angle = w("angle") || w("rotation") || w("rotate");
        let is_count = w("count") || w("number") || w("segments") || w("num");
        let is_size = w("size") || w("radius") || w("thickness") || w("width") || w("height");
        let is_offset = w("offset") || w("position");

        // The default, then min, max and step.
        let (default, range): (Value, Option<[f64; 3]>) = match ty {
            "float" => {
                // The app's literal for 2π, not τ.
                #[allow(clippy::approx_constant)]
                let angle = [0.0, 6.28318, 0.01];
                let (d, r) = if is_angle {
                    (0.0, angle)
                } else if is_scale {
                    (1.0, [0.1, 10.0, 0.1])
                } else if is_speed {
                    (1.0, [0.0, 5.0, 0.1])
                } else if is_count {
                    (5.0, [1.0, 20.0, 1.0])
                } else if is_size {
                    (0.1, [0.001, 1.0, 0.01])
                } else {
                    // An intensity (amount, strength) takes the same as any other float.
                    (0.5, [0.0, 1.0, 0.01])
                };
                (Value::Num(d), Some(r))
            }
            "int" => {
                if is_count {
                    (Value::Num(5.0), Some([1.0, 20.0, 1.0]))
                } else {
                    (Value::Num(0.0), Some([0.0, 10.0, 1.0]))
                }
            }
            "vec2" => (
                nums(if is_offset {
                    &[0.0, 0.0]
                } else if is_scale {
                    &[1.0, 1.0]
                } else {
                    &[0.5, 0.5]
                }),
                None,
            ),
            "vec3" => (
                nums(if is_color {
                    &[1.0, 1.0, 1.0]
                } else if is_offset {
                    &[0.0, 0.0, 0.0]
                } else if is_scale {
                    &[1.0, 1.0, 1.0]
                } else {
                    &[0.5, 0.5, 0.5]
                }),
                None,
            ),
            "vec4" => (nums(if is_color { &[1.0, 1.0, 1.0, 1.0] } else { &[0.0, 0.0, 0.0, 1.0] }), None),
            _ => (Value::Num(0.0), None),
        };
        let at = |i: usize| range.map_or(Value::Undefined, |r| Value::Num(r[i]));
        let raw = object(vec![
            ("name", name.as_str().into()),
            ("type", ty.into()),
            ("label", label(&name).into()),
            ("default", default.clone()),
            ("min", at(0)),
            ("max", at(1)),
            ("step", at(2)),
        ]);
        out.push(Detected { name, ty: ty.into(), default, count: None, raw });
    }
    out
}

/// `glslTypeOf(u)`: the type `parseUniformsFromCode` reads a definition's declaration as.
fn glsl_type_of(ty: &str) -> &str {
    if ty == "bool" || ty == "select" { "int" } else { ty }
}

/// `uniformsOf(code, preset)`: the code's uniforms; a preset's definition (its default and range)
/// for any it declares the same way, and the preset's others after them.
pub fn uniforms_of(code: &str, preset: Option<&Preset>) -> Vec<Detected> {
    let parsed = parse_uniforms_from_code(code);
    let Some(p) = preset else { return parsed };
    let mut out: Vec<Detected> = parsed
        .iter()
        .map(|u| {
            p.uniforms
                .iter()
                .find(|d| d.name == u.name && glsl_type_of(&d.ty) == u.ty)
                .map_or_else(|| u.clone(), Detected::of)
        })
        .collect();
    out.extend(p.uniforms.iter().filter(|d| !parsed.iter().any(|u| u.name == d.name)).map(Detected::of));
    out
}

/// `uniformTypeToDataType(type)`.
fn data_type(ty: &str) -> &'static str {
    match ty {
        "float" | "int" => "number",
        "vec2" | "vec3" | "vec4" => "data",
        "sampler2D" => "texture",
        "samplerCube" => "cubemap",
        "bool" => "boolean",
        "select" => "string",
        "color[]" => "array",
        _ => "any",
    }
}

/// `generateInputsFromUniforms(uniforms)`.
pub fn inputs_from_uniforms(uniforms: &[UniformDefinition]) -> Value {
    Value::array(
        uniforms
            .iter()
            .map(|u| {
                object(vec![
                    ("id", u.name.as_str().into()),
                    ("type", data_type(&u.ty).into()),
                    ("label", get(&u.raw, "label").into_owned()),
                    ("default", u.default.clone()),
                ])
            })
            .collect(),
    )
}

/// `generateControlsFromUniforms(uniforms)`.
pub fn controls_from_uniforms(uniforms: &[UniformDefinition]) -> Value {
    let or = |u: &UniformDefinition, key: &str, fallback: f64| {
        let v = get(&u.raw, key).into_owned();
        if v.is_nullish() { Value::Num(fallback) } else { v }
    };
    let range = |u: &UniformDefinition, max: f64, step: f64| {
        object(vec![("min", or(u, "min", 0.0)), ("max", or(u, "max", max)), ("step", or(u, "step", step))])
    };
    let mut out = Vec::new();
    for u in uniforms {
        let (ty, props) = match u.ty.as_str() {
            "float" => ("slider", Some(range(u, 1.0, 0.01))),
            "int" => ("number", Some(range(u, 100.0, 1.0))),
            "vec2" => ("vec2", None),
            "vec3" => {
                let lower = u.name.to_lowercase();
                let colour = COLOUR.test(&u.name)
                    || lower.contains("rgb")
                    || lower.ends_with("col")
                    || lower.starts_with("col_")
                    || lower == "col";
                (if colour { "color" } else { "vec3" }, None)
            }
            "vec4" => ("color", None),
            "select" => {
                let options = get(&u.raw, "options").into_owned();
                let options = if options.is_nullish() { Value::array(Vec::new()) } else { options };
                ("select", Some(object(vec![("options", options)])))
            }
            "bool" => ("toggle", None),
            "color[]" => ("gradient", None),
            "sampler2D" | "samplerCube" => ("hidden", None),
            _ => ("slider", None),
        };
        if ty == "hidden" || get(&u.raw, "hidden").truthy() {
            continue;
        }
        let mut c = vec![
            ("id", u.name.as_str().into()),
            ("type", ty.into()),
            ("label", get(&u.raw, "label").into_owned()),
            ("default", u.default.clone()),
        ];
        if let Some(p) = props {
            c.push(("props", p));
        }
        out.push(object(c));
    }
    Value::array(out)
}

/// `isPresetId(v)`: a preset id (not Custom, not a heading).
fn is_preset_id(v: &Value) -> bool {
    matches!(v, Value::Str(s) if s != "custom" && !s.starts_with("---"))
}

/// `hashCode(str)`: djb2 over the UTF-16 code units, 32-bit, unsigned.
pub fn hash_code(s: &str) -> u32 {
    let mut h: i32 = 5381;
    for c in s.encode_utf16() {
        h = h.wrapping_shl(5).wrapping_add(h) ^ i32::from(c);
    }
    h as u32
}

/// `x || 0`: NaN and -0 are 0.
fn or_zero(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() { 0.0 } else { x }
}

/// `a[i]`, `undefined` past the end.
fn at(a: &[Value], i: usize) -> &Value {
    a.get(i).unwrap_or(&UNDEFINED)
}

/// `def.default as number[]`: a definition's default handed over as it is.
fn default_of(d: &Detected) -> UniformValue {
    match &d.default {
        Value::Array(a) => UniformValue::Nums(a.iter().map(to_number).collect()),
        v => UniformValue::Num(to_number(v)),
    }
}

/// `parseInt(hex.substring(a, b), 16) / 255`, on code units.
fn hex_byte(hex: &[u16], a: usize, b: usize) -> f64 {
    let (a, b) = (a.min(hex.len()), b.min(hex.len()));
    parse_int(&from_units(&hex[a..b]), 16.0) / 255.0
}

/// `#rrggbb` as a shader takes it.
fn rgb_of(color: &str) -> Vec<f64> {
    let hex = &units(color)[1..];
    vec![hex_byte(hex, 0, 2), hex_byte(hex, 2, 4), hex_byte(hex, 4, 6)]
}

/// A detected uniform's value this frame, as the node hands it over; `None` for one it sends
/// nothing for (a sampler with no texture, a preset's select, bool or colour list).
fn uniform_value(d: &Detected, value: &Value) -> Option<(&'static str, UniformValue)> {
    let n = |v: &Value| or_zero(to_number(v));
    Some(match d.ty.as_str() {
        "float" => ("float", UniformValue::Num(n(value))),
        "int" => ("int", UniformValue::Num(or_zero(js_round(to_number(value))))),
        "vec2" => match value {
            Value::Array(a) => ("vec2", UniformValue::Nums(vec![n(at(a, 0)), n(at(a, 1))])),
            _ => ("vec2", default_of(d)),
        },
        "vec3" => match value {
            Value::Array(a) => ("vec3", UniformValue::Nums(vec![n(at(a, 0)), n(at(a, 1)), n(at(a, 2))])),
            Value::Str(s) if s.starts_with('#') => ("vec3", UniformValue::Nums(rgb_of(s))),
            _ => ("vec3", default_of(d)),
        },
        "vec4" => match value {
            Value::Array(a) => {
                let w = to_number(at(a, 3));
                (
                    "vec4",
                    UniformValue::Nums(vec![
                        n(at(a, 0)),
                        n(at(a, 1)),
                        n(at(a, 2)),
                        if w.is_finite() { w } else { 1.0 },
                    ]),
                )
            }
            // The colour control has no alpha: the uniform's own stays.
            Value::Str(s) if s.starts_with('#') => {
                let own = match &d.default {
                    Value::Array(a) => a.get(3).map_or(1.0, to_number),
                    _ => 1.0,
                };
                let mut rgba = rgb_of(s);
                rgba.push(own);
                ("vec4", UniformValue::Nums(rgba))
            }
            _ => ("vec4", default_of(d)),
        },
        // `resolveEffectSource`: a texture passes; nothing else reaches a native node.
        "sampler2D" | "samplerCube" if value.truthy() && texture_name(value).is_some() => {
            ("sampler2D", UniformValue::Texture(Some(value.clone())))
        }
        _ => return None,
    })
}

/// The Shader node. Its state (`ShaderState`): the uniforms of the code last seen, and the
/// compiled material under its key (the one before freed when new code compiles), or the key of
/// code that failed to compile and its error (not tried again every frame).
#[derive(Default)]
pub struct ShaderNode {
    code: Option<String>,
    preset: String,
    uniforms: Vec<Detected>,
    key: Option<String>,
    shader: Option<Shader>,
    failed: Option<(String, String)>,
}

impl Node for ShaderNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let nullish_or = |v: &Value, fallback: Value| if v.is_nullish() { fallback } else { v.clone() };
        let preset = nullish_or(ctx.control("preset"), "custom".into());
        let mut fragment = nullish_or(ctx.control("code"), "".into());
        let vertex = nullish_or(ctx.control("vertexCode"), "".into());
        let shadertoy = nullish_or(ctx.control("shadertoy"), Value::Bool(true));
        let mut out = Outputs::new();

        // A preset loads into Code once, when it is chosen; after that Code is the shader.
        let loaded = ctx.control(PRESET_LOADED);
        let preset_data = match &preset {
            Value::Str(id) if is_preset_id(&preset) => presets::get(id),
            _ => None,
        };
        let updates = |v: Value| object(vec![(PRESET_LOADED, v)]);
        if let Some(p) = preset_data
            && !strict_eq(loaded, &preset)
        {
            let code = p.stages.last().expect("a preset has a stage").code.clone();
            fragment = code.as_str().into();
            out.insert("_preset_code".into(), code.into());
            out.insert("_preset_uniforms".into(), Value::array(p.uniforms.iter().map(|u| u.raw.clone()).collect()));
            out.insert("_dynamicInputs".into(), inputs_from_uniforms(&p.uniforms));
            out.insert("_dynamicControls".into(), controls_from_uniforms(&p.uniforms));
            out.insert("_controlUpdates".into(), updates(preset.clone()));
        } else if matches!(&preset, Value::Str(s) if s == "custom") && is_preset_id(loaded) {
            out.insert("_controlUpdates".into(), updates("custom".into()));
        }

        let Value::Str(preset_id) = &preset else { return Err(NodeError::new("preset.startsWith is not a function")) };
        if preset_id.starts_with("---") {
            out.insert("texture".into(), Value::Null);
            out.insert("_error".into(), "Select a preset or use custom".into());
            return Ok(out);
        }
        let Value::Str(code) = &fragment else { return Err(NodeError::new("fragmentCode.trim is not a function")) };
        if js_trim(code).is_empty() {
            out.insert("texture".into(), Value::Null);
            out.insert("_error".into(), "No shader code".into());
            return Ok(out);
        }

        if self.code.as_deref() != Some(code.as_str()) || self.preset != *preset_id {
            self.code = Some(code.clone());
            self.preset = preset_id.clone();
            self.uniforms = uniforms_of(code, preset_data);
        }

        let Value::Str(vertex) = &vertex else { return Err(NodeError::new("vertexCode.trim is not a function")) };
        let custom_vertex = (!js_trim(vertex).is_empty()).then_some(vertex.as_str());
        let key = format!(
            "{}_{}_{}_{}_{}",
            ctx.node_id,
            hash_code(code),
            custom_vertex.map(|v| hash_code(v).to_string()).unwrap_or_default(),
            to_js_string(&shadertoy),
            self.uniforms.len()
        );

        let (inputs, controls, node_id, total_time) = (ctx.inputs, ctx.controls, ctx.node_id, ctx.total_time);
        let mut gfx: Option<&mut dyn Gfx> = ctx.net().and_then(|n| n.gfx());
        let shader = match (&self.key, self.shader) {
            (Some(k), Some(s)) if *k == key => s,
            _ => {
                let result = match &self.failed {
                    Some((k, e)) if *k == key => Err(e.clone()),
                    _ => match gfx.as_deref_mut() {
                        Some(g) => {
                            let defs: Vec<UniformDef> = self.uniforms.iter().map(Detected::def).collect();
                            g.compile_shader(code, custom_vertex, shadertoy.truthy(), &defs)
                        }
                        None => Ok(Shader(0)),
                    },
                };
                match result {
                    Err(e) => {
                        self.failed = Some((key, e.clone()));
                        out.insert("texture".into(), Value::Null);
                        out.insert("_error".into(), e.into());
                        return Ok(out);
                    }
                    Ok(s) => {
                        // The material for the code before this one is done with.
                        if let (Some(old), Some(g)) = (self.shader.take(), gfx.as_deref_mut()) {
                            g.free(old);
                        }
                        self.key = Some(key);
                        self.failed = None;
                        self.shader = Some(s);
                        s
                    }
                }
            }
        };

        if let Some(g) = gfx.as_deref_mut() {
            g.set_time(total_time);
        }
        let mut uniforms: Vec<Uniform> = Vec::new();
        for d in &self.uniforms {
            // A wired value first, then the control, then the default.
            let value = [inputs.get(&d.name), controls.get(&d.name)]
                .into_iter()
                .flatten()
                .find(|v| !v.is_nullish())
                .unwrap_or(&d.default);
            match uniform_value(d, value) {
                Some((ty, UniformValue::Texture(Some(t)))) => {
                    let key = format!("{node_id}::u_{}", d.name);
                    if let Some(t) = sampler_source(gfx.as_deref_mut(), &key, &t) {
                        uniforms.push(Uniform { name: d.name.clone(), ty, value: UniformValue::Texture(Some(t)) });
                    }
                }
                Some((ty, value)) => uniforms.push(Uniform { name: d.name.clone(), ty, value }),
                None => {}
            }
        }
        // iChannel0-3, unless a detected uniform has the name.
        for i in 0..4 {
            let name = format!("iChannel{i}");
            let input = inputs.get(&name).unwrap_or(&UNDEFINED);
            if input.truthy()
                && !uniforms.iter().any(|u| u.name == name)
                && texture_name(input).is_some()
                && let Some(t) = sampler_source(gfx.as_deref_mut(), &format!("{node_id}::ch{i}"), input)
            {
                uniforms.push(Uniform { name, ty: "sampler2D", value: UniformValue::Texture(Some(t)) });
            }
        }

        let texture = gfx.and_then(|g| g.render(shader, &uniforms, node_id, None, None));
        out.insert("texture".into(), texture.unwrap_or(Value::Null));
        out.insert("_error".into(), Value::Null);
        out.insert("_detectedUniforms".into(), Value::array(self.uniforms.iter().map(|u| u.raw.clone()).collect()));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let (Some(s), Some(g)) = (self.shader.take(), net.gfx()) {
            g.free(s);
        }
        *self = ShaderNode::default();
    }
}

/// `resolveEffectSource(key, …)` for a sampler's texture: a camera's is drawn on the key's canvas
/// first (`None` while its video has no picture); any other passes as it is.
fn sampler_source(gfx: Option<&mut (dyn Gfx + '_)>, key: &str, texture: &Value) -> Option<Value> {
    match gfx {
        Some(g) if g.texture_video(texture).is_some() => {
            latch_core::gfx::effect_source(g, key, texture).map(|(t, _, _)| t)
        }
        _ => Some(texture.clone()),
    }
}

fn text(v: &Value) -> Option<&str> {
    match v {
        Value::Str(s) => Some(s),
        _ => None,
    }
}

/// The code a preset puts in Code (`presetCode(id)`).
fn preset_code(id: &str) -> Option<&'static str> {
    presets::get(id).map(|p| p.stages.last().expect("a preset has a stage").code.as_str())
}

/// `migrate(data, from)`. Version 2: the loaded preset is recorded with the node. A saved node
/// whose code is its own (the preset's, or edited since) is marked as loaded, so the edits
/// survive; one whose code is the starting code, or another preset's untouched, still loads its
/// preset on Play.
pub fn migrate(data: &Map, from: u32) -> Map {
    let preset = data.get("preset").unwrap_or(&UNDEFINED);
    if from >= 2 || !is_preset_id(preset) || data.contains_key(PRESET_LOADED) {
        return data.clone();
    }
    let def = latch_defs::get("shader").expect("shader's definition");
    let control = |id: &str| def.control(id).unwrap_or_else(|| panic!("shader has no control {id}"));
    let Some(Value::Str(code)) = data.get("code") else { return data.clone() };
    if js_trim(code).is_empty() || Some(code.as_str()) == text(&control("code").default) {
        return data.clone();
    }
    let another = control("preset")
        .options
        .iter()
        .any(|id| is_preset_id(id) && !strict_eq(id, preset) && text(id).and_then(preset_code) == Some(code.as_str()));
    if another {
        return data.clone();
    }
    let mut out = data.clone();
    out.insert(PRESET_LOADED.into(), preset.clone());
    out
}

pub const NODES: &[Ported] = &[Ported::new::<ShaderNode>("shader").migrate(migrate)];

#[cfg(test)]
mod tests {
    use super::*;

    fn names(code: &str) -> Vec<String> {
        parse_uniforms_from_code(code).into_iter().map(|u| u.name).collect()
    }

    #[test]
    fn labels_split_as_the_app_splits_them() {
        assert_eq!(label("u_myParam2"), "My Param 2");
        assert_eq!(label("u__double"), "Double");
        assert_eq!(label("a1b2"), "A 1b 2");
        assert_eq!(label("camelCaseXY"), "Camel Case XY");
        assert_eq!(label("u_"), "");
    }

    #[test]
    fn words_count_as_snake_camel_or_whole() {
        assert!(has_word("u_num_items", "num"));
        assert!(has_word("u_size2", "size"));
        assert!(has_word("u_rotationAngle", "angle"));
        assert!(has_word("ZOOM", "zoom"));
        assert!(!has_word("collideDamage", "col"));
        assert!(!has_word("u_numbers", "num"));
    }

    #[test]
    fn comments_go_before_uniforms_are_read() {
        // A block comment is taken out before the line ones: one opened inside a line comment
        // takes the line break with it, and the line comment then runs to the next one.
        assert!(names("// x /*\nuniform float u_a; */ uniform float u_b;").is_empty());
        assert_eq!(names("// x /*\nuniform float u_a; */\nuniform float u_b;"), ["u_b"]);
        // A line comment ends at a carriage return or a line separator.
        assert_eq!(names("// x\runiform float u_cr;\n// y\u{2028}uniform float u_ls;"), ["u_cr", "u_ls"]);
        assert_eq!(names("UNIFORM highp FLOAT u_up; uniform float iTime; uniform float u_up;"), ["u_up"]);
    }

    #[test]
    fn the_hash_is_djb2_on_code_units() {
        // `hashCode('')`, `hashCode('a')` and one past 32 bits, as node.ts computes them.
        assert_eq!(hash_code(""), 5381);
        assert_eq!(hash_code("a"), 177604);
        assert_eq!(hash_code("void mainImage(out vec4 c, in vec2 f) { c = vec4(1.0); } // é 🎨"), 697299694);
    }

    #[test]
    fn controls_and_ports_come_from_a_preset() {
        let sort = presets::get("pixel-sort").expect("pixel-sort");
        let controls = controls_from_uniforms(&sort.uniforms);
        let Value::Array(cs) = &controls else { panic!() };
        let ids: Vec<String> = cs.iter().map(|c| to_js_string(&get(c, "id"))).collect();
        assert!(!ids.contains(&"u_parity".to_owned()), "a hidden uniform has no control: {ids:?}");
        let Value::Array(ins) = inputs_from_uniforms(&sort.uniforms) else { panic!() };
        assert_eq!(ins.len(), sort.uniforms.len(), "every uniform is a port");
    }
}
