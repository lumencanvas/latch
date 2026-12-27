//! Gaussian Splat's objects (`registry/3d/splat-3d`, `splatStates`; `services/visual/splats`): the
//! node's group, live (Group 3D holds it rather than a copy), which holds the splats once they
//! have loaded and the hook, an empty mesh drawing nothing that puts Spark's renderer in whatever
//! scene draws it. The splats are Spark's `SplatMesh`, an `Object3D` to three, described with how
//! many there are and how they're faded and tinted.

use super::{Three, color};
use latch_value::{Map, Value};
use std::f64::consts::PI;

/// `SplatState`: the node's objects, what it loads, and how the last load went.
#[derive(Debug, Clone, Default)]
pub struct SplatNode {
    pub group: u32,
    pub hook: Option<u32>,
    pub mesh: Option<u32>,
    /// What is loaded or loading (source and format), `''` for nothing.
    pub key: String,
    /// Bumped per load: a load finishing after a newer one, or after Stop, is let go of.
    pub generation: u64,
    pub loading: bool,
    /// How much of it is here, 0 to 1, where the host says.
    pub progress: f64,
    pub error: Option<String>,
}

/// How a splat object looks: Flip Upright, Scale, Opacity and Tint as the node sets them.
#[derive(Debug, Clone, Copy)]
pub struct SplatLook<'a> {
    pub flip: bool,
    pub scale: f64,
    pub opacity: f64,
    pub tint: &'a str,
}

/// The description's `splats`: count, opacity and tint.
fn splats(count: f64, opacity: f64, recolor: color::Rgb) -> Value {
    let mut m = Map::new();
    m.insert("count".into(), Value::Num(count));
    m.insert("opacity".into(), Value::Num(opacity));
    m.insert("recolor".into(), color::value(recolor));
    Value::object(m)
}

impl Three {
    /// `create()`: the node's group, named and live.
    pub fn splat_node(&mut self) -> SplatNode {
        let group = self.make("Group");
        if let Some(g) = self.get_mut(group) {
            g.set("name", Value::Str("gaussian-splat".into()));
        }
        self.live.insert(group);
        SplatNode { group, ..SplatNode::default() }
    }

    /// A load's splats (`loadSplat`'s mesh): `count` of them, marked as a splat object, white and
    /// opaque until the node sets its look.
    pub fn splat_mesh(&mut self, count: f64) -> u32 {
        let mesh = self.make("Object3D");
        if let Some(m) = self.get_mut(mesh) {
            m.kind = "SplatMesh".into();
            let mut user = Map::new();
            user.insert("latchSplat".into(), Value::Bool(true));
            m.set("userData", Value::object(user));
            m.set("splats", splats(count, 1.0, [1.0; 3]));
        }
        mesh
    }

    /// `st.group.add(mesh)`, and the hook after it the first time (`sparkHook`): an empty
    /// geometry and the module's one material, which writes nothing.
    pub fn splat_show(&mut self, st: &mut SplatNode, mesh: u32) {
        self.splat_clear(st);
        st.mesh = Some(mesh);
        self.add(st.group, mesh);
        if st.hook.is_none() {
            let material = match self.splat_hook_material {
                Some(m) if self.get(m).is_some() => m,
                _ => {
                    let m = self.make("MeshBasicMaterial");
                    if let Some(it) = self.get_mut(m) {
                        for k in ["colorWrite", "depthWrite", "depthTest"] {
                            it.set(k, Value::Bool(false));
                        }
                    }
                    self.splat_hook_material = Some(m);
                    m
                }
            };
            let geometry = self.insert(super::points::empty_geometry());
            let hook = self.make("Mesh");
            if let Some(h) = self.get_mut(hook) {
                h.set("name", Value::Str("spark-hook".into()));
                h.set("geometry", super::handle(geometry));
                h.set("material", super::handle(material));
                h.set("frustumCulled", Value::Bool(false));
            }
            st.hook = Some(hook);
            self.add(st.group, hook);
        }
    }

    /// `clearMesh`: the splats out of the group and let go of.
    pub fn splat_clear(&mut self, st: &mut SplatNode) {
        if let Some(m) = st.mesh.take() {
            self.remove(st.group, m);
            self.free(m);
        }
    }

    /// A load that failed. The old splats stay up while a new source loads; now what shows matches.
    pub fn splat_failed(&mut self, st: &mut SplatNode, why: &str) {
        st.loading = false;
        self.splat_clear(st);
        st.error = Some(format!("Couldn't load the splat: {why}"));
    }

    /// The splats' look, set each frame: Flip Upright turns them half round x, Scale (at least
    /// 0.0001), Opacity (0 to 1), and the Tint read as written (`LinearSRGBColorSpace`: a tint
    /// three can't read leaves the last).
    pub fn splat_look(&mut self, mesh: u32, look: SplatLook<'_>) {
        let Some(m) = self.get(mesh) else { return };
        let last = m.get("splats");
        let count = latch_value::object::get(last, "count").into_owned();
        let recolor = color::of(&latch_value::object::get(last, "recolor"));
        let recolor = color::from_style_linear(look.tint).unwrap_or(recolor);
        let turn = [Value::Num(if look.flip { PI } else { 0.0 }), Value::Num(0.0), Value::Num(0.0)];
        let scale = latch_value::number::js_max(0.0001, look.scale);
        let opacity = latch_value::number::js_min(1.0, latch_value::number::js_max(0.0, look.opacity));
        if let Some(m) = self.get_mut(mesh) {
            // `mesh.rotation.set(flip ? Math.PI : 0, 0, 0)`.
            m.set_rotation(turn);
            m.set_nums("scale", &[scale; 3]);
            m.set("splats", splats(count.as_num().unwrap_or(0.0), opacity, recolor));
        }
    }

    /// The splats' count, 0 with none.
    pub fn splat_count(&self, st: &SplatNode) -> f64 {
        st.mesh
            .and_then(|m| self.get(m))
            .map_or(0.0, |m| latch_value::object::get(m.get("splats"), "count").as_num().unwrap_or(0.0))
    }

    /// The node's dispose: its group out of whatever holds it, its splats and hook (and the hook's
    /// geometry) let go of. The hook's material is the module's and stays.
    pub fn free_splat_node(&mut self, mut st: SplatNode) {
        if let Some(p) = self.parent(st.group) {
            self.remove(p, st.group);
        }
        self.splat_clear(&mut st);
        if let Some(h) = st.hook.take() {
            let geometry = self.get(h).and_then(|it| super::id_of(it.get("geometry")));
            self.free(h);
            if let Some(g) = geometry {
                self.free(g);
            }
        }
        self.live.remove(&st.group);
        self.free(st.group);
    }
}
