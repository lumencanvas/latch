//! three's `GLTFLoader` (examples/jsm/loaders/GLTFLoader.js, three 0.187), as 3D Model loads a
//! glTF or GLB: the file read ([`read`]), the buffers it names found ([`plan`]), then the scene
//! built as the parser's promises build it ([`make`]), and moved into the flow's [`Three`]
//! ([`Model::place`]).
//!
//! The order three does things in shows in what it makes. Names are made unique as they're met
//! (`createUniqueName`): the scenes', nodes' and cameras' while the parser walks the file, each
//! mesh's once its parts arrive (taken here in the order the walk asked for the meshes). A
//! geometry's attributes are set as their data arrives: an accessor with no buffer view at once,
//! the rest a few promise steps after their buffer, in the order their buffer views were first
//! asked for, and on one view in the order the accessors were. Typed arrays hold what three's
//! do: indices are a `Uint16Array` (hashed by their bytes), a quantized normal an `Int8Array`, a
//! skin's weights normalized back into their bytes.
//!
//! Not loaded natively yet, with an error of its own: AVIF images. A Basis image is refused as the app
//! refuses it.

mod animation;
mod draco;
mod geometry;
mod instances;
mod lights;
mod materials;
mod meshopt;
mod mtoon;
mod objects;
mod physical;
mod read;
mod textures;
mod typed;
mod vrm0_materials;
mod vrm_utils;
mod walk;

pub use draco::{Packed, Unpacked};
pub use read::{extract_url_base, read, resolve_url};
pub use textures::{PictureAsk, PictureFrom, blob_type};

use latch_core::net::Picture;
use latch_core::three::animation::sanitize_node_name;
use latch_core::three::{Three, id_of, math};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, UNDEFINED, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use textures::MapSlot;
use typed::{Attrs, Geometry};

/// The buffers of a file that are here, by number.
pub type Buffers = HashMap<usize, Arc<Vec<u8>>>;

/// The extensions three's loader always knows (its plugins'): an object's `extensions` of other
/// names go into its `userData.gltfExtensions`.
const PLUGINS: [&str; 19] = [
    "KHR_materials_clearcoat",
    "KHR_materials_diffuse_roughness",
    "KHR_materials_dispersion",
    "KHR_texture_basisu",
    "EXT_texture_webp",
    "EXT_texture_avif",
    "KHR_materials_sheen",
    "KHR_materials_transmission",
    "KHR_materials_volume",
    "KHR_materials_ior",
    "KHR_materials_emissive_strength",
    "KHR_materials_specular",
    "KHR_materials_iridescence",
    "KHR_materials_anisotropy",
    "EXT_materials_bump",
    "KHR_lights_punctual",
    "EXT_meshopt_compression",
    "KHR_meshopt_compression",
    "EXT_mesh_gpu_instancing",
];

/// A glTF read: its JSON and, for a GLB, its binary chunk.
pub struct Doc {
    json: Map,
    glb: bool,
    body: Option<Arc<Vec<u8>>>,
    /// The parser's `extensions`: the plugins', those `extensionsUsed` turned on, the binary one.
    known: HashSet<String>,
    /// three-vrm's plugins are on the parser ([`Doc::with_vrm_plugins`]).
    vrm_plugins: bool,
    /// Its Draco meshes, those unpacked before the build ([`Doc::unpacked`]).
    unpacked: Unpacked,
}

impl Doc {
    /// The file's JSON.
    pub fn json(&self) -> &Map {
        &self.json
    }

    /// A GLB with a binary chunk: buffer 0 is its own.
    pub fn has_body(&self) -> bool {
        self.body.is_some()
    }

    /// `buffers`, and the file's own.
    fn with_body(&self, buffers: &Buffers) -> Buffers {
        let mut all = buffers.clone();
        if let Some(b) = &self.body {
            all.entry(0).or_insert_with(|| b.clone());
        }
        all
    }
}

pub(crate) fn obj(v: &Value) -> Option<&Map> {
    match v {
        Value::Object(m) => Some(m),
        _ => None,
    }
}

