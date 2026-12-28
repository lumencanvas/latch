//! What an expression changes on materials: `VRMExpressionLoaderPlugin`'s `materialColorBinds` and
//! `textureTransformBinds`.

use super::{Parts, meshes_under, num, subtree};
use crate::model::gltf::{field, index, list, obj, text};
use latch_core::three::vrm::{Bind, ColorBind, TextureBind};
use latch_core::three::{Three, id_of};
use latch_value::number::to_number;
use latch_value::{Map, Value};
use std::collections::HashSet;

/// Every material on the scene's objects, one as often as it's used (`gltfMaterials`), and whether
/// it's one of its mesh's several.
pub(super) fn on_scene(three: &Three, scene: u32) -> Vec<(u32, bool)> {
    let mut out = Vec::new();
    for item in subtree(three, scene).into_iter().filter_map(|o| three.get(o)) {
        match item.get("material") {
            Value::Array(ms) => out.extend(ms.iter().filter_map(id_of).map(|m| (m, true))),
            m => out.extend(id_of(m).map(|m| (m, false))),
        }
    }
    out
}

/// `new Vector2().fromArray(v ?? otherwise)`.
fn v2(v: &Value, otherwise: f64) -> [f64; 2] {
    if v.is_nullish() {
        return [otherwise; 2];
    }
    let xs = list(v);
    std::array::from_fn(|i| xs.get(i).map_or(f64::NAN, to_number))
}

/// An expression's binds on materials, its colours first. A material on several meshes is bound
/// once for each, as three-vrm binds it, so it changes that many times as much.
pub fn material_binds(three: &mut Three, parts: &Parts<'_>, expression: &Map) -> Vec<Bind> {
    let (colors, textures) =
        (list(field(expression, "materialColorBinds")), list(field(expression, "textureTransformBinds")));
    if colors.is_empty() && textures.is_empty() {
        return Vec::new();
    }
    let on_scene = on_scene(three, parts.scene);
    let named = |bind: &Map| -> Vec<u32> {
        let Some(at) = index(field(bind, "material")) else { return Vec::new() };
        on_scene.iter().map(|&(m, _)| m).filter(|m| parts.associations.get(m) == Some(&at)).collect()
    };
    let mut out = Vec::new();
    for bind in colors.iter().filter_map(obj) {
        let target = list(field(bind, "targetValue"));
        let rgb = std::array::from_fn(|i| target.get(i).map_or(f64::NAN, to_number));
        let alpha = num(target.get(3).unwrap_or(&Value::Undefined), 1.0);
        for m in named(bind) {
            let kind = text(field(bind, "type")).unwrap_or_default();
            out.push(Bind::Color(ColorBind::new(three, m, kind, rgb, alpha)));
        }
    }
    for bind in textures.iter().filter_map(obj) {
        let (offset, scale) = (v2(field(bind, "offset"), 0.0), v2(field(bind, "scale"), 1.0));
        for m in named(bind) {
            out.push(Bind::Texture(TextureBind::new(three, m, scale, offset)));
        }
    }
    out
}

/// The textures on the scene's meshes.
pub fn textures(three: &Three, scene: u32) -> HashSet<u32> {
    let mut out = HashSet::new();
    for mesh in meshes_under(three, scene) {
        let materials = match three.get(mesh).map(|i| i.get("material")) {
            Some(Value::Array(ms)) => ms.iter().filter_map(id_of).collect(),
            Some(m) => id_of(m).into_iter().collect(),
            None => Vec::new(),
        };
        for m in materials.into_iter().filter_map(|m| three.get(m)) {
            out.extend(m.maps().map(|(_, t)| t));
        }
    }
    out
}
