//! `loadAvatar(url, { vrm: vrmHook() })` once a character's file is read, and LATCH's `unifyRig`.
//!
//! A VRM ([`build`]): GLTFLoader with three-vrm's `VRMLoaderPlugin` (its `afterRoot`: meta, humanoid,
//! expressions, look-at, spring bones, node constraints, each in a file here, a VRM 0.x's together in
//! `vrm0`), `fromVrm` (`removeUnnecessaryVertices`, `combineSkeletons`, a 0.x turned round, the world
//! matrices), then `repairMaterials` and the wardrobe.
//!
//! A GLB, glTF or FBX character ([`plain`]): `repairMaterials`, then the model placed as a VRM is
//! (`normalize`: its bones found by name, its units and its floor), and the wardrobe.
//!
//! What isn't in the body's frame then (all but a VRM 1.0) gets a skeleton that is (`to_vrm`).

mod constraints;
mod expressions;
mod faces;
pub(super) mod hidden;
mod humanoid;
mod look_at;
mod material_binds;
mod meta;
mod normalize;
mod repair;
mod springs;
mod to_vrm;
mod units;
mod vrm0;

use super::wardrobe::Wardrobe;
use crate::model::gltf::{self, Doc, field, index, list, obj, text};
use latch_core::net::Picture;
use latch_core::three::vrm::{Matrices, Vrm};
use latch_core::three::{Three, handle};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value};
use std::collections::HashMap;

/// A loaded character: what three-vrm runs of it, a VRM's metadata (`vrm.meta`), its wardrobe, its
/// clips' names, whose naming its bones follow, and what its loader had to say.
pub struct Loaded {
    pub vrm: Vrm,
    pub meta: Option<Map>,
    pub wardrobe: Wardrobe,
    pub clips: Vec<String>,
    pub dialect: &'static str,
    pub warnings: Vec<String>,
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

/// `v.key`: undefined where there's none, an error where `v` has no properties.
fn read<'a>(v: &'a Value, key: &str) -> Result<&'a Value, String> {
    if v.is_nullish() {
        return Err(format!("Cannot read properties of {} (reading '{key}')", to_js_string(v)));
    }
    Ok(obj(v).map_or(&Value::Undefined, |m| field(m, key)))
}

/// `v ?? otherwise`, a number.
fn num(v: &Value, otherwise: f64) -> f64 {
    if v.is_nullish() { otherwise } else { to_number(v) }
}

/// `new Vector3().fromArray(v ?? otherwise)`.
fn v3(v: &Value, otherwise: [f64; 3]) -> [f64; 3] {
    if v.is_nullish() {
        return otherwise;
    }
    let xs = list(v);
    std::array::from_fn(|i| xs.get(i).map_or(f64::NAN, to_number))
}

const SPEC_VERSIONS: [&str; 2] = ["1.0", "1.0-beta"];

