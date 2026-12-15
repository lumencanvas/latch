//! A fragment shader as the browser compiles it, turned into one `naga` (and so wgpu) reads.
//!
//! [`wrap`] is `ThreeShaderRenderer.compileShader`'s wrapping: the Shadertoy prefix (or the raw
//! one, for a shader with its own `main`), the declarations of uniforms the source doesn't declare,
//! and the `main` that calls `mainImage`. [`to_vulkan`] then rewrites that GLSL ES 1.0 into Vulkan
//! GLSL 4.50, mechanically (docs/agents/plans/RUST_REWORK_PLAN_2026-12.md §1.5):
//! - loose uniforms into one block (binding 0), a `bool` as an `int` named `<name>_i` behind a
//!   `#define`, since a uniform block can't hold one;
//! - each sampler split into a texture and a sampler (bindings from 1), rejoined by a `#define`;
//! - `varying` to `in`, `gl_FragColor` to an output, `texture2D(`/`textureCube(` to `texture(`.

use latch_core::gfx::UniformDef;
use latch_value::regexp::RegExp;
use std::sync::LazyLock;

const SHADERTOY_PREFIX: &str = "
varying vec2 vUv;

uniform float iTime;
uniform vec2 iResolution;
uniform vec4 iMouse;
uniform int iFrame;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;

";

const SHADERTOY_SUFFIX: &str = "
void main() {
  vec4 fragColor;
  mainImage(fragColor, vUv * iResolution);
  gl_FragColor = fragColor;
}
";

const RAW_PREFIX: &str = "
varying vec2 vUv;

uniform float u_time;
uniform vec2 u_resolution;
uniform vec4 u_mouse;
uniform int u_frame;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;

// Shadertoy compatibility aliases
#define iTime u_time
#define iResolution u_resolution
#define iMouse u_mouse
#define iFrame u_frame
";

fn ident_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// `hasOwnMain`'s regular expressions: comments out, then `void main(` on a word boundary.
static COMMENTS: LazyLock<RegExp> =
    LazyLock::new(|| RegExp::new(r"\/\*[\s\S]*?\*\/|\/\/.*$", "gm").expect("a valid pattern"));
static OWN_MAIN: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"\bvoid\s+main\s*\(", "").expect("a valid pattern"));

/// Whether `source` declares uniform `name`: `generateUniformDeclarations`'s regular expression,
/// the name put in as it is. Names are identifiers (parsed as `\w+`, or a preset's), so the
/// pattern always builds; if one didn't, the app's compile would throw, and here the uniform is
/// declared again.
fn declares(source: &str, name: &str) -> bool {
    RegExp::new(&format!(r"uniform\s+(?:lowp|mediump|highp)?\s*\w+\s+{name}\s*(?:\[\s*\d+\s*\])?\s*;"), "")
        .is_ok_and(|re| re.test(source))
}

/// Whether `source` has its own `main` (`hasOwnMain`): it then takes the raw prefix, unless it's
/// compiled as a Shadertoy shader.
pub fn has_own_main(source: &str) -> bool {
    OWN_MAIN.test(&COMMENTS.replace(source, ""))
}

/// The declarations `compileShader` adds for the definitions `source` doesn't declare
/// (`generateUniformDeclarations`).
pub fn declarations(source: &str, defs: &[UniformDef]) -> String {
    let mut decls = String::new();
    for d in defs {
        if declares(source, &d.name) {
            continue;
        }
        let count = match d.count {
            Some(n) if n != 0.0 && !n.is_nan() => format!("[{}]", latch_value::number::number_to_string(n)),
            _ => String::new(),
        };
        decls.push_str(&format!("uniform {} {}{count};\n", d.ty, d.name));
    }
    decls
}

/// `compileShader(source, undefined, shadertoy, defs)`'s fragment source.
pub fn wrap(source: &str, shadertoy: bool, defs: &[UniformDef]) -> String {
    let decls = declarations(source, defs);
    if shadertoy || !has_own_main(source) {
        format!("{SHADERTOY_PREFIX}{decls}{source}{SHADERTOY_SUFFIX}")
    } else {
        format!("{RAW_PREFIX}{decls}{source}")
    }
}

