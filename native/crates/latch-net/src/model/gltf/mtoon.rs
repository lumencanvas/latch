//! three-vrm's material plugins, for a VRM's file ([`super::Doc::with_vrm_plugins`]): MToon
//! (`MToonMaterialLoaderPlugin`), its render order and its outlines, and the old HDR emissive
//! multiplier. A material's own record is the item kind `MToonMaterial`, by the field names
//! three-vrm's class has.

use super::textures::Srgb;
use super::{Doc, Parser, field, obj, text};
use latch_core::three::{Three, handle};
use latch_value::number::to_js_string;
use latch_value::{Map, Value, js_add};

pub(super) const MTOON: &str = "VRMC_materials_mtoon";
const HDR: &str = "VRMC_materials_hdr_emissiveMultiplier";
const SPEC_VERSIONS: [&str; 2] = ["1.0", "1.0-beta"];

/// The textures an MToon material adds, in the order the plugin asks for them.
const TEXTURES: [(&str, Srgb); 6] = [
    ("shadeMultiplyTexture", Srgb::Late),
    ("shadingShiftTexture", Srgb::Late),
    ("matcapTexture", Srgb::Late),
    ("rimMultiplyTexture", Srgb::Late),
    ("outlineWidthMultiplyTexture", Srgb::No),
    ("uvAnimationMaskTexture", Srgb::No),
];
const COLORS: [&str; 4] = ["shadeColorFactor", "matcapFactor", "parametricRimColorFactor", "outlineColorFactor"];
/// What's taken as it is (`assignPrimitive`).
const PLAIN: [&str; 12] = [
    "shadingShiftFactor",
    "shadingToonyFactor",
    "giEqualizationFactor",
    "rimLightingMixFactor",
    "parametricRimFresnelPowerFactor",
    "parametricRimLiftFactor",
    "outlineWidthMode",
    "outlineWidthFactor",
    "outlineLightingMixFactor",
    "uvAnimationScrollXSpeedFactor",
    "uvAnimationScrollYSpeedFactor",
    "uvAnimationRotationSpeedFactor",
];

/// A material's MToon extension, of a version three-vrm knows.
fn extension(material: &Map) -> Option<&Map> {
    let ext = obj(field(obj(field(material, "extensions"))?, MTOON))?;
    SPEC_VERSIONS.contains(&text(field(ext, "specVersion"))?).then_some(ext)
}

impl Doc {
    /// The file as three-vrm's plugins leave it for the parser (`beforeRoot`): texture transforms
    /// always on, a VRM 0.x's materials as 1.0's, and no material both unlit and MToon.
    pub fn with_vrm_plugins(mut self) -> Doc {
        self.vrm_plugins = true;
        self.known.insert("KHR_texture_transform".into());
        let mut used = super::list(field(&self.json, "extensionsUsed")).to_vec();
        if !used.iter().any(|e| e.is_str("KHR_texture_transform")) {
            used.push(Value::Str("KHR_texture_transform".into()));
        }
        self.json.insert("extensionsUsed".into(), Value::array(used));
        if let Some(materials) = super::vrm0_materials::converted(&self.json) {
            self.json.insert("materials".into(), Value::array(materials));
        }
        if let Value::Array(materials) = field(&self.json, "materials") {
            let lit = |m: &Value| {
                let Some(material) = obj(m).filter(|m| extension(m).is_some()) else { return m.clone() };
                let mut material = material.clone();
                if let Some(mut exts) = obj(field(&material, "extensions")).cloned() {
                    exts.shift_remove("KHR_materials_unlit");
                    material.insert("extensions".into(), Value::object(exts));
                }
                Value::object(material)
            };
            let materials = materials.iter().map(lit).collect();
            self.json.insert("materials".into(), Value::array(materials));
        }
        self
    }
}

