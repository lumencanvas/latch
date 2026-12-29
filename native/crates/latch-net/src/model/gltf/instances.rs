//! `GLTFMeshGpuInstancing` (`EXT_mesh_gpu_instancing`): a node whose mesh is drawn many times, each
//! copy placed by its row of the accessors the node names.

use super::typed::{Attr, Data};
use super::{Parser, def, field, index, list, obj};
use latch_core::three::{Three, handle, id_of, math};
use latch_value::{Map, Value};

pub(super) const NAME: &str = "EXT_mesh_gpu_instancing";

/// The attributes that place a copy; the others are its colour or go on the geometry.
const PLACE: [&str; 3] = ["TRANSLATION", "ROTATION", "SCALE"];

impl<'a> Parser<'a> {
    /// The accessors a node's copies are read from, by name. `None` for a node drawn once: no mesh, no
    /// attributes, or a mesh with lines or points in it.
    pub(super) fn instancing(&self, node: &'a Map) -> Result<Option<&'a Map>, String> {
        let Some(m) = index(field(node, "mesh")) else { return Ok(None) };
        let attributes = obj(field(node, "extensions"))
            .and_then(|e| obj(field(e, NAME)))
            .and_then(|e| obj(field(e, "attributes")))
            .filter(|a| !a.is_empty());
        let Some(attributes) = attributes else { return Ok(None) };
        let triangles = |p: &Value| match obj(p).map(|p| field(p, "mode")) {
            Some(Value::Undefined) => true,
            Some(mode) => matches!(mode.as_num(), Some(4.0 | 5.0 | 6.0)),
            None => false,
        };
        let mesh = def(self.doc, "meshes", m)?;
        Ok(list(field(mesh, "primitives")).iter().all(triangles).then_some(attributes))
    }

    /// `createNodeMesh(i)` once the node's own mesh and the accessors have arrived: each mesh of `object`
    /// (one alone, or a group's) made again as copies.
    pub(super) fn instanced(&mut self, three: &mut Three, attributes: &Map, object: u32) -> Result<u32, String> {
        let mut read: Vec<(&str, usize)> = Vec::new();
        for (name, a) in attributes {
            read.push((name, self.accessor(index(a).ok_or("a copy's accessor isn't one")?)?));
        }
        let of = |name: &str| read.iter().find(|(n, _)| *n == name).map(|(_, a)| *a);
        // (Every attribute has as many as the first.)
        let count = read.first().map_or(0, |(_, a)| self.attrs.count(*a) as usize);
        let mut matrices = Vec::with_capacity(count * 16);
        for i in 0..count {
            let row = |name: &str, c: usize| of(name).map(|a| self.attrs.get(a, i, c));
            let position = std::array::from_fn(|c| row(PLACE[0], c).unwrap_or(0.0));
            let turn = std::array::from_fn(|c| row(PLACE[1], c).unwrap_or(if c == 3 { 1.0 } else { 0.0 }));
            let scale = std::array::from_fn(|c| row(PLACE[2], c).unwrap_or(1.0));
            matrices.extend(math::compose(position, turn, scale).map(|x| x as f32));
        }
        let matrices = Value::f32s(matrices);
        let group = three.get(object).is_some_and(|o| o.kind == "Group");
        let meshes =
            if group { three.get(object).map(|o| o.children.clone()).unwrap_or_default() } else { vec![object] };
        let mut made = Vec::with_capacity(meshes.len());
        for mesh in meshes {
            let part = |k: &str| three.get(mesh).and_then(|m| id_of(m.get(k)));
            let g = part("geometry").and_then(|id| self.geometry_of(id)).ok_or("a mesh's geometry isn't here")?;
            // (A VRM's outlined mesh has two.)
            let material = part("material").ok_or("material.clone is not a function")?;
            let own: Vec<(String, usize)> = read
                .iter()
                .filter(|(n, _)| !PLACE.contains(n) && *n != "_COLOR_0")
                .map(|(n, a)| ((*n).to_owned(), self.per_copy(*a)))
                .collect();
            let g = if own.is_empty() {
                g
            } else {
                let mut geometry = self.geometries[g].clone();
                for (name, a) in own {
                    match geometry.attributes.iter_mut().find(|(n, _)| *n == name) {
                        Some(slot) => slot.1 = a,
                        None => geometry.attributes.push((name, a)),
                    }
                }
                self.geometries.push(geometry);
                self.geometries.len() - 1
            };
            // The mesh's own material was made for its geometry once already: three does it again.
            let material = self.final_material(three, "InstancedMesh", material, g);
            let geometry = self.geometry_item(three, g);
            // `Object3D.prototype.copy.call(instancedMesh, mesh)`: what a mesh has of its own isn't copied,
            // and copies have no morph weights (three's `InstancedMesh` makes none).
            let id = three.clone_object(mesh).ok_or("a mesh isn't here")?;
            let Some(item) = three.get_mut(id) else { continue };
            item.kind = "InstancedMesh".into();
            for k in ["bindMode", "bindMatrix", "morphTargetInfluences", "morphTargetDictionary"] {
                item.props.shift_remove(k);
            }
            item.set("geometry", handle(geometry));
            item.set("material", handle(material));
            item.set("count", Value::Num(count as f64));
            item.set("instanceMatrix", matrices.clone());
            if let Some(a) = of("_COLOR_0") {
                let a = self.per_copy(a);
                item.set("instanceColor", self.attrs.array(a).described());
                let rgb = (0..count).flat_map(|i| (0..3).map(move |c| (i, c)));
                item.set(
                    latch_core::three::INSTANCE_COLORS,
                    Value::f32s(rgb.map(|(i, c)| self.attrs.get(a, i, c) as f32).collect()),
                );
            }
            made.push(id);
        }
        if !group {
            return made.first().copied().ok_or_else(|| "a mesh isn't here".into());
        }
        for child in three.get(object).map(|o| o.children.clone()).unwrap_or_default() {
            three.remove(object, child);
        }
        for id in made {
            three.add(object, id);
        }
        Ok(object)
    }

    /// `new InstancedBufferAttribute(attr.array, attr.itemSize, attr.normalized)`: the array as it is, so
    /// an interleaved one's whole buffer.
    fn per_copy(&mut self, a: usize) -> usize {
        let data = Data::Plain(self.attrs.array(a).clone());
        let from = self.attrs.attrs[a].clone();
        self.attrs.add(Attr { data, ..from })
    }
}
