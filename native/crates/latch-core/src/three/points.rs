//! Points 3D's object (`registry/3d/points-3d`, `pointsStates`): a `THREE.Points` whose geometry
//! holds one interleaved buffer (x, y, z, w a point, three of them read), its material a
//! `PointsMaterial` drawn with a soft dot (a 64 × 64 canvas), all freed with the node.

use super::{Item, Three, f32_numbers, handle};
use latch_value::{Map, Value, strict_eq};
use std::sync::Arc;

/// `PointsState`: the arena's objects, and what the last upload was.
#[derive(Debug)]
pub struct PointsRig {
    pub points: u32,
    pub geometry: u32,
    pub material: u32,
    pub sprite: u32,
    /// `st.array`: the buffer's numbers, null until the first upload.
    pub array: Option<Vec<f32>>,
    /// `st.version`: -1 until an upload, and after a new buffer.
    pub version: Value,
    /// `st.source`: the numbers last copied in, by identity.
    pub source: Option<Arc<Vec<f32>>>,
}

/// A `BufferGeometry` of no attributes (three's `new BufferGeometry()`).
pub(super) fn empty_geometry() -> Item {
    let mut props = Map::new();
    props.insert("attributes".into(), Value::object(Map::new()));
    props.insert("drawRange".into(), Value::array(vec![Value::Num(0.0), Value::Num(f64::INFINITY)]));
    Item { kind: "BufferGeometry".into(), props, parent: None, children: Vec::new() }
}

/// The `position` attribute over an interleaved buffer of stride 4 (`InterleavedBufferAttribute(
/// inter, 3, 0)`): its count is the buffer's, `length / 4`, and its array the whole buffer.
fn interleaved_position(array: &[f32]) -> Value {
    let mut a = Map::new();
    a.insert("itemSize".into(), Value::Num(3.0));
    a.insert("count".into(), Value::Num(array.len() as f64 / 4.0));
    a.insert("normalized".into(), Value::Bool(false));
    a.insert("array".into(), f32_numbers(array));
    let mut attributes = Map::new();
    attributes.insert("position".into(), Value::object(a));
    Value::object(attributes)
}

impl Three {
    /// A soft round sprite as Points and Particles draw one: a 64 × 64 canvas filled with a radial
    /// gradient, white fading out through `mid` at 0.4, as a `CanvasTexture` (described by what
    /// was done to its canvas, as the recorders log it, with the case's next gradient).
    pub(crate) fn radial_sprite(&mut self, mid: &str) -> u32 {
        self.gradients += 1;
        let name = format!("handle:gradient#{}", self.gradients);
        let sprite = self.make("CanvasTexture");
        if let Some(t) = self.get_mut(sprite) {
            let op = |items: Vec<Value>| Value::array(items);
            let (s, n) = (|v: &str| Value::Str(v.into()), Value::Num);
            let grad = || Value::Opaque(name.as_str().into());
            let stop = |at: f64, c: &str| op(vec![s("addColorStop"), grad(), n(at), s(c)]);
            let mut image = Map::new();
            image.insert("canvas".into(), op(vec![n(64.0), n(64.0)]));
            let ops = vec![
                op(vec![s("height"), n(64.0)]),
                op(vec![s("width"), n(64.0)]),
                op(vec![s("createRadialGradient"), grad(), n(32.0), n(32.0), n(0.0), n(32.0), n(32.0), n(32.0)]),
                stop(0.0, "rgba(255,255,255,1)"),
                stop(0.4, mid),
                stop(1.0, "rgba(255,255,255,0)"),
                op(vec![s("set"), s("fillStyle"), grad()]),
                op(vec![s("fillRect"), n(0.0), n(0.0), n(64.0), n(64.0)]),
            ];
            image.insert("ops".into(), Value::array(ops));
            t.set("image", Value::object(image));
        }
        sprite
    }

    /// `create()`: the dot's canvas texture (sRGB), the material, the empty geometry, the points.
    pub fn points_rig(&mut self) -> PointsRig {
        let geometry = self.insert(empty_geometry());
        let sprite = self.radial_sprite("rgba(255,255,255,0.8)");
        if let Some(t) = self.get_mut(sprite) {
            t.set("colorSpace", Value::Str("srgb".into()));
            // A host that draws makes the dot itself (not described).
            let mut kept = Map::new();
            kept.insert("sprite".into(), Value::Str("points-dot".into()));
            t.set("buffers", Value::object(kept));
        }
        let material = self.make("PointsMaterial");
        if let Some(m) = self.get_mut(material) {
            m.set("size", Value::Num(0.03));
            m.set("sizeAttenuation", Value::Bool(true));
            m.set("map", handle(sprite));
            m.set("transparent", Value::Bool(true));
            m.set("depthWrite", Value::Bool(false));
        }
        let points = self.make("Points");
        if let Some(p) = self.get_mut(points) {
            p.set("geometry", handle(geometry));
            p.set("material", handle(material));
        }
        PointsRig { points, geometry, material, sprite, array: None, version: Value::Num(-1.0), source: None }
    }

    /// `setDrawRange(0, count)` on the points' geometry as it is.
    pub fn points_draw_range(&mut self, rig: &PointsRig, count: Value) {
        if let Some(g) = self.get_mut(rig.geometry) {
            g.set("drawRange", Value::array(vec![Value::Num(0.0), count]));
        }
    }

    /// `upload(st, data, count, version)`: a new geometry and buffer when the length changes (the
    /// old geometry freed), then, unless this is the buffer last copied at the same version, the
    /// numbers copied in and the draw range set.
    pub fn points_upload(&mut self, rig: &mut PointsRig, data: &Arc<Vec<f32>>, count: Value, version: Value) {
        if rig.array.as_ref().is_none_or(|a| a.len() != data.len()) {
            self.free(rig.geometry);
            let array = vec![0.0; data.len()];
            let mut g = empty_geometry();
            g.props.insert("attributes".into(), interleaved_position(&array));
            rig.geometry = self.insert(g);
            if let Some(p) = self.get_mut(rig.points) {
                p.set("geometry", handle(rig.geometry));
            }
            rig.array = Some(array);
            rig.version = Value::Num(-1.0);
        }
        if strict_eq(&version, &rig.version) && rig.source.as_ref().is_some_and(|s| Arc::ptr_eq(s, data)) {
            return;
        }
        rig.source = Some(data.clone());
        let array = rig.array.as_mut().expect("made above");
        array.copy_from_slice(data);
        let attributes = interleaved_position(array);
        // The buffer itself, for a host that draws it (not described: the attribute's array is
        // its hash past 48 numbers).
        let mut kept = Map::new();
        kept.insert("position".into(), Value::f32s(array.clone()));
        if let Some(g) = self.get_mut(rig.geometry) {
            g.set("attributes", attributes);
            g.set("buffers", Value::object(kept));
        }
        self.points_draw_range(rig, count);
        rig.version = version;
    }

    /// `pointsStates`' dispose: the points out of their parent, the geometry, material and dot freed.
    pub fn free_points_rig(&mut self, rig: PointsRig) {
        if let Some(p) = self.parent(rig.points) {
            self.remove(p, rig.points);
        }
        for id in [rig.geometry, rig.material, rig.sprite, rig.points] {
            self.free(id);
        }
    }
}