pub(crate) fn field<'a>(m: &'a Map, k: &str) -> &'a Value {
    m.get(k).unwrap_or(&UNDEFINED)
}

pub(crate) fn list(v: &Value) -> &[Value] {
    match v {
        Value::Array(xs) => xs,
        _ => &[],
    }
}

pub(crate) fn text(v: &Value) -> Option<&str> {
    match v {
        Value::Str(s) => Some(s),
        _ => None,
    }
}

/// The buffer a buffer view's bytes are in: its own, or where they're packed the packed ones'.
fn view_buffer(view: &Map) -> Option<usize> {
    index(field(meshopt::packed(view).unwrap_or(view), "buffer"))
}

/// `v` as an index into a list (`json.nodes[i]`): a whole number.
pub(crate) fn index(v: &Value) -> Option<usize> {
    let n = v.as_num()?;
    (n >= 0.0 && n.fract() == 0.0).then_some(n as usize)
}

/// `String(v)`, as a cache key or a message writes a value.
fn key_part(v: &Value) -> String {
    match v {
        Value::Object(_) => "[object Object]".into(),
        v => to_js_string(v),
    }
}

// ── Typed arrays ────────────────────────────────────────────────────────────────────────────────

// ── The parser ──────────────────────────────────────────────────────────────────────────────────

/// What a node's walk took (`_loadNodeShallow`): its unique name, its mesh and camera.
struct Shallow {
    name: String,
    mesh: Option<usize>,
    camera: Option<usize>,
    light: Option<usize>,
}

/// The names Object.prototype has: `name in nodeNamesUsed` is true for them from the start, and
/// `++` of what's there is NaN.
const PROTOTYPE_NAMES: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

struct Parser<'a> {
    /// A number no other file built has.
    file: u32,
    doc: &'a Doc,
    buffers: &'a Buffers,
    /// `nodeNamesUsed`: a name's count, `None` once it's NaN.
    names_used: HashMap<String, Option<u32>>,
    // The walk: what the parser asks for before anything arrives, in its order.
    scene_names: HashMap<usize, String>,
    shallow: HashMap<usize, Shallow>,
    shallow_order: Vec<usize>,
    loaded: HashSet<usize>,
    mesh_order: Vec<usize>,
    walked_primitives: HashSet<String>,
    camera_names: HashMap<usize, String>,
    light_names: HashMap<usize, String>,
    skins: HashSet<usize>,
    /// Morph targets' accessors, asked once their primitive's attributes have arrived.
    late_accessors: Vec<usize>,
    buffer_asks: Vec<usize>,
    view_rank: HashMap<usize, usize>,
    // The textures asked for: the materials walked, each map slot in the order three assigns it,
    // each texture's cache key (by index), the keys' textures (index, picture), the pictures.
    material_order: Vec<usize>,
    slots: Vec<MapSlot>,
    texture_keys: HashMap<usize, usize>,
    key_index: HashMap<String, usize>,
    keyed: Vec<(usize, usize)>,
    pictures_asked: Vec<PictureAsk>,
    /// How each picture's decode ended (by image index): a bitmap, or none (it failed).
    pictures: &'a HashMap<usize, Option<Picture>>,
    /// What each slot is given (`materialParams[slot]`), by material: slot name and texture.
    slot_textures: HashMap<usize, Vec<(&'static str, u32)>>,
    accessor_rank: HashMap<usize, usize>,
    // `_markDefs`.
    mesh_refs: HashMap<usize, u32>,
    camera_refs: HashMap<usize, u32>,
    light_refs: HashMap<usize, u32>,
    skinned_meshes: HashSet<usize>,
    bones: HashSet<usize>,
    // What's made as the parts arrive.
    attrs: Attrs,
    accessors: HashMap<usize, usize>,
    interleaved_cache: HashMap<String, usize>,
    primitives: HashMap<String, usize>,
    geometries: Vec<Geometry>,
    geometry_items: HashMap<usize, u32>,
    materials: HashMap<usize, u32>,
    default_material: Option<u32>,
    derived_materials: HashMap<String, u32>,
    /// `associations`: which of the file's materials each made one is (or was cloned from).
    associations: HashMap<u32, usize>,
    /// The MToon materials on the meshes, in the order met (`vrmMToonMaterials`).
    mtoon_materials: Vec<u32>,
    mesh_objects: HashMap<usize, u32>,
    mesh_uses: HashMap<usize, u32>,
    camera_objects: HashMap<usize, Option<u32>>,
    camera_uses: HashMap<usize, u32>,
    light_uses: HashMap<usize, u32>,
    light_objects: HashMap<usize, u32>,
    nodes: HashMap<usize, u32>,
    nodes_done: HashSet<usize>,
    /// Each skin's `Skeleton` (`{ bones, boneInverses }`), made once and shared.
    skeletons: HashMap<usize, Value>,
}

