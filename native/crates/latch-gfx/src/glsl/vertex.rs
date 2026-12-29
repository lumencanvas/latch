//! Shader's own vertex code, as three compiles a `ShaderMaterial`'s for the app's quad.
//!
//! three writes the attributes and matrices before the code; here they're this file's [`HEAD`],
//! the matrices as constants, since the quad and the camera looking at it never move. [`TAIL`] is
//! the `main` that calls the code's own and turns GL's clip space (y up the picture, z from -w)
//! into wgpu's, with y flipped as every render's is (texel row 0 is the bottom of the picture).

use super::{Rewritten, Varying, Vulkan, each_name, rewrite};

/// The bind group the vertex stage's uniforms and textures are in (the fragment stage's is 0): the
/// two may name different ones.
pub const SET: u32 = 1;

/// `PlaneGeometry(2, 2)`: position, normal and uv, a row a corner.
pub const CORNERS: [[f32; 8]; 4] = [
    [-1.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 1.0],
    [1.0, 1.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0],
    [-1.0, -1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0],
    [1.0, -1.0, 0.0, 0.0, 0.0, 1.0, 1.0, 0.0],
];

/// Its two triangles.
pub const INDICES: [u16; 6] = [0, 2, 1, 2, 3, 1];

/// The camera is `OrthographicCamera(-1, 1, 1, -1, 0.1, 10)` at z = 1. naga's indices are unsigned,
/// GL's aren't.
const HEAD: &str = "\
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
#define gl_VertexID int(gl_VertexIndex)
#define gl_InstanceID int(gl_InstanceIndex)
const mat4 modelMatrix = mat4(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0);
const mat4 modelViewMatrix = mat4(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, -1.0, 1.0);
const mat4 projectionMatrix = mat4(1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, -0.2020202, 0.0, 0.0, 0.0, -1.020202, 1.0);
const mat3 normalMatrix = mat3(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);
#define main latch_vertex_main";

const TAIL: &str = "
#undef main
void main() {
  latch_vertex_main();
  gl_Position = vec4(gl_Position.x, -gl_Position.y, (gl_Position.z + gl_Position.w) * 0.5, gl_Position.w);
}
";

/// What [`super::to_vulkan`] is for a fragment shader, for `src`, a vertex shader's code; and the
/// varyings it hands on, for the fragment stage ([`super::fragment`]).
pub fn vertex(src: &str) -> (Vulkan, Vec<Varying>) {
    let mut varyings: Vec<Varying> = Vec::new();
    let mut next = 0;
    let Rewritten { body, uniforms } = rewrite(src, |word, decl| match word {
        "varying" | "out" => Some(each_name(decl, |ty, name, slots| {
            let at = next;
            next += slots;
            varyings.push(Varying { name: name.split('[').next().unwrap_or(name).trim().to_owned(), location: at });
            format!("layout(location = {at}) out {ty} {name};")
        })),
        // One the quad doesn't have: GL reads an attribute no buffer feeds as (0, 0, 0, 1).
        "attribute" | "in" => Some(each_name(decl, |ty, name, _| match ty {
            "float" => format!("float {name} = 0.0;"),
            "vec2" | "vec3" => format!("{ty} {name} = {ty}(0.0);"),
            _ => format!("{ty} {name} = {ty}(0.0, 0.0, 0.0, 1.0);"),
        })),
        _ => None,
    });
    let head = format!("{HEAD}\n{}", super::CAMERA);
    let code = format!("{}{TAIL}", base_level(&super::texture_calls(&body)));
    (uniforms.vulkan(SET, &head, &code), varyings)
}

