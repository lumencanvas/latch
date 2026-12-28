//! The materials, and the copies three makes of one for what a mesh needs of it (`assignFinalMaterial`).

use super::{Parser, def, field, obj};
use latch_core::three::{Three, handle};
use latch_value::number::to_number;
use latch_value::{UNDEFINED, Value};

impl<'a> Parser<'a> {
    pub(super) fn material(&mut self, three: &mut Three, m: usize) -> Result<u32, String> {
        if let Some(&id) = self.materials.get(&m) {
            return Ok(id);
        }
        let md = def(self.doc, "materials", m)?;
        let exts = obj(field(md, "extensions"));
        let unlit = exts.is_some_and(|e| field(e, "KHR_materials_unlit").truthy());
        if unlit && !self.doc.known.contains("KHR_materials_unlit") {
            return Err("Cannot read properties of undefined (reading 'getMaterialType')".into());
        }
        let pbr = obj(field(md, "pbrMetallicRoughness"));
        let mut params: Vec<(&'static str, Value)> =
            vec![("color", Value::array(vec![Value::Num(1.0); 3])), ("opacity", Value::Num(1.0))];
        if let Some(Value::Array(f)) = pbr.map(|p| field(p, "baseColorFactor")) {
            params = vec![("color", rgb(f)), ("opacity", f.get(3).cloned().unwrap_or(Value::Undefined))];
        }
        if !unlit {
            let factor = |k: &str| match pbr.map_or(&UNDEFINED, |p| field(p, k)) {
                Value::Undefined => Value::Num(1.0),
                v => v.clone(),
            };
            params.push(("metalness", factor("metallicFactor")));
            params.push(("roughness", factor("roughnessFactor")));
        }
        if matches!(field(md, "doubleSided"), Value::Bool(true)) {
            params.push(("side", Value::Num(2.0)));
        }
        let alpha_mode = match field(md, "alphaMode") {
            v if v.truthy() => v.clone(),
            _ => Value::Str("OPAQUE".into()),
        };
        if alpha_mode.is_str("BLEND") {
            params.push(("transparent", Value::Bool(true)));
            params.push(("depthWrite", Value::Bool(false)));
        } else {
            params.push(("transparent", Value::Bool(false)));
            if alpha_mode.is_str("MASK") {
                let cutoff = match field(md, "alphaCutoff") {
                    Value::Undefined => Value::Num(0.5),
                    v => v.clone(),
                };
                params.push(("alphaTest", cutoff));
            }
        }
        if !unlit && let Some(nt) = obj(field(md, "normalTexture")) {
            let scale = field(nt, "scale");
            let s = if matches!(scale, Value::Undefined) { Value::Num(1.0) } else { scale.clone() };
            params.push(("normalScale", Value::array(vec![s.clone(), s])));
        }
        if !unlit
            && let Some(ot) = obj(field(md, "occlusionTexture"))
            && !matches!(field(ot, "strength"), Value::Undefined)
        {
            params.push(("aoMapIntensity", field(ot, "strength").clone()));
        }
        if !unlit && let Value::Array(e) = field(md, "emissiveFactor") {
            params.push(("emissive", rgb(e)));
        }
        if !unlit {
            super::physical::params(md, &mut params);
            self.vrm_params(md, &mut params);
        }
        let id = three.make(match (unlit, self.mtoon(md)) {
            (true, _) => "MeshBasicMaterial",
            _ if super::physical::is_physical(md) => "MeshPhysicalMaterial",
            (_, Some(_)) => "MToonMaterial",
            _ => "MeshStandardMaterial",
        });
        if let Some(item) = three.get_mut(id) {
            for (k, v) in params {
                // `setValues`: an `undefined` value, or a key the material doesn't have, is skipped. (Only a
                // physical one is given a range; what a new one has of it isn't written down.)
                let has = item.props.contains_key(k) || k == "iridescenceThicknessRange";
                if !matches!(v, Value::Undefined) && has {
                    item.set(k, v);
                }
            }
            // Its textures (every material has each slot, null until given one, but for MToon's).
            for (k, t) in self.slot_textures.get(&m).into_iter().flatten() {
                if item.kind != "MToonMaterial" || !NOT_TOON.contains(k) {
                    item.set(k, handle(*t));
                }
            }
            // `if (materialDef.name) material.name = materialDef.name`: a script finds it by name.
            let name = field(md, "name");
            if name.truthy() {
                item.set("name", name.clone());
            }
        }
        self.materials.insert(m, id);
        self.associations.insert(id, m);
        Ok(id)
    }

    /// `createDefaultMaterial(cache)`.
    pub(super) fn default_material(&mut self, three: &mut Three) -> u32 {
        if let Some(m) = self.default_material {
            return m;
        }
        let m = three.make("MeshStandardMaterial");
        if let Some(item) = three.get_mut(m) {
            item.set("color", Value::array(vec![Value::Num(1.0); 3]));
            item.set("emissive", Value::array(vec![Value::Num(0.0); 3]));
            item.set("metalness", Value::Num(1.0));
            item.set("roughness", Value::Num(1.0));
            item.set("transparent", Value::Bool(false));
            item.set("depthTest", Value::Bool(true));
            item.set("side", Value::Num(0.0));
        }
        self.default_material = Some(m);
        m
    }

    /// `assignFinalMaterial(mesh)`: a points or line material copied from the mesh's, then a
    /// clone for what the geometry lacks (tangents, normals) or has (colours), each made once per
    /// material and need.
    pub(super) fn final_material(&mut self, three: &mut Three, kind: &str, material: u32, g: usize) -> u32 {
        let geo = &self.geometries[g];
        let has = |n: &str| geo.attributes.iter().any(|(a, _)| a == n);
        let (derivative, colors, flat) = (!has("tangent"), has("color"), !has("normal"));
        let mut material = material;
        let line = matches!(kind, "Line" | "LineSegments" | "LineLoop");
        if kind == "Points" || line {
            let made = if line { "LineBasicMaterial" } else { "PointsMaterial" };
            let key = format!("{made}:{material}");
            material = match self.derived_materials.get(&key) {
                Some(&m) => m,
                None => {
                    let m = three.make(made);
                    let source = three.get(material).map(|s| s.props.clone()).unwrap_or_default();
                    if let Some(item) = three.get_mut(m) {
                        // `Material.prototype.copy`, then its colour.
                        for k in BASE_MATERIAL.iter().chain(["color"].iter()) {
                            if let Some(v) = source.get(*k) {
                                item.set(k, v.clone());
                            }
                        }
                        if !line {
                            item.set("sizeAttenuation", Value::Bool(false));
                        }
                    }
                    self.derived_materials.insert(key, m);
                    m
                }
            };
        }
        if derivative || colors || flat {
            let mut key = format!("ClonedMaterial:{material}:");
            for (on, part) in
                [(derivative, "derivative-tangents:"), (colors, "vertex-colors:"), (flat, "flat-shading:")]
            {
                if on {
                    key += part;
                }
            }
            material = match self.derived_materials.get(&key) {
                Some(&m) => m,
                None => {
                    let Some(mut item) = three.get(material).cloned() else { return material };
                    item.parent = None;
                    item.children = Vec::new();
                    if colors {
                        item.set("vertexColors", Value::Bool(true));
                    }
                    if flat {
                        item.set("flatShading", Value::Bool(true));
                    }
                    for k in ["normalScale", "clearcoatNormalScale"] {
                        if derivative && let Value::Array(ns) = item.get(k).clone() {
                            let mut ns = ns.to_vec();
                            if let Some(y) = ns.get_mut(1) {
                                *y = Value::Num(-to_number(y));
                            }
                            item.set(k, Value::array(ns));
                        }
                    }
                    let m = three.insert(item);
                    self.derived_materials.insert(key, m);
                    if let Some(&of) = self.associations.get(&material) {
                        self.associations.insert(m, of);
                    }
                    m
                }
            };
        }
        material
    }
}

/// Three's maps an MToon material has no slot for.
const NOT_TOON: [&str; 3] = ["metalnessMap", "roughnessMap", "aoMap"];

/// `new Color().fromArray(a)`.
pub(super) fn rgb(a: &[Value]) -> Value {
    Value::array((0..3).map(|i| a.get(i).cloned().unwrap_or(Value::Undefined)).collect())
}

/// The fields `Material.prototype.copy` copies, of those the description writes.
pub(super) const BASE_MATERIAL: [&str; 16] = [
    "name",
    "opacity",
    "alphaTest",
    "transparent",
    "depthTest",
    "depthWrite",
    "colorWrite",
    "vertexColors",
    "toneMapped",
    "visible",
    "dithering",
    "premultipliedAlpha",
    "alphaToCoverage",
    "side",
    "shadowSide",
    "blending",
];
