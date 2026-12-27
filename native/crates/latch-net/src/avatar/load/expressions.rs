//! `VRMExpressionLoaderPlugin`: the faces, and the morph targets and materials they change.

use super::Parts;
use super::material_binds::{material_binds, textures};
use crate::model::gltf::{field, list, obj};
use latch_core::three::Three;
use latch_core::three::vrm::{Bind, Expression, Expressions, MorphBind, Override};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value};

const PRESETS: [&str; 18] = [
    "aa",
    "ih",
    "ou",
    "ee",
    "oh",
    "blink",
    "happy",
    "angry",
    "sad",
    "relaxed",
    "lookUp",
    "surprised",
    "lookDown",
    "lookLeft",
    "lookRight",
    "blinkLeft",
    "blinkRight",
    "neutral",
];

/// `VRMExpressionLoaderPlugin._v1Import`: each preset (those three-vrm knows) and custom
/// expression, an object in the scene, with its binds.
pub fn expressions(three: &mut Three, parts: &Parts<'_>, vrm: &Map) -> Result<Option<Expressions>, String> {
    let schema = field(vrm, "expressions");
    if !schema.truthy() {
        return Ok(None);
    }
    let schema = obj(schema);
    let mut named: Vec<(String, Value)> = Vec::new();
    let mut put = |name: &str, v: &Value| match named.iter_mut().find(|(n, _)| n == name) {
        Some(slot) => slot.1 = v.clone(),
        None => named.push((name.to_owned(), v.clone())),
    };
    if let Some(preset) = schema.and_then(|s| obj(field(s, "preset"))) {
        for (name, x) in preset {
            if !x.is_nullish() && PRESETS.contains(&name.as_str()) {
                put(name, x);
            }
        }
    }
    if let Some(custom) = schema.and_then(|s| obj(field(s, "custom"))) {
        for (name, x) in custom {
            if !PRESETS.contains(&name.as_str()) {
                put(name, x);
            }
        }
    }
    let mut loose = textures(three, parts.scene);
    let first = three.last_id() + 1;
    let mut manager = Expressions::default();
    for (name, x) in named {
        let Some(x) = obj(&x) else {
            return Err(format!("Cannot read properties of {} (reading 'isBinary')", to_js_string(&x)));
        };
        let e = three.make("Object3D");
        if let Some(item) = three.get_mut(e) {
            item.kind = "VRMExpression".into();
            item.set("name", Value::Str(format!("VRMExpression_{name}")));
            item.set("visible", Value::Bool(false));
        }
        three.add(parts.scene, e);
        let or_none = |k: &str| match field(x, k) {
            v if v.is_nullish() => Override::None,
            v => Override::of(v),
        };
        let mut expression = Expression {
            name,
            weight: 0.0,
            is_binary: !field(x, "isBinary").is_nullish() && field(x, "isBinary").truthy(),
            override_blink: or_none("overrideBlink"),
            override_look_at: or_none("overrideLookAt"),
            override_mouth: or_none("overrideMouth"),
            binds: material_binds(three, parts, x),
        };
        for bind in list(field(x, "morphTargetBinds")) {
            let Some(bind) = obj(bind) else { continue };
            let (node, at) = (field(bind, "node"), field(bind, "index"));
            if matches!(node, Value::Undefined) || matches!(at, Value::Undefined) {
                continue;
            }
            // A node without a mesh: three-vrm's check throws inside a promise no one awaits.
            let Some(primitives) = parts.primitives(three, node)? else { continue };
            let index = to_number(at);
            let fits = primitives.iter().all(|&p| match three.get(p).map(|i| i.get("morphTargetInfluences")) {
                Some(Value::Array(xs)) => index < xs.len() as f64,
                _ => false,
            });
            if !fits {
                continue;
            }
            let weight = match field(bind, "weight") {
                v if v.is_nullish() => 1.0,
                v => to_number(v),
            };
            expression.binds.push(Bind::Morph(MorphBind { primitives, index, weight }));
        }
        manager.list.push(expression);
    }
    // A texture bind moves a copy of the material's: what no material holds now is let go of.
    loose.extend((first..=three.last_id()).filter(|&t| three.get(t).is_some_and(|i| i.is_texture())));
    for t in loose.difference(&textures(three, parts.scene)) {
        three.free(*t);
    }
    Ok(Some(manager))
}
