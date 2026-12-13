//! The host's shader renderer: what `ThreeShaderRenderer` (`services/visual/ThreeShaderRenderer.ts`)
//! is to the effect nodes (docs/agents/plans/N4_GRAPHICS_2026-12.md §4). A node reaches it through
//! [`crate::net::Net::gfx`]; a host without one gives `None`, and the nodes render nothing, as with
//! a lost context.
//!
//! A texture is a handle, `handle:texture#<name>`: a render's output is named `<render id>/<n>`, the
//! n-th target made for that id, as [`Targets`] names them, so a replay and a real renderer name
//! them alike.

use latch_value::Value;
use latch_value::number::number_to_string;
use std::collections::HashMap;

/// A uniform's value as a node sets it (`ThreeShaderUniform.value`).
#[derive(Debug, Clone, PartialEq)]
pub enum UniformValue {
    /// `float`, `int`.
    Num(f64),
    Bool(bool),
    /// `vec2`, `vec3`, `vec4`, `vec3[]` (flat).
    Nums(Vec<f64>),
    /// `sampler2D`: a texture, or none (the renderer binds its blank texture).
    Texture(Option<Value>),
}

/// `{ name, type, value }`, one uniform a render sets.
#[derive(Debug, Clone, PartialEq)]
pub struct Uniform {
    pub name: String,
    /// The GLSL type: `float`, `int`, `bool`, `vec2`, `vec3`, `vec4`, `vec3[]`, `sampler2D`.
    pub ty: &'static str,
    pub value: UniformValue,
}

/// A uniform the renderer declares and defaults at compile (`GlslUniformDef`).
#[derive(Debug, Clone, PartialEq)]
pub struct UniformDef {
    pub name: String,
    pub ty: String,
    pub default: Value,
    /// An array's length (`vec3 name[count]`).
    pub count: Option<f64>,
}

/// A texture's pixels: RGBA8, rows bottom first (as WebGL's `readPixels` gives them).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pixels {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// A compiled shader (the material), as the host knows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Shader(pub u64);

/// The renderer's calls the effect nodes make, and the host's own.
pub trait Gfx: Send {
    /// `setTime(t)`: the time `iTime` reads.
    fn set_time(&mut self, t: f64);
    /// `compileShader(code, undefined, true, defs)`: a Shadertoy-mode fragment shader, its
    /// uniforms declared in `code`, defaulted from `defs`. The error message on failure.
    fn compile(&mut self, code: &str, defs: &[UniformDef]) -> Result<Shader, String>;
    /// `render(shader, uniforms, id, width, height)`: into `id`'s render target at that size (512
    /// on a side not given), the built-in uniforms set; the texture, or `None` (context lost).
    fn render(
        &mut self,
        shader: Shader,
        uniforms: &[Uniform],
        id: &str,
        width: Option<f64>,
        height: Option<f64>,
    ) -> Option<Value>;
    /// A texture's size (`image.width`, `image.height`); `None` when `v` isn't a texture.
    fn texture_size(&self, v: &Value) -> Option<(f64, f64)>;
    /// `gcRenderTargets(isOwned)`: free the targets of render ids no longer owned.
    fn gc_render_targets(&mut self, owned: &dyn Fn(&str) -> bool);
    /// A texture's pixels, for the host (a picture written out, a window), not the nodes. `None`
    /// for a texture it doesn't hold, or a renderer that can't read back.
    fn pixels(&mut self, _texture: &Value) -> Option<Pixels> {
        None
    }
}

/// A texture's handle.
pub fn texture(name: &str) -> Value {
    Value::Opaque(format!("handle:texture#{name}"))
}

/// The name in a texture's handle, if `v` is one.
pub fn texture_name(v: &Value) -> Option<&str> {
    match v {
        Value::Opaque(s) => s.strip_prefix("handle:texture#"),
        _ => None,
    }
}

