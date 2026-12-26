//! Depth to 3D's objects (`registry/3d/depth-mesh-3d`, `depthMeshStates`): a live group showing
//! the point cloud (a `Points` drawn by the node's `ShaderMaterial`, whose uniforms are the point
//! size, the scatter, the time and the colour or picture) or the relief (a `Mesh` with a
//! flat-shaded `MeshStandardMaterial`), each geometry replaced as it's rebuilt, all freed with the
//! node.

use super::points::empty_geometry;
use super::{Item, Three, attribute, color, handle, id_of, u32_numbers};
use latch_value::{Map, Value};

/// `DepthMeshState`'s three.js side.
#[derive(Debug)]
pub struct DepthMeshRig {
    pub group: u32,
    pub points: u32,
    pub points_material: u32,
    pub relief: u32,
    pub relief_material: u32,
}

/// A `BufferGeometry` of these attributes (each `BufferAttribute(array, itemSize)`), and an index.
fn geometry(attributes: &[(&str, usize, Vec<f32>)], index: Option<&[u32]>) -> Item {
    let mut g = empty_geometry();
    let mut attrs = Map::new();
    let mut buffers = Map::new();
    for (name, size, array) in attributes {
        attrs.insert((*name).into(), attribute(*size, array));
        buffers.insert((*name).into(), Value::f32s(array.clone()));
    }
    g.props.insert("attributes".into(), Value::object(attrs));
    if let Some(index) = index {
        g.props.insert("index".into(), u32_numbers(index));
        // Whole, for the renderer and Pick 3D (the description hashes a long one).
        buffers.insert("index".into(), Value::f32s(index.iter().map(|i| *i as f32).collect()));
    }
    // What a renderer draws, which the description doesn't write.
    g.props.insert("buffers".into(), Value::object(buffers));
    g
}

impl Three {
    /// `create()`: the points' material (its uniforms as made), the points and the relief on empty
    /// geometries, and the live group holding the points.
    pub fn depth_mesh_rig(&mut self) -> DepthMeshRig {
        let points_material = self.make("ShaderMaterial");
        let mut u = Map::new();
        for (k, v) in [
            ("uSize", Value::Num(0.02)),
            ("uScale", Value::Num(300.0)),
            ("uScatter", Value::Num(0.0)),
            ("uTime", Value::Num(0.0)),
            ("uMap", Value::Null),
            ("uHasMap", Value::Bool(false)),
            ("uDecode", Value::Bool(false)),
            ("uColor", color::value(color::new(&Value::Str("#9ad7ff".into())))),
        ] {
            u.insert(k.into(), v);
        }
        if let Some(m) = self.get_mut(points_material) {
            m.set("uniforms", Value::object(u));
        }
        let points_geometry = self.insert(empty_geometry());
        let points = self.make("Points");
        if let Some(p) = self.get_mut(points) {
            p.set("geometry", handle(points_geometry));
            p.set("material", handle(points_material));
        }
        let relief_geometry = self.insert(empty_geometry());
        let relief_material = self.make("MeshStandardMaterial");
        if let Some(m) = self.get_mut(relief_material) {
            m.set("color", color::value(color::new(&Value::Str("#d8d2c4".into()))));
            m.set("roughness", Value::Num(0.8));
            m.set("flatShading", Value::Bool(true));
        }
        let relief = self.make("Mesh");
        if let Some(r) = self.get_mut(relief) {
            r.set("geometry", handle(relief_geometry));
            r.set("material", handle(relief_material));
            r.set("castShadow", Value::Bool(true));
            r.set("receiveShadow", Value::Bool(true));
        }
        let group = self.make("Group");
        self.live.insert(group);
        self.add(group, points);
        DepthMeshRig { group, points, points_material, relief, relief_material }
    }

    /// `if (shown.parent !== st.group) { st.group.clear(); st.group.add(shown) }`.
    pub fn depth_mesh_show(&mut self, rig: &DepthMeshRig, shown: u32) {
        if self.parent(shown) == Some(rig.group) {
            return;
        }
        let children = self.get(rig.group).map(|g| g.children.clone()).unwrap_or_default();
        for c in children {
            self.remove(rig.group, c);
        }
        self.add(rig.group, shown);
    }

    /// `obj.scale.setScalar(s)`.
    pub fn set_scalar_scale(&mut self, obj: u32, s: f64) {
        if let Some(o) = self.get_mut(obj) {
            o.set_nums("scale", &[s, s, s]);
        }
    }

    /// The points' uniform `key`'s value.
    pub fn depth_mesh_uniform(&self, rig: &DepthMeshRig, key: &str) -> Value {
        match self.get(rig.points_material).map(|m| m.get("uniforms")) {
            Some(Value::Object(u)) => u.get(key).cloned().unwrap_or(Value::Undefined),
            _ => Value::Undefined,
        }
    }

    /// `u[key].value = v`.
    pub fn set_depth_mesh_uniform(&mut self, rig: &DepthMeshRig, key: &str, v: Value) {
        let Some(m) = self.get_mut(rig.points_material) else { return };
        let mut u = match m.get("uniforms") {
            Value::Object(u) => (**u).clone(),
            _ => Map::new(),
        };
        u.insert(key.into(), v);
        m.set("uniforms", Value::object(u));
    }

    /// The relief's material: its map (`rm.map = tex ?? null` when it changed) and colour.
    pub fn depth_mesh_relief_look(&mut self, rig: &DepthMeshRig, map: Option<u32>, tint: &str) {
        let Some(m) = self.get_mut(rig.relief_material) else { return };
        if id_of(m.get("map")) != map {
            m.set("map", map.map_or(Value::Null, handle));
        }
        let c = color::set(color::of(m.get("color")), &Value::Str(tint.into()));
        m.set("color", color::value(c));
    }

    /// `swapGeometry(st.points, g)` with the cloud's positions and texture coordinates (`aUv`).
    pub fn depth_mesh_cloud(&mut self, rig: &DepthMeshRig, positions: Vec<f32>, uv: Vec<f32>) {
        let g = self.insert(geometry(&[("position", 3, positions), ("aUv", 2, uv)], None));
        self.swap_geometry(rig.points, g);
    }

    /// `swapGeometry(st.relief, g)` with the solid's positions, texture coordinates and index.
    pub fn depth_mesh_relief(&mut self, rig: &DepthMeshRig, positions: Vec<f32>, uv: Vec<f32>, index: &[u32]) {
        let g = self.insert(geometry(&[("position", 3, positions), ("uv", 2, uv)], Some(index)));
        self.swap_geometry(rig.relief, g);
    }

    /// `obj.geometry = geometry`, the old one freed.
    fn swap_geometry(&mut self, obj: u32, geometry: u32) {
        let old = self.get(obj).and_then(|o| id_of(o.get("geometry")));
        if let Some(o) = self.get_mut(obj) {
            o.set("geometry", handle(geometry));
        }
        if let Some(old) = old {
            self.free(old);
        }
    }

    /// `depthMeshStates`' dispose: the group out of its parent, the geometries and materials
    /// freed (and the objects, which JavaScript lets go of with them).
    pub fn free_depth_mesh_rig(&mut self, rig: DepthMeshRig) {
        if let Some(p) = self.parent(rig.group) {
            self.remove(p, rig.group);
        }
        let parts: Vec<u32> = [rig.points, rig.relief]
            .iter()
            .filter_map(|o| self.get(*o).and_then(|o| id_of(o.get("geometry"))))
            .collect();
        for id in parts.into_iter().chain([rig.points_material, rig.relief_material, rig.points, rig.relief, rig.group])
        {
            self.free(id);
        }
    }
}
