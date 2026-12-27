//! three-vrm's `VRMUtils`, which a loaded VRM goes through (`fromVrm`): the vertices no triangle
//! draws dropped, then the skinned meshes put on as few skeletons as they can share.

use super::typed::Geometry;
use super::{Parser, field, list, subtree};
use latch_core::three::{Three, handle, id_of, math};
use latch_value::number::to_number;
use latch_value::{Map, Value, strict_eq};
use std::collections::{HashMap, HashSet};

impl<'a> Parser<'a> {
    /// The geometry made as `id` (its index in `geometries`).
    pub(super) fn geometry_of(&self, id: u32) -> Option<usize> {
        self.geometry_items.iter().find(|(_, item)| **item == id).map(|(g, _)| *g)
    }

    /// `VRMUtils.removeUnnecessaryVertices`: an indexed mesh whose index leaves vertices out gets
    /// a geometry of the drawn ones only. Not done natively yet: such a model fails to load.
    pub(super) fn unused_vertices(&self, three: &Three, scene: u32) -> Result<(), String> {
        for o in subtree(three, scene) {
            let Some(item) = three.get(o) else { continue };
            if !matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
                continue;
            }
            let Some(g) = id_of(item.get("geometry")).and_then(|id| self.geometry_of(id)) else { continue };
            let geo = &self.geometries[g];
            let Some(index) = &geo.index else { continue };
            let Some(&(_, position)) = geo.attributes.iter().find(|(n, _)| n == "position") else {
                return Err("Cannot read properties of undefined (reading 'count')".into());
            };
            let count = self.attrs.count(position);
            let mut used = HashSet::new();
            for v in &index.values {
                used.insert(v.to_bits());
            }
            if used.len() as f64 != count {
                return Err("Avatar: a model with vertices it doesn't draw isn't loaded natively yet".into());
            }
        }
        Ok(())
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
        let mut touched: Vec<usize> = Vec::new();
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
                if !touched.contains(&g) {
                    touched.push(g);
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
        for g in touched {
            let Some(&id) = self.geometry_items.get(&g) else { continue };
            let Some(mut item) = three.get(id).cloned() else { continue };
            self.describe_geometry(&mut item, g);
            if let Some(it) = three.get_mut(id) {
                *it = item;
            }
        }
        Ok(())
    }
}
