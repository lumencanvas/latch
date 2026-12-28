//! A VRM 0.x's parts (three-vrm's `_v0Import`s): the same as a 1.0's, by older names and in the
//! model's own frame, which faces −Z.

use super::expressions::{freeing_textures, morph, object};
use super::material_binds::on_scene;
use super::{Parts, humanoid, not_native, num, read, subtree, uses};
use crate::model::gltf::{field, index, list, obj, text};
use latch_core::three::Three;
use latch_core::three::math::V3;
use latch_core::three::vrm::{
    Bind, Collider, ColorBind, Expression, Expressions, HUMAN_BONES, Humanoid, Joint, JointSettings, LookAt, Matrices,
    Override, Shape, Springs, TextureBind,
};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value};
use std::collections::HashMap;

/// Its metadata, whose licence is a name.
pub fn meta(vrm: &Map) -> Result<Map, String> {
    let Some(m) = obj(field(vrm, "meta")) else { return Err(not_native("a VRM without metadata")) };
    let mut out = Map::new();
    out.insert("metaVersion".into(), Value::Str("0".into()));
    for k in [
        "allowedUserName",
        "author",
        "commercialUssageName",
        "contactInformation",
        "licenseName",
        "otherLicenseUrl",
        "otherPermissionUrl",
        "reference",
        "sexualUssageName",
        "title",
        "version",
        "violentUssageName",
    ] {
        out.insert(k.into(), field(m, k).clone());
    }
    Ok(out)
}

/// `thumbBoneNameMap`: a thumb's bones are named one down from 1.0's.
fn bone_name(name: &str) -> &str {
    match name {
        "leftThumbProximal" => "leftThumbMetacarpal",
        "leftThumbIntermediate" => "leftThumbProximal",
        "rightThumbProximal" => "rightThumbMetacarpal",
        "rightThumbIntermediate" => "rightThumbProximal",
        n => n,
    }
}

/// The body's bones, the first of two for one name.
pub fn humanoid(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>, vrm: &Map) -> Result<Humanoid, String> {
    let Some(h) = obj(field(vrm, "humanoid")) else { return Err(not_native("a VRM without a humanoid")) };
    let mut raw: HashMap<&'static str, u32> = HashMap::new();
    for bone in list(field(h, "humanBones")) {
        let (Some(name), Some(at)) = (text(read(bone, "bone")?), read(bone, "node")?.as_num()) else { continue };
        if at < 0.0 {
            continue;
        }
        let node = parts.node(&Value::Num(at))?;
        // A name outside the humanoid's list is kept by three-vrm but never read.
        if let Some(&known) = HUMAN_BONES.iter().find(|b| **b == bone_name(name)) {
            raw.entry(known).or_insert(node);
        }
    }
    humanoid::over(three, mw, parts, raw)
}

/// `v0v1PresetNameMap`.
fn preset(v0: &str) -> Option<&'static str> {
    Some(match v0 {
        "a" => "aa",
        "e" => "ee",
        "i" => "ih",
        "o" => "oh",
        "u" => "ou",
        "blink" => "blink",
        "joy" => "happy",
        "angry" => "angry",
        "sorrow" => "sad",
        "fun" => "relaxed",
        "lookup" => "lookUp",
        "lookdown" => "lookDown",
        "lookleft" => "lookLeft",
        "lookright" => "lookRight",
        "blink_l" => "blinkLeft",
        "blink_r" => "blinkRight",
        "neutral" => "neutral",
        _ => return None,
    })
}

/// Its faces (`blendShapeMaster`): each group an expression, by its preset's name in 1.0 or its own;
/// the first of two for one name.
pub fn expressions(three: &mut Three, parts: &Parts<'_>, vrm: &Map) -> Result<Option<Expressions>, String> {
    let master = field(vrm, "blendShapeMaster");
    if !master.truthy() {
        return Ok(None);
    }
    let groups = list(read(master, "blendShapeGroups")?);
    freeing_textures(three, parts.scene, |three| {
        let mut manager = Expressions::default();
        for group in groups {
            let named = read(group, "name")?;
            let name = match text(read(group, "presetName")?).and_then(preset) {
                Some(n) => n.to_owned(),
                None if named.is_nullish() => continue,
                None => to_js_string(named),
            };
            if manager.list.iter().any(|e| e.name == name) {
                continue;
            }
            object(three, parts.scene, &name);
            let mut binds = material_binds(three, parts, list(read(group, "materialValues")?));
            for bind in list(read(group, "binds")?).iter().filter_map(obj) {
                let (mesh, at) = (field(bind, "mesh"), field(bind, "index"));
                if matches!(mesh, Value::Undefined) || matches!(at, Value::Undefined) {
                    continue;
                }
                // A mesh's morph target, on every node that shows the mesh.
                for (i, node) in list(field(parts.json, "nodes")).iter().enumerate() {
                    if obj(node).is_some_and(|n| field(n, "mesh") == mesh) {
                        let weight = 0.01 * num(field(bind, "weight"), 100.0);
                        binds.extend(morph(three, parts, &Value::Num(i as f64), at, weight)?);
                    }
                }
            }
            manager.list.push(Expression {
                name,
                weight: 0.0,
                is_binary: read(group, "isBinary")?.truthy(),
                override_blink: Override::None,
                override_look_at: Override::None,
                override_mouth: Override::None,
                binds,
            });
        }
        Ok(Some(manager))
    })
}

