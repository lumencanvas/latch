//! `@hackbuild/avatar`'s `repairMaterials`: exporters' mistakes put right, and the older lit
//! materials (an FBX's) made standard ones.

use crate::model::gltf::text;
use latch_core::three::{Item, Three, id_of};
use latch_value::Value;
use latch_value::number::{js_max, js_min, to_number};

/// What a standard material takes from the one it replaces.
const KEPT: [&str; 13] = [
    "name",
    "color",
    "map",
    "emissive",
    "emissiveMap",
    "emissiveIntensity",
    "alphaMap",
    "normalMap",
    "transparent",
    "opacity",
    "side",
    "alphaTest",
    "vertexColors",
];

/// `roughnessFromShininess(n)`.
fn roughness(shininess: f64) -> f64 {
    js_min(1.0, js_max(0.15, (2.0 / (js_max(0.0, shininess) + 2.0)).sqrt()))
}

/// `toStandard(m)`: the Phong or Lambert material `old` made a standard one, and let go of.
fn to_standard(three: &mut Three, old: u32) -> u32 {
    let new = three.make("MeshStandardMaterial");
    let Some(was) = three.get(old).cloned() else { return new };
    let rough = if was.kind == "MeshPhongMaterial" { roughness(to_number(was.get("shininess"))) } else { 0.9 };
    if let Some(item) = three.get_mut(new) {
        for k in KEPT {
            if let Some(v) = was.props.get(k) {
                item.set(k, v.clone());
            }
        }
        item.set("roughness", Value::Num(rough));
        item.set("metalness", Value::Num(0.0));
        item.set("userData", Value::object(was.user_data()));
        item.set_user_data("repairedFrom", Value::Str(was.kind));
    }
    three.free(old);
    new
}

/// The picture a texture shows, if it has one yet.
fn image(three: &Three, texture: u32) -> Option<Value> {
    three.get(texture).map(|t| t.get("image").clone()).filter(|v| !v.is_nullish())
}

/// `repairMaterials(root)`: a Phong or Lambert material made a standard one; a black colour under a map
/// made white; a map's material with no opacity made a cutout, and an opaque one flagged transparent;
/// an alpha map that is the colour map dropped; colour maps sRGB.
pub fn repair_materials(three: &mut Three, meshes: &[u32]) {
    // Each material met, and what it is now.
    let mut done: Vec<(u32, u32)> = Vec::new();
    for &mesh in meshes {
        let Some(material) = three.get(mesh).map(|i| i.get("material").clone()) else { continue };
        let mut fix = |three: &mut Three, v: &Value| {
            let Some(m) = id_of(v).filter(|&m| three.get(m).is_some() || done.iter().any(|d| d.0 == m)) else {
                return v.clone();
            };
            let now = match done.iter().find(|d| d.0 == m) {
                Some(d) => d.1,
                None => {
                    let now = repaired(three, m);
                    done.push((m, now));
                    now
                }
            };
            latch_core::three::handle(now)
        };
        let now = match &material {
            Value::Array(ms) => Value::array(ms.iter().map(|m| fix(three, m)).collect()),
            v => fix(three, v),
        };
        if now != material
            && let Some(item) = three.get_mut(mesh)
        {
            item.set("material", now);
        }
    }
}

/// One material put right: itself, or the one that takes its place.
fn repaired(three: &mut Three, m: u32) -> u32 {
    let old = |i: &Item| matches!(i.kind.as_str(), "MeshPhongMaterial" | "MeshLambertMaterial");
    let m = if three.get(m).is_some_and(old) { to_standard(three, m) } else { m };
    let Some(item) = three.get(m) else { return m };
    let map = id_of(item.get("map"));
    let mut alpha_map = id_of(item.get("alphaMap"));
    let emissive_map = id_of(item.get("emissiveMap"));
    let (opacity, transparent) = (to_number(item.get("opacity")), item.get("transparent").truthy());
    let alpha_test = to_number(item.get("alphaTest"));
    let black = item.vec("color").iter().map(to_number).collect::<Vec<_>>() == [0.0, 0.0, 0.0];
    let doubled = match (map, alpha_map) {
        (Some(c), Some(a)) => c == a || image(three, a).is_some_and(|p| Some(p) == image(three, c)),
        _ => false,
    };
    let Some(item) = three.get_mut(m) else { return m };
    if doubled {
        item.set("alphaMap", Value::Null);
        alpha_map = None;
    }
    if map.is_some() && black {
        item.set_nums("color", &[1.0, 1.0, 1.0]);
    }
    if map.is_some() && opacity <= 0.001 {
        item.set("opacity", Value::Num(1.0));
        item.set("transparent", Value::Bool(false));
        item.set("alphaTest", Value::Num(0.5));
        item.set("depthWrite", Value::Bool(true));
    } else if transparent && opacity >= 0.99 && alpha_map.is_none() {
        item.set("transparent", Value::Bool(false));
        item.set("alphaTest", Value::Num(js_max(alpha_test, 0.5)));
        item.set("depthWrite", Value::Bool(true));
    }
    for t in [map, emissive_map].into_iter().flatten() {
        if let Some(texture) = three.get_mut(t)
            && text(texture.get("colorSpace")) != Some("srgb")
        {
            let version = to_number(texture.get("version"));
            texture.set("colorSpace", Value::Str("srgb".into()));
            texture.set("version", Value::Num(version + 1.0));
        }
    }
    m
}