fn json_list<'a>(doc: &'a Doc, k: &str) -> &'a [Value] {
    list(field(&doc.json, k))
}

/// `json[k][i]`, which must be there.
fn def<'a>(doc: &'a Doc, k: &str, i: usize) -> Result<&'a Map, String> {
    // (What three reads of one first, for those a file is likely to miss.)
    let first = match k {
        "meshes" => Some("primitives"),
        "accessors" => Some("bufferView"),
        _ => None,
    };
    json_list(doc, k).get(i).and_then(obj).ok_or_else(|| match first {
        Some(property) => format!("Cannot read properties of undefined (reading '{property}')"),
        None => format!("Cannot read properties of undefined ({k}[{i}])"),
    })
}

impl<'a> Parser<'a> {
    fn new(doc: &'a Doc, buffers: &'a Buffers, pictures: &'a HashMap<usize, Option<Picture>>) -> Parser<'a> {
        static FILES: AtomicU32 = AtomicU32::new(0);
        let mut p = Parser {
            file: FILES.fetch_add(1, Ordering::Relaxed),
            doc,
            buffers,
            material_order: Vec::new(),
            slots: Vec::new(),
            texture_keys: HashMap::new(),
            key_index: HashMap::new(),
            keyed: Vec::new(),
            pictures_asked: Vec::new(),
            pictures,
            slot_textures: HashMap::new(),
            names_used: HashMap::new(),
            scene_names: HashMap::new(),
            shallow: HashMap::new(),
            shallow_order: Vec::new(),
            loaded: HashSet::new(),
            mesh_order: Vec::new(),
            walked_primitives: HashSet::new(),
            camera_names: HashMap::new(),
            skins: HashSet::new(),
            late_accessors: Vec::new(),
            buffer_asks: Vec::new(),
            view_rank: HashMap::new(),
            accessor_rank: HashMap::new(),
            mesh_refs: HashMap::new(),
            camera_refs: HashMap::new(),
            light_refs: HashMap::new(),
            light_names: HashMap::new(),
            light_objects: HashMap::new(),
            light_uses: HashMap::new(),
            skinned_meshes: HashSet::new(),
            bones: HashSet::new(),
            attrs: Attrs::default(),
            accessors: HashMap::new(),
            interleaved_cache: HashMap::new(),
            primitives: HashMap::new(),
            geometries: Vec::new(),
            geometry_items: HashMap::new(),
            materials: HashMap::new(),
            default_material: None,
            derived_materials: HashMap::new(),
            associations: HashMap::new(),
            mtoon_materials: Vec::new(),
            mesh_objects: HashMap::new(),
            mesh_uses: HashMap::new(),
            camera_objects: HashMap::new(),
            camera_uses: HashMap::new(),
            nodes: HashMap::new(),
            nodes_done: HashSet::new(),
            skeletons: HashMap::new(),
        };
        p.mark_defs();
        p
    }

    /// `_markDefs`: a skin's joints are bones, a mesh with a skin is skinned, and how many nodes
    /// use each mesh and camera (one used more is cloned for each).
    fn mark_defs(&mut self) {
        for skin in json_list(self.doc, "skins").iter().filter_map(obj) {
            self.bones.extend(list(field(skin, "joints")).iter().filter_map(index));
        }
        for n in json_list(self.doc, "nodes").iter().filter_map(obj) {
            if let Some(m) = index(field(n, "mesh")) {
                *self.mesh_refs.entry(m).or_default() += 1;
                if !matches!(field(n, "skin"), Value::Undefined) {
                    self.skinned_meshes.insert(m);
                }
            }
            if let Some(c) = index(field(n, "camera")) {
                *self.camera_refs.entry(c).or_default() += 1;
            }
            if let Some(l) = lights::of_node(n) {
                *self.light_refs.entry(l).or_default() += 1;
            }
        }
    }

    /// `createUniqueName(name)`.
    fn unique_name(&mut self, name: &str) -> String {
        let s = sanitize_node_name(name);
        match self.names_used.get_mut(&s) {
            Some(Some(n)) => {
                *n += 1;
                format!("{s}_{n}")
            }
            Some(None) => format!("{s}_NaN"),
            None if PROTOTYPE_NAMES.contains(&s.as_str()) => {
                self.names_used.insert(s.clone(), None);
                format!("{s}_NaN")
            }
            None => {
                self.names_used.insert(s.clone(), Some(0));
                s
            }
        }
    }

    /// A part three's plugins would make something of that the native loader can't.
    fn refuse(&self, d: &Map) -> Result<(), String> {
        for k in obj(field(d, "extensions")).into_iter().flat_map(|e| e.keys()) {
            let k = k.as_str();
            let handled = meshopt::NAMES.contains(&k)
                || physical::is_plugin(k)
                || matches!(
                    k,
                    lights::LIGHTS
                        | draco::NAME
                        | instances::NAME
                        | "KHR_mesh_quantization"
                        | "KHR_materials_unlit"
                        | "KHR_binary_glTF"
                        | "KHR_texture_basisu"
                        | "EXT_texture_webp"
                );
            if self.doc.known.contains(k) && !handled {
                return Err(format!("3D Model: {k} isn't loaded natively yet"));
            }
        }
        Ok(())
    }

    // ── What's made as the parts arrive ──
}

/// `assignExtrasToUserData(object, def)`.
fn extras(ud: &mut Map, d: &Map) {
    if let Value::Object(e) = field(d, "extras") {
        for (k, v) in e.iter() {
            ud.insert(k.clone(), v.clone());
        }
    }
}

/// `addUnknownExtensionsToUserData`: an extension three doesn't know, kept in `gltfExtensions`.
fn unknown_extensions(known: &HashSet<String>, ud: &mut Map, d: &Map) {
    let Value::Object(exts) = field(d, "extensions") else { return };
    for (k, v) in exts.iter() {
        if known.contains(k) {
            continue;
        }
        let mut g = match ud.get("gltfExtensions") {
            Some(Value::Object(m)) => (**m).clone(),
            _ => Map::new(),
        };
        g.insert(k.clone(), v.clone());
        ud.insert("gltfExtensions".into(), Value::object(g));
    }
}

/// [`unknown_extensions`] into an item's own `userData`.
fn add_unknown(three: &mut Three, known: &HashSet<String>, id: u32, d: &Map) {
    let Some(item) = three.get_mut(id) else { return };
    let mut ud = match item.get("userData") {
        Value::Object(m) => (**m).clone(),
        _ => Map::new(),
    };
    unknown_extensions(known, &mut ud, d);
    if !ud.is_empty() {
        item.set("userData", Value::object(ud));
    }
}

/// `object.name || object.uuid`: three's uuid is random, so an unnamed object is given one of its
/// own natively (`file` is a number no other file has), kept where a binding finds it.
fn object_name(three: &mut Three, file: u32, id: u32) -> String {
    let Some(item) = three.get_mut(id) else { return String::new() };
    if item.get("name").truthy() {
        return to_js_string(item.get("name"));
    }
    if let Value::Str(u) = item.get("uuid") {
        return u.clone();
    }
    let uuid = format!("{file:08x}-0000-4000-8000-{id:012x}");
    item.set("uuid", Value::Str(uuid.clone()));
    uuid
}

fn vec3(v: &Value) -> math::V3 {
    let xs = list(v);
    std::array::from_fn(|i| xs.get(i).map_or(f64::NAN, to_number))
}

fn quat(v: &Value) -> math::Quat {
    let xs = list(v);
    std::array::from_fn(|i| xs.get(i).map_or(f64::NAN, to_number))
}

fn nums(xs: &[f64]) -> Value {
    Value::array(xs.iter().map(|x| Value::Num(*x)).collect())
}

/// What a read file asks for: its buffers to fetch (number, `uri`) and its pictures.
pub type Plan = (Vec<(usize, Value)>, Vec<PictureAsk>);

/// The buffers a file needs that aren't in it (each one's number and `uri`, in the order the
/// parser asks for them; the GLB's own is buffer 0 with no `uri`), and its pictures, in the
/// order `loadImageSource` asks for them.
///
/// # Errors
/// What three throws as it walks the file, or a part the native loader can't load yet.
pub fn plan(doc: &Doc) -> Result<Plan, String> {
    let (none, no_pictures) = (HashMap::new(), HashMap::new());
    let mut p = Parser::new(doc, &none, &no_pictures);
    p.walk()?;
    let mut out = Vec::new();
    for &b in &p.buffer_asks {
        let uri = field(def(doc, "buffers", b)?, "uri").clone();
        if !(matches!(uri, Value::Undefined) && b == 0) {
            out.push((b, uri));
        }
    }
    Ok((out, p.pictures_asked))
}

/// `loadBufferView(v)` of the buffers here (a GLB's own as buffer 0): a picture's bytes.
///
/// # Errors
/// What three throws slicing it.
pub fn view_bytes(doc: &Doc, buffers: &Buffers, view: usize) -> Result<Vec<u8>, String> {
    let all = doc.with_body(buffers);
    let none = HashMap::new();
    Parser::new(doc, &all, &none).buffer_view(view)
}

/// What a file's build makes: `gltf.scene` (the file's `scenes[json.scene || 0]`) with its clips
/// (`gltf.scene.animations = gltf.animations`), and what three-vrm's plugins go by
/// ([`Doc::with_vrm_plugins`]). `fromVrm`'s `removeUnnecessaryVertices` and `combineSkeletons` are
/// done here, while the parts are at hand: nothing the plugins make depends on them.
pub struct Plain {
    /// The scene as GLTFLoader hands it.
    pub scene: u32,
    /// Each glTF node's object (`parser.getDependency('node', i)`), `None` for one the scenes
    /// don't hold.
    pub nodes: Vec<Option<u32>>,
    /// Which of the file's materials each material is, or was cloned from (`parser.associations`).
    pub associations: HashMap<u32, usize>,
    /// The MToon materials, in the order their meshes loaded (`gltf.userData.vrmMToonMaterials`).
    pub mtoon: Vec<u32>,
}

/// A file built, or why it can't be: what three throws as its parts arrive, or a part the native
/// loader can't load yet.
pub struct Made {
    pub doc: Doc,
    pub model: Result<Model, String>,
}

/// A file's model, in a store of its own.
pub struct Model {
    pub three: Three,
    pub plain: Plain,
}

/// `doc` built, with its buffers and its pictures: too long for a frame. What the parser made that
/// the scene doesn't hold (other scenes, a shared mesh's original) is let go of.
pub fn make(doc: Doc, buffers: &Buffers, pictures: &HashMap<usize, Option<Picture>>) -> Made {
    let mut three = Three::default();
    let model = build(&mut three, &doc, buffers, pictures).map(|mut plain| {
        prune(&mut three, plain.scene);
        plain.mtoon.retain(|m| three.get(*m).is_some());
        Model { three, plain }
    });
    Made { doc, model }
}

impl Model {
    /// The model moved into the flow's store.
    pub fn place(self, three: &mut Three) -> Plain {
        let by = three.adopt(self.three);
        let Plain { scene, nodes, associations, mtoon } = self.plain;
        Plain {
            scene: scene + by,
            nodes: nodes.into_iter().map(|n| n.map(|n| n + by)).collect(),
            associations: associations.into_iter().map(|(m, of)| (m + by, of)).collect(),
            mtoon: mtoon.into_iter().map(|m| m + by).collect(),
        }
    }
}

/// What a build made that its scene doesn't hold let go of.
fn prune(three: &mut Three, scene: u32) {
    let keep = reachable(three, scene);
    for id in three.item_ids() {
        if !keep.contains(&id) {
            let lost = three.get(id).map(|i| list(i.get("animations")).to_vec()).unwrap_or_default();
            three.free(id);
            three.free_clips(&lost);
        }
    }
}

/// Everything a model's root holds: its objects, their geometries and materials.
fn reachable(three: &Three, root: u32) -> HashSet<u32> {
    let mut out = HashSet::new();
    let mut stack = vec![root];
    while let Some(id) = stack.pop() {
        let Some(item) = three.get(id) else { continue };
        if !out.insert(id) {
            continue;
        }
        for k in ["geometry", "material"] {
            let parts: Vec<u32> = match item.get(k) {
                Value::Array(ms) => ms.iter().filter_map(id_of).collect(),
                v => id_of(v).into_iter().collect(),
            };
            for part in parts {
                out.insert(part);
                out.extend(three.get(part).into_iter().flat_map(|m| m.maps()).map(|(_, texture)| texture));
            }
        }
        stack.extend(item.children.iter().copied());
    }
    out
}

fn build(
    three: &mut Three,
    doc: &Doc,
    buffers: &Buffers,
    pictures: &HashMap<usize, Option<Picture>>,
) -> Result<Plain, String> {
    let all = doc.with_body(buffers);
    let mut p = Parser::new(doc, &all, pictures);
    p.walk()?;
    p.textures(three);
    // The meshes, as their parts arrive (in the order the walk asked for them); then each node.
    for m in p.mesh_order.clone() {
        p.mesh(three, m)?;
    }
    for n in p.shallow_order.clone() {
        p.node_object(three, n)?;
    }
    let mut scenes = Vec::new();
    for s in 0..json_list(doc, "scenes").len() {
        let sd = def(doc, "scenes", s)?;
        let scene = three.make("Group");
        let mut ud = Map::new();
        extras(&mut ud, sd);
        unknown_extensions(&doc.known, &mut ud, sd);
        if let Some(item) = three.get_mut(scene) {
            if let Some(name) = p.scene_names.get(&s) {
                item.set("name", Value::Str(name.clone()));
            }
            if !ud.is_empty() {
                item.set("userData", Value::object(ud));
            }
        }
        for n in list(field(sd, "nodes")) {
            let node = p.node(three, index(n).ok_or("a scene's node isn't one")?)?;
            // One already placed (in another scene, or a child) goes in as a copy.
            let node = if three.parent(node).is_some() { three.clone_object(node).unwrap_or(node) } else { node };
            three.add(scene, node);
        }
        scenes.push(scene);
    }
    let mut clips = Vec::new();
    for a in 0..json_list(doc, "animations").len() {
        let clip = p.animation(three, a)?;
        clips.push(three.add_clip(clip));
    }
    let which = field(&doc.json, "scene");
    let at = if which.truthy() { index(which) } else { Some(0) };
    let Some(&scene) = at.and_then(|i| scenes.get(i)) else {
        three.free_clips(&clips);
        return Err("Cannot set properties of undefined (setting 'animations')".into());
    };
    if let Some(item) = three.get_mut(scene) {
        item.set("animations", Value::array(clips));
    }
    if doc.vrm_plugins {
        p.drop_unused_vertices(three, scene)?;
        p.combine_skeletons(three, scene)?;
    }
    p.describe_geometries(three);
    let nodes = (0..json_list(doc, "nodes").len()).map(|n| p.nodes.get(&n).copied()).collect();
    Ok(Plain { scene, nodes, associations: p.associations, mtoon: p.mtoon_materials })
}

/// `object.traverse`'s order: the object, then each child's subtree.
fn subtree(three: &Three, root: u32) -> Vec<u32> {
    let mut out = Vec::new();
    let mut stack = vec![root];
    while let Some(o) = stack.pop() {
        out.push(o);
        if let Some(it) = three.get(o) {
            stack.extend(it.children.iter().rev());
        }
    }
    out
}