/// `materialValues`: a material found by its name (its outline with it), a property of its shader's.
fn material_binds(three: &mut Three, parts: &Parts<'_>, values: &[Value]) -> Vec<Bind> {
    let mut out = Vec::new();
    for value in values.iter().filter_map(obj) {
        let (Some(name), Some(property), Value::Array(target)) =
            (text(field(value, "materialName")), text(field(value, "propertyName")), field(value, "targetValue"))
        else {
            continue;
        };
        let at = |i: usize| target.get(i).map_or(f64::NAN, to_number);
        let kind = match property {
            "_Color" => "color",
            "_EmissionColor" => "emissionColor",
            "_ShadeColor" => "shadeColor",
            "_RimColor" => "rimColor",
            "_OutlineColor" => "outlineColor",
            "_MainTex_ST" => "",
            _ => continue,
        };
        for m in by_name(three, parts.scene, name) {
            out.push(if kind.is_empty() {
                let scale = [at(0), at(1)];
                Bind::Texture(TextureBind::new(three, m, scale, [at(2), 1.0 - at(3) - scale[1]]))
            } else {
                let alpha = num(target.get(3).unwrap_or(&Value::Undefined), 1.0);
                Bind::Color(ColorBind::new(three, m, kind, [at(0), at(1), at(2)], alpha))
            });
        }
    }
    out
}

/// The scene's materials called `name`, each once: a mesh's own, or of a mesh's several its outline too.
fn by_name(three: &Three, scene: u32, name: &str) -> Vec<u32> {
    let mut out: Vec<u32> = Vec::new();
    for (m, several) in on_scene(three, scene) {
        let called = three.get(m).and_then(|i| text(i.get("name"))).unwrap_or_default();
        let named = called == name || several && called.strip_suffix(" (Outline)") == Some(name);
        if named && !out.contains(&m) {
            out.push(m);
        }
    }
    out
}

/// How its eyes turn (`firstPerson`): only for a file with expressions.
pub fn look_at(three: &Three, mw: &Matrices, vrm: &Map, humanoid: &Humanoid, has_expressions: bool) -> Option<LookAt> {
    let first_person = field(vrm, "firstPerson");
    if !has_expressions || !first_person.truthy() {
        return None;
    }
    Some(match obj(first_person).and_then(|f| text(field(f, "lookAtTypeName"))) {
        Some("BlendShape") => LookAt::by_expressions(),
        _ => LookAt::by_bones(three, mw, humanoid, true),
    })
}

/// `{ x, y, z }`, each 0 where it isn't given.
fn xyz(v: &Value) -> V3 {
    ["x", "y", "z"].map(|k| obj(v).map_or(0.0, |m| num(field(m, k), 0.0)))
}

/// Its spring bones (`secondaryAnimation`): every bone from each of a group's roots down swings
/// alike, and the colliders are spheres.
pub fn springs(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>, vrm: &Map) -> Result<Option<Springs>, String> {
    let schema = field(vrm, "secondaryAnimation");
    if !uses(parts.json, "VRM") || !schema.truthy() || !read(schema, "boneGroups")?.truthy() {
        return Ok(None);
    }
    let mut manager = Springs::default();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for group in list(read(schema, "colliderGroups")?) {
        let mut own = Vec::new();
        if let Some(node) = parts.any_node(read(group, "node")?)? {
            for collider in list(read(group, "colliders")?) {
                let [x, y, z] = xyz(read(collider, "offset")?);
                let object = three.make("Object3D");
                three.add(node, object);
                // Z runs the other way.
                mw.add_collider(object, [x, y, if z == 0.0 { 0.0 } else { -z }]);
                own.push(manager.colliders.len());
                let radius = num(read(collider, "radius")?, 0.0);
                manager.colliders.push(Collider { object, shape: Shape::Sphere { radius, inside: false } });
            }
        }
        groups.push(own);
    }
    for group in list(read(schema, "boneGroups")?) {
        let gravity_dir = match read(group, "gravityDir")? {
            v if v.truthy() => xyz(v),
            _ => [0.0, -1.0, 0.0],
        };
        let settings = JointSettings {
            hit_radius: num(read(group, "hitRadius")?, 0.0),
            // (the format's own spelling)
            stiffness: num(read(group, "stiffiness")?, 1.0),
            gravity_power: num(read(group, "gravityPower")?, 0.0),
            gravity_dir,
            drag_force: num(read(group, "dragForce")?, 0.4),
        };
        let center = parts.any_node(read(group, "center")?)?;
        let near: Vec<usize> = list(read(group, "colliderGroups")?)
            .iter()
            .filter_map(|i| groups.get(index(i)?))
            .flatten()
            .copied()
            .collect();
        for root in list(read(group, "bones")?) {
            let Some(root) = parts.any_node(root)? else { continue };
            for bone in subtree(three, root) {
                let child = three.get(bone).and_then(|i| i.children.first().copied());
                let mut joint = Joint::new(mw, bone, child, settings);
                joint.colliders.clone_from(&near);
                joint.center = center;
                manager.add(joint);
            }
        }
    }
    mw.update_matrix_world(three, parts.scene, false);
    manager.set_init_state(three, mw);
    Ok(Some(manager))
}
