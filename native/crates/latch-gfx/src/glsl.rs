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
//!
//! Shader's own vertex code goes the same way ([`vertex()`]).

mod vertex;

pub use vertex::{CORNERS, INDICES, SET as VERTEX_SET, vertex};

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
    /// `bool` and `bvecN` uniforms, which the block holds as `<name>_i` ints.
    pub bools: Vec<String>,
    /// Samplers by name, in binding order: sampler i's texture is at binding `1 + 2i`, its sampler
    /// at `2 + 2i`.
    pub samplers: Vec<String>,
    /// Which of them are `samplerCube`s (bound to a blank cube: nothing native makes one).
    pub cubes: Vec<bool>,
}

/// A value the vertex stage hands the fragment stage.
#[derive(Debug, Clone, PartialEq)]
pub struct Varying {
    pub name: String,
    /// Its first location: an array has one for each of its values.
    pub location: u32,
}

/// The declarations [`rewrite`] lifts out of the code, by their first word: GLSL ES 1.0's, and
/// ES 3.0's `in` and `out`, which three's WebGL 2 programs may say as well.
const LIFTED: [&str; 6] = ["uniform", "varying", "attribute", "precision", "in", "out"];

/// What three's fragment prefix names for ES 1.0's extensions. A depth goes nowhere: there's one
/// layer, so nothing for the app's depth test to choose between either.
const EXTENSIONS: &str = "\
float latch_FragDepth;
#define gl_FragDepth latch_FragDepth
#define gl_FragDepthEXT latch_FragDepth
#define texture2DProj textureProj
#define texture2DLodEXT textureLod
#define texture2DProjLodEXT textureProjLod
#define textureCubeLodEXT textureLod
#define texture2DGradEXT textureGrad
#define texture2DProjGradEXT textureProjGrad
#define textureCubeGradEXT textureGrad";

/// The camera's own uniforms, which three gives both stages: the app's never moves.
const CAMERA: &str = "\
const mat4 viewMatrix = mat4(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, -1.0, 1.0);
const vec3 cameraPosition = vec3(0.0, 0.0, 1.0);
const bool isOrthographic = true;";

/// Where the `;` ending a statement from `from` is, past any comments in it.
fn statement_end(src: &str, from: usize) -> Option<usize> {
    let mut i = from;
    while i < src.len() {
        let rest = &src[i..];
        if rest.starts_with("//") {
            i += rest.find('\n')?;
        } else if let Some(inner) = rest.strip_prefix("/*") {
            i += 2 + inner.find("*/")? + 2;
        } else if rest.starts_with(';') {
            return Some(i);
        } else {
            i += rest.chars().next()?.len_utf8();
        }
    }
    None
}