/// The renderer's own bookkeeping, which a node can see: the render targets (one per render id
/// and size, `${id}_${w}_${h}`, a new size freeing the old), what each texture is called and how
/// big it is (a freed one keeps its `image`), the time and `iFrame`, which counts every render.
#[derive(Debug, Default)]
pub struct Targets {
    pub time: f64,
    pub frame: f64,
    /// Target key → its texture's name, in creation order (`renderTargets`).
    targets: indexmap::IndexMap<String, String>,
    /// Render id → its current target key, in first-use order (`renderTargetKeyByNode`).
    key_of: indexmap::IndexMap<String, String>,
    /// How many targets each render id has had.
    made: HashMap<String, u64>,
    sizes: HashMap<String, (f64, f64)>,
    outside: std::collections::HashSet<String>,
}

/// `renderer.render`'s default output size.
pub const DEFAULT_SIZE: f64 = 512.0;

impl Targets {
    /// A texture from outside the renderer (an upstream node's output in a story), by name.
    pub fn outside(&mut self, name: &str, w: f64, h: f64) {
        self.sizes.insert(name.to_owned(), (w, h));
        self.outside.insert(name.to_owned());
    }

    /// Whether texture `name` is still held: a target not yet freed, or one from outside.
    pub fn holds(&self, name: &str) -> bool {
        self.outside.contains(name) || self.targets.values().any(|n| n == name)
    }

    pub fn size(&self, v: &Value) -> Option<(f64, f64)> {
        self.sizes.get(texture_name(v)?).copied()
    }

    /// `getOrCreateRenderTarget(id, w, h)`: the target's texture, and whether it's new.
    pub fn target(&mut self, id: &str, w: f64, h: f64) -> (Value, bool) {
        let key = format!("{id}_{}_{}", number_to_string(w), number_to_string(h));
        if let Some(name) = self.targets.get(&key) {
            return (texture(name), false);
        }
        if let Some(prev) = self.key_of.get(id)
            && *prev != key
        {
            let prev = prev.clone();
            self.targets.shift_remove(&prev);
        }
        let n = self.made.entry(id.to_owned()).or_insert(0);
        *n += 1;
        let name = format!("{id}/{n}");
        self.sizes.insert(name.clone(), (w, h));
        self.targets.insert(key.clone(), name.clone());
        self.key_of.insert(id.to_owned(), key);
        (texture(&name), true)
    }

    /// `gcRenderTargets(isOwned)`: the render ids freed, in order.
    pub fn gc(&mut self, owned: &dyn Fn(&str) -> bool) -> Vec<String> {
        let gone: Vec<(String, String)> =
            self.key_of.iter().filter(|(id, _)| !owned(id)).map(|(id, k)| (id.clone(), k.clone())).collect();
        for (id, key) in &gone {
            self.targets.shift_remove(key);
            self.key_of.shift_remove(id);
        }
        gone.into_iter().map(|(id, _)| id).collect()
    }
}

/// `shaderCacheKeyOwned(key, validNodeIds)`: `key` is a live node's id, or starts with one and `_`
/// (a node's own passes, `${id}_p0`). Asked of `valid` for each prefix ending before a `_`.
pub fn render_id_owned(key: &str, valid: &dyn Fn(&str) -> bool) -> bool {
    valid(key) || key.match_indices('_').any(|(i, _)| valid(&key[..i]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_target_per_id_and_size_and_a_resize_frees_the_old_one() {
        let mut t = Targets::default();
        assert_eq!(t.target("a", 4.0, 4.0), (texture("a/1"), true));
        assert_eq!(t.target("a", 4.0, 4.0), (texture("a/1"), false));
        assert_eq!(t.target("a", 8.0, 4.0), (texture("a/2"), true));
        // Back to the first size: a third target, not the first.
        assert_eq!(t.target("a", 4.0, 4.0), (texture("a/3"), true));
        assert_eq!(t.size(&texture("a/2")), Some((8.0, 4.0)), "a freed texture keeps its size");
        t.target("a_p0", 2.0, 2.0);
        t.target("b", 1.0, 1.0);
        assert_eq!(t.gc(&|id| id == "b"), ["a", "a_p0"]);
        assert!(!t.target("b", 1.0, 1.0).1, "b kept its target");
    }

    #[test]
    fn a_pass_belongs_to_its_node() {
        let valid = |id: &str| id == "n_1";
        assert!(render_id_owned("n_1", &valid));
        assert!(render_id_owned("n_1_p0", &valid));
        assert!(!render_id_owned("n", &valid));
        assert!(!render_id_owned("n_10_p0", &valid));
    }
}
