//! `loadAvatar(url, { vrm: vrmHook() })` for a VRM 1.0 file once its bytes are here: GLTFLoader
//! with three-vrm's `VRMLoaderPlugin` (its `afterRoot`: meta, humanoid, expressions, spring
//! bones), `fromVrm` (`removeUnnecessaryVertices`, `combineSkeletons`, the world matrices), then
//! `repairMaterials` and the wardrobe.
//!
//! What three-vrm would do that isn't native yet fails the load, so a file never loads natively
//! looking different: VRM 0.x, look-at, MToon and HDR emissive materials, node constraints,
//! spring colliders, joint limits and centres, material colour and texture expressions.

use super::wardrobe::Wardrobe;
use crate::model::gltf::{self, Doc, field, index, list, obj, text};
use latch_core::net::Picture;
use latch_core::three::vrm::{
    Expression, Expressions, HUMAN_BONES, Humanoid, Joint, JointSettings, Matrices, MorphBind, Override, Springs, Vrm,
};
use latch_core::three::{Three, handle, id_of};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value};
use std::collections::HashMap;

/// A loaded VRM: what three-vrm made of it, its metadata (`vrm.meta`), its wardrobe and its
/// clips' names.
pub struct Loaded {
    pub vrm: Vrm,
    pub meta: Map,
    pub wardrobe: Wardrobe,
    pub clips: Vec<String>,
}

fn not_native(what: &str) -> String {
    format!("Avatar: {what} isn't loaded natively yet")
}

/// `json.extensionsUsed?.indexOf(name) !== -1`: true without a list at all.
fn uses(json: &Map, name: &str) -> bool {
    match field(json, "extensionsUsed") {
        Value::Array(xs) => xs.iter().any(|x| text(x) == Some(name)),
        Value::Undefined | Value::Null => true,
        // A string's `indexOf` finds a substring.
        Value::Str(s) => s.contains(name),
        _ => true,
    }
}

const SPEC_VERSIONS: [&str; 2] = ["1.0", "1.0-beta"];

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

/// `VRMRequiredHumanBoneName`'s values, in its order.
const REQUIRED: [&str; 15] = [
    "hips",
    "spine",
    "head",
    "leftUpperLeg",
    "leftLowerLeg",
    "leftFoot",
    "rightUpperLeg",
    "rightLowerLeg",
    "rightFoot",
    "leftUpperArm",
    "leftLowerArm",
    "leftHand",
    "rightUpperArm",
    "rightLowerArm",
    "rightHand",
];

/// What isn't native in a VRM 1.0 file's extensions, if anything.
fn unsupported(json: &Map, vrm: &Map) -> Option<String> {
    if field(vrm, "lookAt").truthy() {
        return Some(not_native("a VRM with look-at"));
    }
    for m in list(field(json, "materials")) {
        let ext = obj(m).and_then(|m| obj(field(m, "extensions")));
        if let Some(ext) = ext
            && (ext.contains_key("VRMC_materials_mtoon") || ext.contains_key("VRMC_materials_hdr_emissiveMultiplier"))
        {
            return Some(not_native("a VRM with MToon materials"));
        }
    }
    if uses(json, "VRMC_node_constraint") {
        let constrained = list(field(json, "nodes")).iter().any(|n| {
            obj(n).and_then(|n| obj(field(n, "extensions"))).is_some_and(|e| e.contains_key("VRMC_node_constraint"))
        });
        if constrained {
            return Some(not_native("a VRM with node constraints"));
        }
    }
    if let Some(e) = obj(field(vrm, "expressions")) {
        for group in ["preset", "custom"] {
            for (_, x) in obj(field(e, group)).into_iter().flatten() {
                let Some(x) = obj(x) else { continue };
                if !list(field(x, "materialColorBinds")).is_empty()
                    || !list(field(x, "textureTransformBinds")).is_empty()
                {
                    return Some(not_native("a VRM with material expressions"));
                }
            }
        }
    }
    let springs = obj(field(json, "extensions")).and_then(|e| obj(field(e, "VRMC_springBone")));
    if let Some(s) = springs {
        if !list(field(s, "colliders")).is_empty() {
            return Some(not_native("a VRM with spring bone colliders"));
        }
        for spring in list(field(s, "springs")) {
            let Some(spring) = obj(spring) else { continue };
            if !field(spring, "center").is_nullish() {
                return Some(not_native("a VRM with a spring centre"));
            }
            for j in list(field(spring, "joints")) {
                let limited = obj(j)
                    .and_then(|j| obj(field(j, "extensions")))
                    .is_some_and(|e| e.contains_key("VRMC_springBone_limit"));
                if limited {
                    return Some(not_native("a VRM with spring limits"));
                }
            }
        }
    }
    None
}