/// `texture(s, p)` to `textureLod(s, p, 0.0)`: a vertex shader has no neighbours to tell a mip
/// level by, and GL reads the base one.
fn base_level(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    // Whether each bracket open so far is a lookup's.
    let mut open = Vec::new();
    let mut rest = s;
    let mut before = ' ';
    while let Some(c) = rest.chars().next() {
        if !super::ident_char(before)
            && let Some(after) = rest.strip_prefix("texture")
            && let Some(args) = after.trim_start().strip_prefix('(')
        {
            out.push_str("textureLod(");
            open.push(true);
            before = '(';
            rest = args;
            continue;
        }
        match c {
            '(' => open.push(false),
            ')' if open.pop() == Some(true) => out.push_str(", 0.0"),
            _ => {}
        }
        out.push(c);
        before = c;
        rest = &rest[c.len_utf8()..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::{fragment, naga_errors, to_vulkan, wrap};
    use super::*;
    use naga::ShaderStage;

    const MAIN: &str = "void mainImage(out vec4 c, in vec2 f) { c = vec4(f, 0.0, 1.0); }";

    #[test]
    fn lookups_read_the_base_level() {
        assert_eq!(base_level("texture(a, texture (b, (p)).xy)"), "textureLod(a, textureLod(b, (p), 0.0).xy, 0.0)");
        assert_eq!(base_level("mytexture(x) textureLod(a, p, 1.0)"), "mytexture(x) textureLod(a, p, 1.0)");
    }

    /// What three gives a vertex shader, all of it used, with uniforms of its own, a varying more
    /// than one place wide, and ES 3.0's words for the same things.
    #[test]
    fn a_vertex_shader_has_what_three_gives_it() {
        let (v, varyings) = vertex(
            "precision highp float;\nuniform float iTime, u_amount;\nuniform bool u_on;\nuniform sampler2D u_map;\n\
             attribute vec4 tangent;\nin vec3 color;\nvarying vec2 vUv, vMoved;\nvarying highp float vEdges[3];\n\
             out vec3 vNormal; flat out int vCorner;\n\
             void push(in vec3 from, out vec3 to) { to = from + normal * u_amount; }\n\
             void main(void) {\n  vUv = uv; vMoved = position.xy; vEdges[0] = tangent.w; vEdges[1] = color.x;\n\
             vEdges[2] = isOrthographic ? cameraPosition.z : 0.0;\n  vNormal = normalMatrix * normal; vCorner = gl_VertexID;\n\
             vec3 p; push(position, p);\n  if (u_on) p.z += texture2D(u_map, uv).r * sin(iTime);\n\
             gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);\n\
             gl_Position += (projectionMatrix * viewMatrix * modelMatrix * vec4(0.0)) * 0.0;\n}",
        );
        assert_eq!(naga_errors(ShaderStage::Vertex, &v), None, "{}", v.code);
        let at: Vec<_> = varyings.iter().map(|v| (v.name.as_str(), v.location)).collect();
        assert_eq!(at, [("vUv", 0), ("vMoved", 1), ("vEdges", 2), ("vNormal", 5), ("vCorner", 6)]);
        assert_eq!((v.samplers.clone(), v.bools.clone()), (vec!["u_map".to_owned()], vec!["u_on".to_owned()]));
        assert!(v.code.contains("layout(set = 1, binding = 0) uniform"), "{}", v.code);
    }

    /// The fragment stage takes each varying from where the vertex stage put it, whatever order it
    /// names them in; one it only declares needn't be there; one it reads must be.
    #[test]
    fn varyings_meet_by_name() {
        let (_, varyings) = vertex("varying float a; varying vec2 b; void main() { gl_Position = vec4(1.0); }");
        let f = fragment(
            "varying vec2 b, unread; varying float a; void main() { gl_FragColor = vec4(b, a, 1.0); }",
            &varyings,
        )
        .unwrap();
        assert!(f.code.contains("layout(location = 1) in vec2 b;"), "{}", f.code);
        assert!(f.code.contains("layout(location = 0) in float a;"), "{}", f.code);
        assert!(!f.code.contains("unread"), "{}", f.code);
        assert_eq!(naga_errors(ShaderStage::Fragment, &f), None);
        // Shadertoy's wrapping reads `vUv`.
        let missing = fragment(&wrap(MAIN, true, &[]), &varyings).unwrap_err();
        assert!(missing.contains("vUv"), "{missing}");
        assert_eq!(naga_errors(ShaderStage::Fragment, &to_vulkan(&wrap(MAIN, true, &[]))), None);
    }
}