/// A statement's words, comments out (`uniform\tfloat /* x */ a,\n b` gives `float a, b`).
fn words(text: &str) -> String {
    without_comments(text).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `src` without its comments.
fn without_comments(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let mut rest = src;
    while let Some(c) = rest.chars().next() {
        if rest.starts_with("//") {
            rest = rest.find('\n').map_or("", |n| &rest[n..]);
        } else if rest.starts_with("/*") {
            rest = rest[2..].find("*/").map_or("", |n| &rest[2 + n + 2..]);
            out.push(' ');
        } else {
            out.push(c);
            rest = &rest[c.len_utf8()..];
        }
    }
    out
}

/// Whether `code` (its comments out) says `name`.
fn says(code: &str, name: &str) -> bool {
    code.match_indices(name).any(|(at, _)| {
        !code[..at].chars().next_back().is_some_and(ident_char)
            && !code[at + name.len()..].chars().next().is_some_and(ident_char)
    })
}

/// A declaration's type and names (`highp vec2 a, b[3]`), each made one of its own by `one`, which
/// is given how many locations it takes.
fn each_name(decl: &str, mut one: impl FnMut(&str, &str, u32) -> String) -> String {
    let mut decl = decl.trim();
    for precision in ["lowp ", "mediump ", "highp "] {
        decl = decl.strip_prefix(precision).unwrap_or(decl).trim_start();
    }
    let Some((ty, names)) = decl.split_once(' ') else { return String::new() };
    let count = |s: &str| s.split_once('[').and_then(|(_, n)| n.split(']').next()?.trim().parse::<u32>().ok());
    names
        .split(',')
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(|name| one(ty, name, count(ty).unwrap_or(1) * count(name).unwrap_or(1)))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The uniforms a stage declares, for its bind group.
#[derive(Default)]
struct Uniforms {
    block: Vec<String>,
    defines: Vec<String>,
    bools: Vec<String>,
    /// Each sampler's type and name.
    samplers: Vec<(String, String)>,
}

impl Uniforms {
    /// A `uniform` statement's (`lowp vec3 a, b[2]`).
    fn declare(&mut self, decl: &str) {
        let mut parts = decl.splitn(2, ' ');
        let mut ty = parts.next().unwrap_or("");
        let mut names = parts.next().unwrap_or("");
        if matches!(ty, "lowp" | "mediump" | "highp") {
            let mut p = names.splitn(2, ' ');
            ty = p.next().unwrap_or("");
            names = p.next().unwrap_or("");
        }
        for name in names.split(',').map(str::trim).filter(|n| !n.is_empty()) {
            match ty {
                "sampler2D" | "samplerCube" => self.samplers.push((ty.to_owned(), name.to_owned())),
                // A block can't hold a bool: an int behind a `#define`.
                "bool" => {
                    self.block.push(format!("  int {name}_i;"));
                    self.defines.push(format!("#define {name} ({name}_i != 0)"));
                    self.bools.push(name.to_owned());
                }
                "bvec2" | "bvec3" | "bvec4" => {
                    self.block.push(format!("  i{ty_rest} {name}_i;", ty_rest = &ty[1..]));
                    self.defines.push(format!("#define {name} {ty}({name}_i)"));
                    self.bools.push(name.to_owned());
                }
                _ => self.block.push(format!("  {ty} {name};")),
            }
        }
    }

    /// The whole shader: `head`, these in bind group `set`, then the code.
    fn vulkan(self, set: u32, head: &str, code: &str) -> Vulkan {
        let mut lines = vec!["#version 450".to_owned(), head.to_owned()];
        if !self.block.is_empty() {
            lines.push(format!("layout(set = {set}, binding = 0) uniform LatchUniforms {{"));
            lines.extend(self.block);
            lines.push("};".to_owned());
        }
        lines.extend(self.defines);
        for (i, (ty, name)) in self.samplers.iter().enumerate() {
            let tex = if ty == "samplerCube" { "textureCube" } else { "texture2D" };
            lines.push(format!("layout(set = {set}, binding = {}) uniform {tex} {name}_t;", 1 + 2 * i));
            lines.push(format!("layout(set = {set}, binding = {}) uniform sampler {name}_s;", 2 + 2 * i));
            lines.push(format!("#define {name} {ty}({name}_t, {name}_s)"));
        }
        let cubes = self.samplers.iter().map(|(ty, _)| ty == "samplerCube").collect();
        Vulkan {
            code: format!("{}\n{code}", lines.join("\n")),
            bools: self.bools,
            samplers: self.samplers.into_iter().map(|(_, n)| n).collect(),
            cubes,
        }
    }
}

/// A fragment shader (GLSL ES 1.0, as [`wrap`] gives it) as Vulkan GLSL 4.50, over the vertex stage
/// every shader without its own has.
pub fn to_vulkan(src: &str) -> Vulkan {
    let v_uv = [Varying { name: "vUv".to_owned(), location: 0 }];
    // One that reads a varying nothing writes doesn't link in WebGL either: left to naga to refuse,
    // by the name it isn't given.
    fragment(src, &v_uv).unwrap_or_else(|_| fragment_of(src, &v_uv).0)
}

/// The same over a vertex stage handing on `varyings`; or what the two don't agree on.
pub fn fragment(src: &str, varyings: &[Varying]) -> Result<Vulkan, String> {
    let (v, missing) = fragment_of(src, varyings);
    match missing {
        Some(name) => Err(format!("the vertex shader has no varying {name}, which the fragment shader reads")),
        None => Ok(v),
    }
}

/// The rewritten fragment shader, and the first varying it reads that isn't among `varyings`.
fn fragment_of(src: &str, varyings: &[Varying]) -> (Vulkan, Option<String>) {
    let mut unmet = Vec::new();
    let Rewritten { body, uniforms } = rewrite(src, |word, decl| {
        matches!(word, "varying" | "in").then(|| {
            each_name(decl, |ty, name, _| {
                let bare = name.split('[').next().unwrap_or(name).trim();
                match varyings.iter().find(|v| v.name == bare) {
                    Some(v) => format!("layout(location = {}) in {ty} {name};", v.location),
                    // WebGL allows one that's declared and never read.
                    None => {
                        unmet.push(bare.to_owned());
                        String::new()
                    }
                }
            })
        })
    });
    let missing = if unmet.is_empty() {
        None
    } else {
        let code = without_comments(&body);
        unmet.into_iter().find(|name| says(&code, name))
    };
    let head = format!(
        "layout(location = 0) out vec4 latch_FragColor;\n#define gl_FragColor latch_FragColor\n{EXTENSIONS}\n{CAMERA}"
    );
    (uniforms.vulkan(0, &head, &texture_calls(&body)), missing)
}

/// A stage's code with its declarations taken out.
struct Rewritten {
    body: String,
    uniforms: Uniforms,
}

/// Take `src`'s declarations out: a `uniform` goes to the block or the bindings, a `precision` goes
/// (4.50 needs none), and for the rest `declare` says, by its first word, what to put in its place
/// (`None`: it stays as it is).
///
/// Declarations are found as statements, not lines: outside comments, directives, brackets and
/// braces, one of [`LIFTED`]'s words up to its `;`, wherever the lines break (a tab after the word,
/// two on one line, one over several). The lines a declaration spanned stay, empty, so the code's
/// line numbers don't move.
fn rewrite(src: &str, mut declare: impl FnMut(&str, &str) -> Option<String>) -> Rewritten {
    let mut uniforms = Uniforms::default();
    let mut body = String::with_capacity(src.len());
    let (mut i, mut depth, mut line_start) = (0, 0i32, true);
    while i < src.len() {
        let rest = &src[i..];
        let c = rest.chars().next().unwrap_or(' ');
        // Comments and directives are copied as they are.
        let skip = if rest.starts_with("//") {
            rest.find('\n').unwrap_or(rest.len())
        } else if let Some(inner) = rest.strip_prefix("/*") {
            inner.find("*/").map_or(rest.len(), |n| 2 + n + 2)
        } else if line_start && c == '#' {
            // To the line's end, past `\` continuations.
            let mut n = 0;
            loop {
                match rest[n..].find('\n') {
                    Some(k) if rest[..n + k].trim_end_matches('\r').ends_with('\\') => n += k + 1,
                    Some(k) => break n + k,
                    None => break rest.len(),
                }
            }
        } else {
            0
        };
        if skip > 0 {
            body.push_str(&rest[..skip]);
            i += skip;
            line_start = false;
            continue;
        }
        let boundary = !src[..i].chars().next_back().is_some_and(ident_char);
        let word = LIFTED
            .into_iter()
            .find(|w| rest.starts_with(w) && rest[w.len()..].starts_with(|ch: char| ch.is_whitespace() || ch == '/'));
        if depth == 0
            && boundary
            && let Some(word) = word
            && let Some(end) = statement_end(src, i + word.len())
        {
            let decl = words(&src[i + word.len()..end]);
            let instead = match word {
                "uniform" => {
                    uniforms.declare(&decl);
                    Some(String::new())
                }
                "precision" => Some(String::new()),
                _ => declare(word, &decl),
            };
            if let Some(instead) = instead {
                body.push_str(&instead);
                // The lines it spanned stay.
                body.extend(std::iter::repeat_n('\n', src[i..end].matches('\n').count()));
                i = end + 1;
                line_start = false;
                continue;
            }
        }
        match c {
            '{' | '(' => depth += 1,
            '}' | ')' => depth -= 1,
            _ => {}
        }
        if c == '\n' {
            line_start = true;
        } else if !c.is_whitespace() {
            line_start = false;
        }
        body.push(c);
        i += c.len_utf8();
    }
    Rewritten { body, uniforms }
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

/// What naga says of a rewritten shader, if it refuses it.
#[cfg(test)]
fn naga_errors(stage: naga::ShaderStage, v: &Vulkan) -> Option<String> {
    let module = match naga::front::glsl::Frontend::default().parse(&naga::front::glsl::Options::from(stage), &v.code) {
        Ok(m) => m,
        Err(e) => return Some(e.emit_to_string(&v.code)),
    };
    let mut validator =
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default());
    validator.validate(&module).err().map(|e| e.emit_to_string(&v.code))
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

    /// Declarations found as statements: the forms a line-by-line reading broke on, and the ones
    /// that look like declarations and aren't.
    #[test]
    fn declarations_are_statements_not_lines() {
        let v = to_vulkan(
            "precision\thighp float;\nuniform\tfloat a; uniform highp vec2 b, c;\nuniform vec3 // x\n  d;\n\
             uniform /* y */ bool e;\nuniform bvec3 f;\nuniform samplerCube g;\nuniform sampler2D h;\n\
             #define UNIFORM uniform float z;\n// uniform float no;\n/* uniform float no2; */\n\
             void main() { float uniformity = 1.0; gl_FragColor = vec4(a + b.x + c.y + d.z + uniformity) \
             + (e && f.z ? 1.0 : 0.0) + textureCube(g, vec3(1.0)) + texture2D(h, b); }",
        );
        for member in ["  float a;", "  vec2 b;", "  vec2 c;", "  vec3 d;", "  int e_i;", "  ivec3 f_i;"] {
            assert!(v.code.contains(&format!("{member}\n")), "{member} in {}", v.code);
        }
        assert!(v.code.contains("#define f bvec3(f_i)"));
        assert_eq!(
            (v.bools.clone(), v.samplers.clone(), v.cubes.clone()),
            (vec!["e".to_owned(), "f".to_owned()], vec!["g".to_owned(), "h".to_owned()], vec![true, false])
        );
        for kept in
            ["#define UNIFORM uniform float z;", "// uniform float no;", "/* uniform float no2; */", "uniformity"]
        {
            assert!(v.code.contains(kept), "{kept}");
        }
        assert!(!v.code.contains("float no;\n  "), "nothing from a comment in the block");
        // The code's lines don't move: `void main` stays on line 12 of the body.
        let body = v.code.split_once("#define h ").unwrap().1.split_once('\n').unwrap().1;
        assert!(body.lines().nth(11).unwrap().starts_with("void main"), "{body}");
        assert_eq!(naga_errors(naga::ShaderStage::Fragment, &v), None);
    }

    /// Every preset stage and node shader, wrapped as the browser wraps it, rewritten, parsed and
    /// validated by naga.
    #[test]
    fn every_preset_stage_compiles_through_naga() {
        let mut failed = Vec::new();
        let mut n = 0;
        for p in presets::all().iter().chain(presets::node_shaders()) {
            for (i, stage) in p.stages.iter().enumerate() {
                n += 1;
                let v = to_vulkan(&wrap(&stage.code, true, &p.defs));
                if let Some(e) = naga_errors(naga::ShaderStage::Fragment, &v) {
                    failed.push(format!("{} stage {i}: {e}", p.id));
                }
            }
        }
        assert!(n >= 48, "{n} stages");
        assert!(failed.is_empty(), "{}", failed.join("\n"));
    }
}