/// The VRM's file read so far, for the plugins: its JSON and each node's object.
struct Parts<'a> {
    json: &'a Map,
    scene: u32,
    nodes: Vec<Option<u32>>,
}

impl Parts<'_> {
    /// `parser.getDependency('node', i)`.
    fn node(&self, i: &Value) -> Result<u32, String> {
        let at = index(i).filter(|&i| i < self.nodes.len());
        match at.and_then(|i| self.nodes[i]) {
            Some(n) => Ok(n),
            None => Err(not_native("a VRM naming a node outside its scene")),
        }
    }

    /// `extractPrimitivesInternal`: the node's first meshes, as many as its mesh's primitives
    /// (its own object, or its group's children); none for a node without a mesh.
    fn primitives(&self, three: &Three, i: &Value) -> Result<Option<Vec<u32>>, String> {
        let Some(n) = index(i).and_then(|k| list(field(self.json, "nodes")).get(k)).and_then(obj) else {
            return Ok(None);
        };
        let Some(m) = index(field(n, "mesh")).and_then(|k| list(field(self.json, "meshes")).get(k)).and_then(obj)
        else {
            return Ok(None);
        };
        let count = list(field(m, "primitives")).len();
        let node = self.node(i)?;
        let mut out = Vec::new();
        let mut stack = vec![node];
        while let Some(o) = stack.pop() {
            let Some(item) = three.get(o) else { continue };
            if out.len() < count && matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
                out.push(o);
            }
            stack.extend(item.children.iter().rev());
        }
        Ok(Some(out))
    }
}

/// `VRMMetaLoaderPlugin._v1Import`: the file's metadata, its licence URL one three-vrm accepts.
fn meta(vrm: &Map) -> Result<Map, String> {
    let Some(m) = obj(field(vrm, "meta")) else { return Err(not_native("a VRM without metadata")) };
    let url = field(m, "licenseUrl");
    if text(url) != Some("https://vrm.dev/licenses/1.0/") {
        return Err(format!("VRMMetaLoaderPlugin: The license url \"{}\" is not accepted", to_js_string(url)));
    }
    let mut out = Map::new();
    out.insert("metaVersion".into(), Value::Str("1".into()));
    for k in [
        "name",
        "version",
        "authors",
        "copyrightInformation",
        "contactInformation",
        "references",
        "thirdPartyLicenses",
        "licenseUrl",
        "avatarPermission",
        "allowExcessivelyViolentUsage",
        "allowExcessivelySexualUsage",
        "commercialUsage",
        "allowPoliticalOrReligiousUsage",
        "allowAntisocialOrHateUsage",
        "creditNotation",
        "allowRedistribution",
        "modification",
        "otherLicenseUrl",
    ] {
        out.insert(k.into(), field(m, k).clone());
    }
    Ok(out)
}