/// A shader rewritten for naga: its source, and what was moved where.
#[derive(Debug, Clone, PartialEq)]
pub struct Vulkan {
    pub code: String,
    /// `bool` uniforms, which the block holds as `<name>_i` ints.
    pub bools: Vec<String>,
    /// Samplers by name, in binding order: sampler i's texture is at binding `1 + 2i`, its sampler
    /// at `2 + 2i`.
    pub samplers: Vec<String>,
}

/// Rewrite `src` (GLSL ES 1.0, as [`wrap`] gives it) to Vulkan GLSL 4.50.
pub fn to_vulkan(src: &str) -> Vulkan {
    let mut block = Vec::new();
    let mut samplers: Vec<(String, String)> = Vec::new();
    let mut bools = Vec::new();
    let mut body = Vec::new();
    let mut location = 0;
    for raw in src.lines() {
        let line = raw.trim();
        if line.starts_with("precision ") {
            continue;
        }
        if let Some(rest) = line.strip_prefix("varying ")
            && let Some(decl) = rest.trim().strip_suffix(';')
        {
            body.push(format!("layout(location = {location}) in {};", decl.trim()));
            location += 1;
            continue;
        }
        if let Some(rest) = line.strip_prefix("uniform ") {
            // `uniform <type> <names>;`, a comment after it allowed.
            let decl = rest.split("//").next().unwrap_or("").trim();
            if let Some(decl) = decl.strip_suffix(';') {
                let mut parts = decl.split_whitespace();
                let mut ty = parts.next().unwrap_or("");
                if matches!(ty, "lowp" | "mediump" | "highp") {
                    ty = parts.next().unwrap_or("");
                }
                let names: String = parts.collect::<Vec<_>>().join(" ");
                for name in names.split(',').map(str::trim).filter(|n| !n.is_empty()) {
                    match ty {
                        "sampler2D" | "samplerCube" => samplers.push((ty.to_owned(), name.to_owned())),
                        "bool" => {
                            block.push(format!("  int {name}_i;"));
                            body.push(format!("#define {name} ({name}_i != 0)"));
                            bools.push(name.to_owned());
                        }
                        _ => block.push(format!("  {ty} {name};")),
                    }
                }
                continue;
            }
        }
        body.push(raw.to_owned());
    }
    let mut head = vec![
        "#version 450".to_owned(),
        "layout(location = 0) out vec4 latch_FragColor;".to_owned(),
        "#define gl_FragColor latch_FragColor".to_owned(),
    ];
    if !block.is_empty() {
        head.push("layout(set = 0, binding = 0) uniform LatchUniforms {".to_owned());
        head.extend(block);
        head.push("};".to_owned());
    }
    for (i, (ty, name)) in samplers.iter().enumerate() {
        let tex = if ty == "samplerCube" { "textureCube" } else { "texture2D" };
        head.push(format!("layout(set = 0, binding = {}) uniform {tex} {name}_t;", 1 + 2 * i));
        head.push(format!("layout(set = 0, binding = {}) uniform sampler {name}_s;", 2 + 2 * i));
        head.push(format!("#define {name} {ty}({name}_t, {name}_s)"));
    }
    let code = format!("{}\n{}", head.join("\n"), texture_calls(&body.join("\n")));
    Vulkan { code, bools, samplers: samplers.into_iter().map(|(_, n)| n).collect() }
}