impl<'a> Parser<'a> {
    /// Material `m`'s MToon extension, where three-vrm's plugins are on.
    pub(super) fn mtoon(&self, material: &'a Map) -> Option<&'a Map> {
        extension(material).filter(|_| self.doc.vrm_plugins)
    }

    /// The textures material `m`'s MToon part asks for: after the whole file is walked, as the
    /// plugin waits a step first.
    pub(super) fn walk_mtoon(&mut self, m: usize) -> Result<(), String> {
        let material = super::def(self.doc, "materials", m)?;
        let Some(ext) = self.mtoon(material) else { return Ok(()) };
        for (name, srgb) in TEXTURES {
            let info = field(ext, name);
            if !info.is_nullish() {
                self.walk_slot(m, name, info, srgb)?;
            }
        }
        Ok(())
    }

    /// `extendMaterialParams`: what the plugins add to a material's parameters.
    pub(super) fn vrm_params(&self, material: &'a Map, params: &mut Vec<(&'static str, Value)>) {
        if !self.doc.vrm_plugins {
            return;
        }
        if let Some(hdr) = obj(field(material, "extensions")).and_then(|e| obj(field(e, HDR))) {
            params.push(("emissiveIntensity", field(hdr, "emissiveMultiplier").clone()));
        }
        let Some(ext) = self.mtoon(material) else { return };
        for k in COLORS {
            if !field(ext, k).is_nullish() {
                params.push((k, super::materials::rgb(super::list(field(ext, k)))));
            }
        }
        for k in PLAIN {
            if !field(ext, k).is_nullish() {
                params.push((k, field(ext, k).clone()));
            }
        }
        if let Some(shift) = obj(field(ext, "shadingShiftTexture")).map(|t| field(t, "scale"))
            && !shift.is_nullish()
        {
            params.push(("shadingShiftTextureScale", shift.clone()));
        }
        // The material's constructor: a see-through one that writes depth.
        if field(ext, "transparentWithZWrite").truthy() {
            params.push(("depthWrite", Value::Bool(true)));
        }
    }

    /// `_setupPrimitive(mesh, materialIndex)`: when it's drawn, and its outline (a second material,
    /// the surface's turned inside out, over the same triangles).
    pub(super) fn setup_mtoon(&mut self, three: &mut Three, mesh: u32, material: &'a Map, g: usize) {
        let Some(ext) = self.mtoon(material) else { return };
        let base = if field(ext, "transparentWithZWrite").truthy() { 0.0 } else { 19.0 };
        let offset = match field(ext, "renderQueueOffsetNumber") {
            v if v.is_nullish() => Value::Num(0.0),
            v => v.clone(),
        };
        let Some(item) = three.get_mut(mesh) else { return };
        item.set("renderOrder", js_add(&Value::Num(base), &offset));
        let Some(surface) = latch_core::three::id_of(item.get("material")) else { return };
        let mut set = vec![surface];
        if let Some(outline) = outline_of(three, surface) {
            set.push(outline);
            if let Some(item) = three.get_mut(mesh) {
                item.set("material", Value::array(vec![handle(surface), handle(outline)]));
            }
            let count = match &self.geometries[g].index {
                Some(index) => index.values.len() as f64,
                None => self.position_count(g) / 3.0,
            };
            for material in [0.0, 1.0] {
                self.geometries[g].groups.push([0.0, count, material]);
            }
        }
        for m in set {
            if !self.mtoon_materials.contains(&m) {
                self.mtoon_materials.push(m);
            }
        }
    }
}

/// `_generateOutline`'s material, for a surface that has an outline.
fn outline_of(three: &mut Three, surface: u32) -> Option<u32> {
    let item = three.get(surface)?;
    let drawn = text(item.get("outlineWidthMode")).is_some_and(|m| m != "none")
        && item.get("outlineWidthFactor").as_num().is_some_and(|w| w > 0.0);
    if !drawn {
        return None;
    }
    let mut outline = item.clone();
    let name = if outline.get("name").is_nullish() { String::new() } else { to_js_string(outline.get("name")) };
    outline.set("name", Value::Str(name + " (Outline)"));
    outline.set("isOutline", Value::Bool(true));
    outline.set("side", Value::Num(1.0));
    Some(three.insert(outline))
}
