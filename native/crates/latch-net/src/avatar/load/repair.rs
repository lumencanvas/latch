//! `@hackbuild/avatar`'s `repairMaterials`: exporters' mistakes put right.

use super::not_native;
use crate::model::gltf::text;
use latch_core::three::{Three, id_of};
use latch_value::Value;
use latch_value::number::{js_max, to_number};

/// `repairMaterials(root)` on what a glTF can hold: a black colour under a map made white, a
/// map's material with no opacity made a cutout, an opaque one flagged transparent made a cutout,
/// colour maps sRGB.
pub fn repair_materials(three: &mut Three, meshes: &[u32]) -> Result<(), String> {
    let mut done: Vec<u32> = Vec::new();
    for &mesh in meshes {
        let mats: Vec<u32> = match three.get(mesh).map(|i| i.get("material").clone()) {
            Some(Value::Array(ms)) => ms.iter().filter_map(id_of).collect(),
            Some(v) => id_of(&v).into_iter().collect(),
            None => Vec::new(),
        };
        for m in mats {
            if done.contains(&m) {
                continue;
            }
            done.push(m);
            let Some(item) = three.get(m) else { continue };
            if matches!(item.kind.as_str(), "MeshPhongMaterial" | "MeshLambertMaterial") {
                return Err(not_native("a model with Phong or Lambert materials"));
            }
            let map = id_of(item.get("map"));
            let alpha_map = id_of(item.get("alphaMap"));
            let emissive_map = id_of(item.get("emissiveMap"));
            let (opacity, transparent) = (to_number(item.get("opacity")), item.get("transparent").truthy());
            let alpha_test = to_number(item.get("alphaTest"));
            let black = item.vec("color").iter().map(to_number).collect::<Vec<_>>() == [0.0, 0.0, 0.0];
            let item = three.get_mut(m).expect("looked up above");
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
                if let Some(tex) = three.get_mut(t)
                    && text(tex.get("colorSpace")) != Some("srgb")
                {
                    tex.set("colorSpace", Value::Str("srgb".into()));
                }
            }
        }
    }
    Ok(())
}