/// `texture2D(` and `textureCube(` (GLSL ES 1.0's lookups) to `texture(`: in 4.50 `texture2D` is a
/// type, so it can't be `#define`d away.
fn texture_calls(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find("texture") {
        let prev = if at > 0 { rest[..at].chars().last() } else { out.chars().last() };
        out.push_str(&rest[..at]);
        let after = &rest[at + "texture".len()..];
        let suffix = ["2D", "Cube"].into_iter().find(|x| after.starts_with(x));
        match suffix {
            Some(x) if !prev.is_some_and(ident_char) && after[x.len()..].trim_start().starts_with('(') => {
                out.push_str("texture");
                rest = &after[x.len()..];
            }
            _ => {
                out.push_str("texture");
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::presets;

    #[test]
    fn a_declared_uniform_is_not_declared_again() {
        assert!(declares("uniform float u_a;", "u_a"));
        assert!(declares("uniform highp vec3 u_c [ 8 ] ;", "u_c"));
        assert!(!declares("uniform float u_ab;", "u_a"));
        assert!(!declares("float u_a;", "u_a"));
        let defs = [UniformDef {
            name: "u_x".into(),
            ty: "vec3".into(),
            default: latch_value::Value::Undefined,
            count: Some(4.0),
        }];
        assert!(wrap("void mainImage(out vec4 c, in vec2 f) {}", true, &defs).contains("uniform vec3 u_x[4];\n"));
    }

    /// Against the app's own (`native/defs/glsl.json`, written by
    /// tests/unit/docs/nativeDefs.test.ts): every preset's code, bare and as Shader compiles it,
    /// and edge cases of both regular expressions.
    #[test]
    fn wrapping_matches_the_apps() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../defs/glsl.json");
        let cases: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let mut bad = Vec::new();
        let cases = cases.as_array().unwrap();
        for c in cases {
            let source = c["source"].as_str().unwrap();
            let defs: Vec<UniformDef> = c["defs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|d| UniformDef {
                    name: d[0].as_str().unwrap().to_owned(),
                    ty: d[1].as_str().unwrap().to_owned(),
                    default: latch_value::Value::Undefined,
                    count: d[2].as_f64(),
                })
                .collect();
            if has_own_main(source) != (c["ownMain"] == true) {
                bad.push(format!("own main of {source:?}"));
            }
            if declarations(source, &defs) != c["declarations"].as_str().unwrap() {
                bad.push(format!("declarations for {source:?}"));
            }
        }
        assert!(cases.len() >= 100, "{} cases", cases.len());
        assert!(bad.is_empty(), "{bad:#?}");
    }

    #[test]
    fn own_main_outside_comments() {
        assert!(has_own_main("void main() {}"));
        assert!(has_own_main("void  main (void) {}"));
        assert!(!has_own_main("void mainImage(out vec4 c, in vec2 f) {}"));
        assert!(!has_own_main("// void main() {}\nvoid mainImage() {}"));
        assert!(!has_own_main("/* void main() {} */"));
    }

    #[test]
    fn lookups_become_texture_and_types_stay() {
        assert_eq!(texture_calls("texture2D(a, b) + textureCube (c, d)"), "texture(a, b) + texture (c, d)");
        assert_eq!(texture_calls("uniform texture2D t; mytexture2D(x)"), "uniform texture2D t; mytexture2D(x)");
    }

    /// Every preset stage, wrapped as the browser wraps it, rewritten, parsed and validated by naga.
    #[test]
    fn every_preset_stage_compiles_through_naga() {
        let mut failed = Vec::new();
        let mut n = 0;
        for p in presets::all() {
            for (i, stage) in p.stages.iter().enumerate() {
                n += 1;
                let v = to_vulkan(&wrap(&stage.code, true, &p.defs));
                let mut front = naga::front::glsl::Frontend::default();
                let opts = naga::front::glsl::Options::from(naga::ShaderStage::Fragment);
                let module = match front.parse(&opts, &v.code) {
                    Ok(m) => m,
                    Err(e) => {
                        failed.push(format!("{} stage {i}: {}", p.id, e.emit_to_string(&v.code)));
                        continue;
                    }
                };
                let mut validator = naga::valid::Validator::new(
                    naga::valid::ValidationFlags::all(),
                    naga::valid::Capabilities::default(),
                );
                if let Err(e) = validator.validate(&module) {
                    failed.push(format!("{} stage {i}: {}", p.id, e.emit_to_string(&v.code)));
                }
            }
        }
        assert!(n >= 48, "{n} stages");
        assert!(failed.is_empty(), "{}", failed.join("\n"));
    }
}