/// The VRM's file read so far, for the plugins: its JSON and what the loader made of it.
struct Parts<'a> {
    json: &'a Map,
    scene: u32,
    nodes: Vec<Option<u32>>,
    /// Which of the file's materials each material is.
    associations: HashMap<u32, usize>,
    /// The MToon materials.
    mtoon: Vec<u32>,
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

    /// `threeNodes[i]`: none where the file has no such node.
    fn any_node(&self, i: &Value) -> Result<Option<u32>, String> {
        match index(i).filter(|&i| i < self.nodes.len()) {
            Some(_) => self.node(i).map(Some),
            None => Ok(None),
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

/// `object.traverse`: the object, then each child's subtree.
pub fn subtree(three: &Three, root: u32) -> Vec<u32> {
    let mut out = Vec::new();
    let mut stack = vec![root];
    while let Some(o) = stack.pop() {
        let Some(item) = three.get(o) else { continue };
        out.push(o);
        stack.extend(item.children.iter().rev());
    }
    out
}

/// `object.traverse`'s meshes.
fn meshes_under(three: &Three, root: u32) -> Vec<u32> {
    let mesh = |i: &latch_core::three::Item| matches!(i.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh");
    subtree(three, root).into_iter().filter(|&o| three.get(o).is_some_and(mesh)).collect()
}

/// A file's VRM part, by its version.
enum Version<'a> {
    One(&'a Map),
    Zero(&'a Map),
}

impl Version<'_> {
    fn of(json: &Map) -> Result<Version<'_>, String> {
        let part = |name: &str| obj(field(json, "extensions")).and_then(|e| obj(field(e, name)));
        match (part("VRMC_vrm").filter(|_| uses(json, "VRMC_vrm")), part("VRM")) {
            (Some(v), _) if text(field(v, "specVersion")).is_some_and(|v| SPEC_VERSIONS.contains(&v)) => {
                Ok(Version::One(v))
            }
            (_, Some(v)) => Ok(Version::Zero(v)),
            _ => Err(not_native("a VRM of another version")),
        }
    }
}

/// The VRM's plugins on the built scene, then `fromVrm`, the repair, and for a 0.x `unifyRig`.
fn finish(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>, version: &Version<'_>) -> Result<Loaded, String> {
    let (meta, humanoid, expressions, look_at, springs) = match version {
        Version::One(vrm) => {
            let meta = meta::meta(vrm)?;
            let humanoid = humanoid::humanoid(three, mw, parts, vrm)?;
            let expressions = expressions::expressions(three, parts, vrm)?;
            let look_at = look_at::look_at(three, mw, vrm, &humanoid, expressions.is_some());
            (meta, humanoid, expressions, look_at, springs::springs(three, mw, parts)?)
        }
        Version::Zero(vrm) => {
            let meta = vrm0::meta(vrm)?;
            let humanoid = vrm0::humanoid(three, mw, parts, vrm)?;
            let expressions = vrm0::expressions(three, parts, vrm)?;
            let look_at = vrm0::look_at(three, mw, vrm, &humanoid, expressions.is_some());
            (meta, humanoid, expressions, look_at, vrm0::springs(three, mw, parts, vrm)?)
        }
    };
    let constraints = constraints::constraints(three, mw, parts)?;
    // GLTFLoader's `scene.updateMatrixWorld()` once the plugins are done, then `fromVrm`'s, a 0.x
    // turned round to face the camera first (`rotateVRM0`).
    mw.update_matrix_world(three, parts.scene, false);
    let turned = matches!(version, Version::Zero(_));
    if turned && let Some(scene) = three.get_mut(parts.scene) {
        scene.set_rotation([0.0, std::f64::consts::PI, 0.0].map(Value::Num));
    }
    mw.update_matrix_world(three, parts.scene, true);
    let meshes = meshes_under(three, parts.scene);
    repair::repair_materials(three, &meshes);
    let wardrobe = Wardrobe::from(three, &meshes);
    let clips = clip_names(three, parts.scene);
    let materials = parts.mtoon.clone();
    let vrm = Vrm { root: parts.scene, humanoid, expressions, look_at, constraints, springs, materials };
    let vrm = if turned { to_vrm::body_aligned(three, mw, vrm) } else { vrm };
    Ok(Loaded { vrm, meta: Some(meta), wardrobe, clips, dialect: "vrm", warnings: Vec::new() })
}

/// The names of the clips an object holds.
fn clip_names(three: &Three, o: u32) -> Vec<String> {
    match three.get(o).map(|i| i.get("animations")) {
        Some(Value::Array(hs)) => hs.iter().filter_map(|h| three.clip(h)).map(|c| c.name.clone()).collect(),
        _ => Vec::new(),
    }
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
    let version = Version::of(json)?;
    let gltf::Plain { scene, nodes, associations, mtoon } = gltf::build_vrm(three, doc, buffers, pictures)?;
    let parts = Parts { json, scene, nodes, associations, mtoon };
    let mut mw = std::mem::take(&mut three.avatars.matrices);
    let built = finish(three, &mut mw, &parts, &version);
    if built.is_err() {
        let ids = subtree(three, parts.scene);
        mw.forget(&ids);
        three.free_model(parts.scene);
    }
    three.avatars.matrices = mw;
    built
}

/// A model that isn't a VRM, read by GLTFLoader or FBXLoader, made a character. `fbx`, for an FBX,
/// names the meshes its file switches off, which FBXLoader shows.
///
/// # Errors
/// A model without a body's bones; it is let go of.
pub fn plain(three: &mut Three, model: u32, fbx: Option<&[String]>) -> Result<Loaded, String> {
    let mut mw = std::mem::take(&mut three.avatars.matrices);
    let built = character(three, &mut mw, model, fbx);
    if built.is_err() {
        mw.forget(&subtree(three, model));
        three.free_model(model);
    }
    three.avatars.matrices = mw;
    built
}

fn character(three: &mut Three, mw: &mut Matrices, model: u32, fbx: Option<&[String]>) -> Result<Loaded, String> {
    let mut warnings = Vec::new();
    if fbx.is_some_and(|hidden| hidden::hide(three, model, hidden)) {
        warnings.push("meshes the file stores hidden start hidden. show them from the wardrobe.".to_owned());
    }
    // (The maps a standard material has no use for go with the ones they were on.)
    expressions::freeing_textures(three, model, |three| {
        let meshes = meshes_under(three, model);
        repair::repair_materials(three, &meshes);
        Ok(())
    })?;
    let humanoid = normalize::normalize(three, mw, model)?;
    warnings.extend(humanoid.warnings);
    let meshes = meshes_under(three, humanoid.root);
    let wardrobe = Wardrobe::from(three, &meshes);
    let clips = clip_names(three, model);
    let vrm = to_vrm::to_vrm(three, mw, humanoid.root, humanoid.bones);
    // Clip Player finds a model's clips on the avatar's object. (FBXLoader puts them on the model
    // too; GLTFLoader hands them over beside it.)
    let handles = three.get(model).map(|m| m.get("animations").clone()).unwrap_or(Value::Undefined);
    if fbx.is_none()
        && let Some(m) = three.get_mut(model)
    {
        m.set("animations", Value::array(Vec::new()));
    }
    if let Some(group) = three.get_mut(vrm.root) {
        group.set("animations", handles);
    }
    Ok(Loaded { vrm, meta: None, wardrobe, clips, dialect: humanoid.dialect, warnings })
}

/// The handle an avatar's root goes out as.
pub fn object(root: u32) -> Value {
    handle(root)
}