/// `VRMHumanoidLoaderPlugin._v1Import`: the model's humanoid bones (the old thumb names moved
/// up one, as three-vrm reads a 1.0-beta file), every required one there.
fn humanoid(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>, vrm: &Map) -> Result<Humanoid, String> {
    let Some(h) = obj(field(vrm, "humanoid")) else { return Err(not_native("a VRM without a humanoid")) };
    let bones = field(h, "humanBones");
    let Some(bones) = obj(bones) else {
        return Err(format!("Cannot read properties of {} (reading 'leftThumbIntermediate')", to_js_string(bones)));
    };
    let previous_thumbs =
        !field(bones, "leftThumbIntermediate").is_nullish() || !field(bones, "rightThumbIntermediate").is_nullish();
    let mut raw: HashMap<&'static str, u32> = HashMap::new();
    for (name, bone) in bones {
        let mut name = name.as_str();
        if previous_thumbs {
            name = match name {
                "leftThumbProximal" => "leftThumbMetacarpal",
                "leftThumbIntermediate" => "leftThumbProximal",
                "rightThumbProximal" => "rightThumbMetacarpal",
                "rightThumbIntermediate" => "rightThumbProximal",
                n => n,
            };
        }
        let node = match obj(bone) {
            Some(b) => field(b, "node").clone(),
            None => return Err(format!("Cannot read properties of {} (reading 'node')", to_js_string(bone))),
        };
        let node = parts.node(&node)?;
        // A name outside the humanoid's list is kept by three-vrm but never read.
        if let Some(&known) = HUMAN_BONES.iter().find(|b| **b == name) {
            raw.insert(known, node);
        }
    }
    let missing: Vec<&str> = REQUIRED.iter().copied().filter(|b| !raw.contains_key(b)).collect();
    if !missing.is_empty() {
        return Err(format!(
            "VRMHumanoidLoaderPlugin: These humanoid bones are required but not exist: {}",
            missing.join(", ")
        ));
    }
    let humanoid = Humanoid::new(three, mw, raw);
    three.add(parts.scene, humanoid.root);
    Ok(humanoid)
}

/// `VRMExpressionLoaderPlugin._v1Import`: each preset (those three-vrm knows) and custom
/// expression, an object in the scene, with its morph target binds.
fn expressions(three: &mut Three, parts: &Parts<'_>, vrm: &Map) -> Result<Option<Expressions>, String> {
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
            binds: Vec::new(),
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
            expression.binds.push(MorphBind { primitives, index, weight });
        }
        manager.list.push(expression);
    }
    Ok(Some(manager))
}

/// `VRMSpringBoneLoaderPlugin._v1Import`: each spring's joints, a joint for each but the last
/// (whose node is the one before's child), then their rest state (`setInitState`).
fn springs(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>) -> Result<Option<Springs>, String> {
    let json = parts.json;
    if !uses(json, "VRMC_springBone") {
        return Ok(None);
    }
    let Some(ext) = obj(field(json, "extensions")).and_then(|e| obj(field(e, "VRMC_springBone"))) else {
        return Ok(None);
    };
    if !text(field(ext, "specVersion")).is_some_and(|v| SPEC_VERSIONS.contains(&v)) {
        return Ok(None);
    }
    let mut manager = Springs::default();
    for spring in list(field(ext, "springs")) {
        let Some(spring) = obj(spring) else { continue };
        let joints = field(spring, "joints");
        if joints.is_nullish() {
            continue;
        }
        let joints = list(joints);
        for pair in joints.windows(2) {
            let (Some(prev), Some(next)) = (obj(&pair[0]), obj(&pair[1])) else { continue };
            let bone = match index(field(prev, "node")).filter(|&i| i < parts.nodes.len()) {
                Some(i) => match parts.nodes[i] {
                    Some(n) => n,
                    None => return Err(not_native("a VRM naming a node outside its scene")),
                },
                None => return Err("Cannot set properties of undefined (setting 'matrixAutoUpdate')".into()),
            };
            let child = index(field(next, "node")).and_then(|i| parts.nodes.get(i).copied().flatten());
            let or = |k: &str, fallback: f64| match field(prev, k) {
                v if v.is_nullish() => fallback,
                v => to_number(v),
            };
            let gravity_dir = match field(prev, "gravityDir") {
                v if v.is_nullish() => [0.0, -1.0, 0.0],
                v => {
                    let xs = list(v);
                    let at = |i: usize| xs.get(i).map_or(f64::NAN, to_number);
                    [at(0), at(1), at(2)]
                }
            };
            let settings = JointSettings {
                stiffness: or("stiffness", 1.0),
                gravity_power: or("gravityPower", 0.0),
                gravity_dir,
                drag_force: or("dragForce", 0.4),
            };
            manager.add(Joint::new(mw, bone, child, settings));
        }
    }
    manager.set_init_state(three, mw);
    Ok(Some(manager))
}

