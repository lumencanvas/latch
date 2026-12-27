//! three-vrm's `VRMUtils`, which a loaded VRM goes through (`fromVrm`): the vertices no triangle
//! draws dropped, then the skinned meshes put on as few skeletons as they can share.

use super::typed::{Attr, Data, Geometry, Interleaved, Typed};
use super::{Parser, field, list, subtree};
use latch_core::three::{Three, handle, id_of, math};
use latch_value::number::to_number;
use latch_value::{Map, Value, strict_eq};
use std::collections::HashMap;

impl<'a> Parser<'a> {
    /// The geometry made as `id` (its index in `geometries`).
    pub(super) fn geometry_of(&self, id: u32) -> Option<usize> {
        self.geometry_items.iter().find(|(_, item)| **item == id).map(|(g, _)| *g)
    }

    /// `VRMUtils.removeUnnecessaryVertices`: an indexed mesh whose triangles leave vertices out gets
    /// a geometry of the drawn ones only (and no morph targets when they'd move none of them).
    pub(super) fn drop_unused_vertices(&mut self, three: &mut Three, scene: u32) -> Result<(), String> {
        let mut made: HashMap<usize, u32> = HashMap::new();
        for o in subtree(three, scene) {
            let Some(item) = three.get(o) else { continue };
            if !matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
                continue;
            }
            let Some(old) = id_of(item.get("geometry")) else { continue };
            let Some(g) = self.geometry_of(old) else { continue };
            if self.geometries[g].index.is_none() {
                continue;
            }
            let id = match made.get(&g) {
                Some(&id) => id,
                None => {
                    let Some(compact) = self.compacted(g)? else { continue };
                    self.geometries.push(compact);
                    let mut item = three.get(old).cloned().ok_or("a mesh's geometry isn't there")?;
                    item.parent = None;
                    let id = three.insert(item);
                    self.geometry_items.insert(self.geometries.len() - 1, id);
                    made.insert(g, id);
                    id
                }
            };
            if let Some(item) = three.get_mut(o) {
                item.set("geometry", handle(id));
            }
        }
        // `originalGeometry.dispose()`: what nothing holds isn't described, and goes with the build.
        for g in made.keys() {
            self.geometry_items.remove(g);
        }
        Ok(())
    }

    /// Geometry `g` with only the vertices its index names; none when it names them all.
    fn compacted(&mut self, g: usize) -> Result<Option<Geometry>, String> {
        let geo = self.geometries[g].clone();
        let Some(index) = &geo.index else { return Ok(None) };
        let Some(&(_, position)) = geo.attributes.iter().find(|(n, _)| n == "position") else {
            return Err("Cannot read properties of undefined (reading 'count')".into());
        };
        let count = self.attrs.count(position);
        let mut used = vec![false; count as usize];
        for &v in &index.values {
            let v = v as usize;
            if v >= used.len() {
                used.resize(v + 1, false);
            }
            used[v] = true;
        }
        // Each kept vertex's old place, and each old one's new.
        let kept: Vec<usize> = (0..used.len()).filter(|&i| used[i]).collect();
        if kept.len() as f64 == count {
            return Ok(None);
        }
        let mut place = vec![0.0; used.len()];
        for (new, &old) in kept.iter().enumerate() {
            place[old] = new as f64;
        }
        let index = Typed { comp: index.comp, values: index.values.iter().map(|&v| place[v as usize]).collect() };
        let (attributes, _) = self.kept_vertices(&geo.attributes, &kept);
        let targets: Vec<((String, usize), usize)> = geo
            .morphs
            .iter()
            .flat_map(|(n, list)| list.iter().enumerate().map(|(i, &a)| ((n.clone(), i), a)))
            .collect();
        let (targets, still) = self.kept_vertices(&targets, &kept);
        let mut morphs: Vec<(String, Vec<usize>)> = Vec::new();
        if !still {
            for ((name, i), a) in targets {
                let at = morphs.iter().position(|(n, _)| *n == name).unwrap_or_else(|| {
                    let n = geo.morphs.iter().find(|(n, _)| *n == name).map_or(0, |(_, l)| l.len());
                    morphs.push((name, vec![0; n]));
                    morphs.len() - 1
                });
                morphs[at].1[i] = a;
            }
        }
        Ok(Some(Geometry { attributes, index: Some(index), morphs, groups: geo.groups }))
    }

    /// `attributes` with only the `kept` vertices (those on one interleaved buffer first, on one
    /// new one), and whether every number in them is 0.
    fn kept_vertices<K: Clone>(&mut self, attributes: &[(K, usize)], kept: &[usize]) -> (Vec<(K, usize)>, bool) {
        let mut zero = true;
        let mut keep = |from: &Typed, stride: usize| {
            let mut values = Vec::with_capacity(kept.len() * stride);
            for &i in kept {
                for j in 0..stride {
                    let v = from.get(i * stride + j);
                    zero = zero && v == 0.0;
                    values.push(from.comp.store(v));
                }
            }
            Typed { comp: from.comp, values }
        };
        let mut buffers: Vec<(usize, usize)> = Vec::new();
        for &(_, a) in attributes {
            if let Data::Inter(old, _) = self.attrs.attrs[a].data
                && !buffers.iter().any(|(b, _)| *b == old)
            {
                let ib = &self.attrs.interleaved[old];
                let new = Interleaved { array: keep(&ib.array, ib.stride), stride: ib.stride };
                self.attrs.interleaved.push(new);
                buffers.push((old, self.attrs.interleaved.len() - 1));
            }
        }
        let mut out = Vec::with_capacity(attributes.len());
        for &(old, new) in &buffers {
            for (name, a) in attributes {
                let at = &self.attrs.attrs[*a];
                if let Data::Inter(ib, offset) = at.data
                    && ib == old
                {
                    let at = Attr { data: Data::Inter(new, offset), ..at.clone() };
                    out.push((name.clone(), self.attrs.add(at)));
                }
            }
        }
        for (name, a) in attributes {
            let at = &self.attrs.attrs[*a];
            if let Data::Plain(t) = &at.data {
                let at = Attr {
                    data: Data::Plain(keep(t, at.item_size)),
                    item_size: at.item_size,
                    normalized: at.normalized,
                };
                out.push((name.clone(), self.attrs.add(at)));
            }
        }
        (out, zero)
    }

    /// `VRMUtils.combineSkeletons`: the skinned meshes' bones that carry weight gathered into as
    /// few skeletons as their inverse bind matrices allow (equal within 1e-4), each mesh's skin
    /// indices renumbered onto its new skeleton (a copy per skin-index attribute, old skeleton
    /// and new), and each mesh bound to its new skeleton with the identity as its bind matrix.
    pub(super) fn combine_skeletons(&mut self, three: &mut Three, scene: u32) -> Result<(), String> {
        let meshes: Vec<u32> = subtree(three, scene)
            .into_iter()
            .filter(|&o| three.get(o).is_some_and(|i| i.kind == "SkinnedMesh"))
            .collect();
        // A geometry two skinned meshes share: the second gets a shallow copy (the same attributes).
        let mut geometries: Vec<usize> = Vec::new();
        let mut geometry_of_mesh: HashMap<u32, usize> = HashMap::new();
        for &m in &meshes {
            let id = three.get(m).and_then(|i| id_of(i.get("geometry")));
            let Some(mut g) = id.and_then(|id| self.geometry_of(id)) else {
                return Err("Cannot read properties of undefined (reading 'getAttribute')".into());
            };
            if geometries.contains(&g) {
                let copy = self.geometries[g].clone();
                self.geometries.push(copy);
                let ng = self.geometries.len() - 1;
                let original = id.and_then(|id| three.get(id)).cloned();
                let Some(mut item) = original else { continue };
                item.parent = None;
                item.children.clear();
                let nid = three.insert(item);
                self.geometry_items.insert(ng, nid);
                if let Some(it) = three.get_mut(m) {
                    it.set("geometry", handle(nid));
                }
                g = ng;
            }
            geometries.push(g);
            geometry_of_mesh.insert(m, g);
        }
        let attribute = |geo: &Geometry, name: &str| geo.attributes.iter().find(|(n, _)| n == name).map(|(_, a)| *a);
        // Each (skin index, skin weight) pair's indices that carry weight, in the order met.
        let mut used: HashMap<(usize, usize), Vec<f64>> = HashMap::new();
        for &g in &geometries {
            let geo = &self.geometries[g];
            let (Some(si), Some(sw)) = (attribute(geo, "skinIndex"), attribute(geo, "skinWeight")) else {
                return Err("Cannot read properties of undefined (reading 'count')".into());
            };
            let size = self.attrs.attrs[si].item_size;
            let mut seen: Vec<f64> = Vec::new();
            for i in 0..self.attrs.count(si) as usize {
                for j in 0..size {
                    let index = self.attrs.get(si, i, j);
                    if self.attrs.get(sw, i, j) != 0.0
                        && !seen.iter().any(|x| strict_eq(&Value::Num(*x), &Value::Num(index)))
                    {
                        seen.push(index);
                    }
                }
            }
            used.insert((si, sw), seen);
        }
        // Each mesh's bones that carry weight, with their inverses (`listUsedBones`).
        type Bones = Vec<(Value, Value)>;
        let skeleton_of = |three: &Three, m: u32| -> Result<(Vec<Value>, Vec<Value>), String> {
            let sk = three.get(m).map(|i| i.get("skeleton").clone()).unwrap_or(Value::Undefined);
            let Value::Object(sk) = sk else {
                return Err("Cannot read properties of undefined (reading 'bones')".into());
            };
            Ok((list(field(&sk, "bones")).to_vec(), list(field(&sk, "boneInverses")).to_vec()))
        };
        let at = |xs: &[Value], i: f64| -> Value {
            if i >= 0.0 && i.fract() == 0.0 && (i as usize) < xs.len() {
                xs[i as usize].clone()
            } else {
                Value::Undefined
            }
        };
        let mut per_mesh: Vec<(u32, Bones)> = Vec::new();
        for &m in &meshes {
            let geo = &self.geometries[geometry_of_mesh[&m]];
            let key = (attribute(geo, "skinIndex").unwrap_or(0), attribute(geo, "skinWeight").unwrap_or(0));
            let (bones, inverses) = skeleton_of(three, m)?;
            let mut map: Bones = Vec::new();
            for &i in &used[&key] {
                let (bone, inverse) = (at(&bones, i), at(&inverses, i));
                match map.iter_mut().find(|(b, _)| strict_eq(b, &bone)) {
                    Some(slot) => slot.1 = inverse,
                    None => map.push((bone, inverse)),
                }
            }
            per_mesh.push((m, map));
        }
        let elements = |v: &Value| -> Result<Vec<f64>, String> {
            match v {
                Value::Array(xs) => Ok(xs.iter().map(to_number).collect()),
                _ => Err("Cannot read properties of undefined (reading 'elements')".into()),
            }
        };
        let equal = |a: &Value, b: &Value| -> Result<bool, String> {
            let (a, b) = (elements(a)?, elements(b)?);
            // `Math.abs(a - b) > 1e-4` fails it: a NaN passes.
            Ok(a.len() == b.len()
                && a.iter().zip(&b).all(|(x, y)| (x - y).abs().partial_cmp(&1e-4) != Some(std::cmp::Ordering::Greater)))
        };
        let mut groups: Vec<(Bones, Vec<u32>)> = Vec::new();
        for (m, map) in per_mesh {
            let mut placed = false;
            for (candidate, members) in &mut groups {
                let mut mergeable = true;
                for (bone, inverse) in &map {
                    if let Some((_, c)) = candidate.iter().find(|(b, _)| strict_eq(b, bone))
                        && !c.is_nullish()
                        && !equal(inverse, c)?
                    {
                        mergeable = false;
                        break;
                    }
                }
                if mergeable {
                    placed = true;
                    members.push(m);
                    for (bone, inverse) in &map {
                        match candidate.iter_mut().find(|(b, _)| strict_eq(b, bone)) {
                            Some(slot) => slot.1 = inverse.clone(),
                            None => candidate.push((bone.clone(), inverse.clone())),
                        }
                    }
                    break;
                }
            }
            if !placed {
                groups.push((map, vec![m]));
            }
        }
        // The new skin indices, one per (skin index attribute, new skeleton, old bones).
        let mut bone_keys: Vec<Value> = Vec::new();
        let mut key_of = |b: &Value| -> usize {
            match bone_keys.iter().position(|k| strict_eq(k, b)) {
                Some(i) => i,
                None => {
                    bone_keys.push(b.clone());
                    bone_keys.len() - 1
                }
            }
        };
        let mut attr_keys: Vec<usize> = Vec::new();
        let mut cache: HashMap<String, usize> = HashMap::new();
        for (skeleton_key, (map, members)) in groups.iter().enumerate() {
            let new_bones: Vec<Value> = map.iter().map(|(b, _)| b.clone()).collect();
            let new_inverses: Vec<Value> = map.iter().map(|(_, i)| i.clone()).collect();
            for &m in members {
                let g = geometry_of_mesh[&m];
                let si = attribute(&self.geometries[g], "skinIndex").unwrap_or(0);
                let si_key = match attr_keys.iter().position(|&a| a == si) {
                    Some(i) => i,
                    None => {
                        attr_keys.push(si);
                        attr_keys.len() - 1
                    }
                };
                let (old_bones, _) = skeleton_of(three, m)?;
                let bones_key: Vec<String> = old_bones.iter().map(|b| key_of(b).to_string()).collect();
                let key = format!("{si_key};{skeleton_key};{}", bones_key.join(","));
                let new_attr = match cache.get(&key) {
                    Some(&a) => a,
                    None => {
                        let a = self.attrs.clone_plain(si);
                        // `boneOldIndexMap.set(bone, boneOldIndexMap.size)`, then each new bone's
                        // old index to its new one.
                        let mut old_index: Vec<(Value, f64)> = Vec::new();
                        for b in &old_bones {
                            let size = old_index.len() as f64;
                            match old_index.iter_mut().find(|(k, _)| strict_eq(k, b)) {
                                Some(slot) => slot.1 = size,
                                None => old_index.push((b.clone(), size)),
                            }
                        }
                        let mut old_to_new: Vec<(Value, f64)> = Vec::new();
                        for (i, b) in new_bones.iter().enumerate() {
                            let old = old_index
                                .iter()
                                .find(|(k, _)| strict_eq(k, b))
                                .map_or(Value::Undefined, |(_, v)| Value::Num(*v));
                            match old_to_new.iter_mut().find(|(k, _)| strict_eq(k, &old)) {
                                Some(slot) => slot.1 = i as f64,
                                None => old_to_new.push((old, i as f64)),
                            }
                        }
                        let size = self.attrs.attrs[a].item_size;
                        for i in 0..self.attrs.count(a) as usize {
                            for j in 0..size {
                                let old = Value::Num(self.attrs.get(a, i, j));
                                let new =
                                    old_to_new.iter().find(|(k, _)| strict_eq(k, &old)).map_or(f64::NAN, |(_, v)| *v);
                                self.attrs.set(a, i, j, new);
                            }
                        }
                        cache.insert(key, a);
                        a
                    }
                };
                if let Some(slot) = self.geometries[g].attributes.iter_mut().find(|(n, _)| n == "skinIndex") {
                    slot.1 = new_attr;
                }
            }
            let mut sk = Map::new();
            sk.insert("bones".into(), Value::array(new_bones.clone()));
            sk.insert("boneInverses".into(), Value::array(new_inverses.clone()));
            let sk = Value::object(sk);
            for &m in members {
                if let Some(it) = three.get_mut(m) {
                    it.set("skeleton", sk.clone());
                    it.set("bindMatrix", Value::array(math::IDENTITY.iter().map(|x| Value::Num(*x)).collect()));
                }
            }
        }
        Ok(())
    }
}
