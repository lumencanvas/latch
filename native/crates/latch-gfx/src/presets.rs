//! The effect presets (`services/visual/ShaderPresets.ts` and `services/visual/fx/`), as
//! `npm run docs:native` writes them to `native/defs/presets.json`: each stage's GLSL as
//! `compileFxMaterial` hands it to the renderer, its uniforms as the node reads them and as the
//! renderer declares them.

use latch_core::gfx::UniformDef;
use latch_value::Value;
use latch_value::tagged::decode;
use serde_json::Value as J;
use std::sync::LazyLock;

/// A preset uniform (`UniformDefinition`): what the node reads and how it coerces it.
#[derive(Debug, Clone)]
pub struct UniformDefinition {
    pub name: String,
    /// `float`, `int`, `vec2`, `vec3`, `vec4`, `select`, `bool`, `color[]`, `sampler2D`, ...
    pub ty: String,
    pub default: Value,
    /// A select's option values.
    pub options: Vec<Value>,
    /// A `color[]`'s length in GLSL (`count ?? 8`).
    pub count: Option<f64>,
    /// The whole definition (its label, range, options, `hidden`), as Shader hands it on.
    pub raw: Value,
}

#[derive(Debug, Clone)]
pub struct Stage {
    /// The GLSL, its uniforms declared.
    pub code: String,
    /// Resolution relative to the output.
    pub scale: f64,
    /// [`source_hash`] of `code`, as the recordings log a compile.
    pub hash: String,
}

#[derive(Debug, Clone)]
pub struct Preset {
    pub id: String,
    /// Renders with no source, at the node's Width × Height.
    pub generator: bool,
    /// `preset.passes` is set: a compile error is prefixed `Pass n: `.
    pub passes: bool,
    pub uniforms: Vec<UniformDefinition>,
    pub defs: Vec<UniformDef>,
    /// The passes, then the final stage.
    pub stages: Vec<Stage>,
}

/// FNV-1a (32-bit) over the UTF-8 bytes, as 8 hex digits (`tests/helpers/fakeGfx.ts` `sourceHash`).
pub fn source_hash(text: &str) -> String {
    bytes_hash(text.as_bytes())
}

/// FNV-1a (32-bit) over bytes, as 8 hex digits (fakeGfx's `bytesHash`).
pub fn bytes_hash(bytes: &[u8]) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for b in bytes {
        h ^= u32::from(*b);
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}

fn value(j: &J) -> Value {
    decode(j).unwrap_or_else(|e| panic!("presets.json: {e}"))
}

fn num(j: &J) -> Option<f64> {
    match value(j) {
        Value::Num(n) => Some(n),
        _ => None,
    }
}

fn text(j: &J) -> String {
    j.as_str().unwrap_or_else(|| panic!("presets.json: expected text, got {j}")).to_owned()
}

/// One uniform's tagged object (`{"$obj": …}` when a key starts `$`, never here) as a JSON object.
fn object(j: &J) -> &serde_json::Map<String, J> {
    j.as_object().unwrap_or_else(|| panic!("presets.json: expected an object, got {j}"))
}

fn preset(j: &J) -> Preset {
    let uniforms = j["uniforms"]
        .as_array()
        .expect("uniforms")
        .iter()
        .map(|j| {
            let u = object(j);
            UniformDefinition {
                raw: value(j),
                name: text(&u["name"]),
                ty: text(&u["type"]),
                default: u.get("default").map_or(Value::Undefined, value),
                options: u
                    .get("options")
                    .and_then(J::as_array)
                    .map(|o| o.iter().map(|o| value(&o["value"])).collect())
                    .unwrap_or_default(),
                count: u.get("count").and_then(num),
            }
        })
        .collect();
    let defs = j["defs"]
        .as_array()
        .expect("defs")
        .iter()
        .map(|d| {
            let d = object(d);
            UniformDef {
                name: text(&d["name"]),
                ty: text(&d["type"]),
                default: d.get("default").map_or(Value::Undefined, value),
                count: d.get("count").and_then(num),
            }
        })
        .collect();
    let stages = j["stages"]
        .as_array()
        .expect("stages")
        .iter()
        .map(|s| {
            let code = text(&s["code"]);
            Stage { hash: source_hash(&code), code, scale: num(&s["scale"]).expect("a scale") }
        })
        .collect();
    Preset {
        id: text(&j["id"]),
        generator: j["generator"] == true,
        passes: j["passes"] == true,
        uniforms,
        defs,
        stages,
    }
}

static PRESETS: LazyLock<Vec<Preset>> = LazyLock::new(|| {
    let j: J = serde_json::from_str(include_str!("../../../defs/presets.json")).expect("presets.json");
    j.as_array().expect("a list").iter().map(preset).collect()
});

/// The shaders nodes compile for themselves (`compileFxMaterial`; native/defs/node-shaders.json):
/// what the pixel-reading nodes draw their source with before reading it back (`probeTexture`),
/// and the projection warps. Held as presets are.
static NODE_SHADERS: LazyLock<Vec<Preset>> = LazyLock::new(|| {
    let j: J = serde_json::from_str(include_str!("../../../defs/node-shaders.json")).expect("node-shaders.json");
    j.as_array().expect("a list").iter().map(preset).collect()
});

/// A node's own shader, by its node type.
pub fn node_shader(id: &str) -> Option<&'static Preset> {
    NODE_SHADERS.iter().find(|p| p.id == id)
}

/// Every node's own shader.
pub fn node_shaders() -> &'static [Preset] {
    &NODE_SHADERS
}

/// Every preset, by id.
pub fn all() -> &'static [Preset] {
    &PRESETS
}

/// `getPresetById(id)`.
pub fn get(id: &str) -> Option<&'static Preset> {
    PRESETS.iter().find(|p| p.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_preset_loads() {
        assert!(PRESETS.len() >= 40);
        let glow = get("glow").expect("glow");
        assert_eq!(glow.stages.iter().map(|s| s.scale).collect::<Vec<_>>(), [0.5, 0.5, 0.5, 1.0]);
        assert!(glow.passes);
        assert!(get("test-pattern").expect("test-pattern").generator);
        let map = get("color-map").expect("color-map");
        assert_eq!(map.uniforms[0].count, Some(8.0));
    }

    #[test]
    fn the_hash_is_the_fakes() {
        // `sourceHash('')` and `sourceHash('a')` in tests/helpers/fakeGfx.ts.
        assert_eq!(source_hash(""), "811c9dc5");
        assert_eq!(source_hash("a"), "e40c292c");
    }
}