/// `repairMaterials(root)` on what a glTF can hold: a black colour under a map made white, a
/// map's material with no opacity made a cutout, an opaque one flagged transparent made a cutout,
/// colour maps sRGB.
fn repair_materials(three: &mut Three, meshes: &[u32]) -> Result<(), String> {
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
                item.set("alphaTest", Value::Num(latch_value::number::js_max(alpha_test, 0.5)));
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

/// `object.traverse`'s meshes.
fn meshes_under(three: &Three, root: u32) -> Vec<u32> {
    let mut out = Vec::new();
    let mut stack = vec![root];
    while let Some(o) = stack.pop() {
        let Some(item) = three.get(o) else { continue };
        if matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
            out.push(o);
        }
        stack.extend(item.children.iter().rev());
    }
    out
}

/// The VRM's plugins on the built scene, then `fromVrm` and the repair.
fn finish(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>, vrm: &Map) -> Result<Loaded, String> {
    let meta = meta(vrm)?;
    let humanoid = humanoid(three, mw, parts, vrm)?;
    let expressions = expressions(three, parts, vrm)?;
    let springs = springs(three, mw, parts)?;
    // GLTFLoader's `scene.updateMatrixWorld()` once the plugins are done, then `fromVrm`'s.
    mw.update_matrix_world(three, parts.scene, false);
    mw.update_matrix_world(three, parts.scene, true);
    let meshes = meshes_under(three, parts.scene);
    repair_materials(three, &meshes)?;
    let wardrobe = Wardrobe::from(three, &meshes);
    let clips = match three.get(parts.scene).map(|i| i.get("animations").clone()) {
        Some(Value::Array(hs)) => hs.iter().filter_map(|h| three.clip(h)).map(|c| c.name.clone()).collect(),
        _ => Vec::new(),
    };
    Ok(Loaded { vrm: Vrm { scene: parts.scene, humanoid, expressions, springs }, meta, wardrobe, clips })
}

/// The VRM in `doc`, built (see the module's note).
///
/// # Errors
/// What GLTFLoader or three-vrm throws, or a part that isn't native yet.
pub fn build(
    three: &mut Three,
    doc: &Doc,
    buffers: &HashMap<usize, Vec<u8>>,
    pictures: &HashMap<usize, Option<Picture>>,
) -> Result<Loaded, String> {
    let json = doc.json();
    let ext = obj(field(json, "extensions")).and_then(|e| obj(field(e, "VRMC_vrm")));
    let vrm = match ext {
        Some(v) if uses(json, "VRMC_vrm") => v,
        _ => return Err(not_native("a VRM 0.x model")),
    };
    if !text(field(vrm, "specVersion")).is_some_and(|v| SPEC_VERSIONS.contains(&v)) {
        return Err(not_native("a VRM of another version"));
    }
    if let Some(m) = unsupported(json, vrm) {
        return Err(m);
    }
    let plain = gltf::build_vrm(three, doc, buffers, pictures)?;
    let parts = Parts { json, scene: plain.scene, nodes: plain.nodes };
    let mut mw = std::mem::take(&mut three.avatars.matrices);
    let built = finish(three, &mut mw, &parts, vrm);
    if built.is_err() {
        let ids = subtree_ids(three, parts.scene);
        mw.forget(&ids);
        three.free_model(parts.scene);
    }
    three.avatars.matrices = mw;
    built
}

/// Every object under `root`, itself included.
pub fn subtree_ids(three: &Three, root: u32) -> Vec<u32> {
    let mut out = Vec::new();
    let mut stack = vec![root];
    while let Some(o) = stack.pop() {
        let Some(item) = three.get(o) else { continue };
        out.push(o);
        stack.extend(item.children.iter().copied());
    }
    out
}

/// The handle an avatar's root goes out as.
pub fn object(root: u32) -> Value {
    handle(root)
}
