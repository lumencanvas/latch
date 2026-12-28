//! three.js's scene objects, materials and geometries as the 3D nodes build them
//! (`registry/3d/*`, `services/visual/ThreeRenderer.ts`; docs/agents/plans/N9_3D_2026-12-18.md).
//!
//! An object on a wire is a handle, `Value::Opaque("three#<n>")`, into the flow's [`Three`] (shared
//! state, as TypeScript's module maps in `registry/3d/shared.ts` are): `===` on two of them is the
//! same object. Each item is its kind and a bag of what tests/helpers/threeDescribe.ts writes of
//! it, starting from a fresh three.js object of that kind (`defaults.json`, made from three.js and
//! checked against it by tests/unit/vectors/threeDefaults.test.ts). A value stays as the node set
//! it: three stores what it's given (`position.set('2', …)` holds a string), and converts only
//! where it computes. The host's renderer reads the bag to draw ([`crate::gfx::Gfx::three_render`]).

pub mod animation;
pub mod color;
pub mod depth_mesh;
pub mod describe;
pub mod environment;
pub mod math;
pub mod particles;
pub mod pick;
pub mod points;
pub mod pose;
pub mod splats;
pub mod tube;
pub mod vrm;

use crate::net::Net;
use crate::shared::Shared;
use latch_value::json;
use latch_value::number::to_number;
use latch_value::{Map, Value};
use math::{M4, V3};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};

/// Where an object keeps three's Euler (`rotation`), and the quaternion it goes with: never
/// described.
const EULER: &str = "_euler";
/// Where a light keeps the object it aims at when that's one in the scene (a glTF's, a child of its
/// own); never described. `null` once cloned: three's copy aims at an object in no scene, whose world
/// matrix is never made, so at the origin.
pub const AIM: &str = "_aim";
const EULER_FOR: &str = "_eulerFor";

/// Numbers from here on are a host's to give, for objects of its own the flow holds
/// ([`crate::host::SceneHost`]).
pub const HOST_ITEMS: u32 = 0x8000_0000;

/// One three.js object, material or geometry.
#[derive(Debug, Clone)]
pub struct Item {
    /// Its class (`type`): `Mesh`, `MeshStandardMaterial`, `BoxGeometry`.
    pub kind: String,
    /// What the description writes of it besides its number, kind and children, in any order (the
    /// description has its own). Other items in it are handles.
    pub props: Map,
    pub parent: Option<u32>,
    pub children: Vec<u32>,
}

impl Item {
    pub fn is_material(&self) -> bool {
        self.kind.ends_with("Material")
    }
    pub fn is_geometry(&self) -> bool {
        self.kind.ends_with("Geometry")
    }
    /// three's `type`, which the description writes: an `InstancedMesh` keeps its `Mesh`.
    pub fn type_name(&self) -> &str {
        match self.kind.as_str() {
            "InstancedMesh" => "Mesh",
            // Spark's splats: a `SplatGenerator`, an `Object3D` to three.
            "SplatMesh" => "Object3D",
            // Environment 3D's light: a `CubeTexture`, as three's PMREM generator makes it.
            "PMREMTexture" => "CubeTexture",
            k => k,
        }
    }
    /// A material's textures: each slot that has one, and the texture's id.
    pub fn maps(&self) -> impl Iterator<Item = (&'static str, u32)> {
        let toon: &[&str] = if self.kind == "MToonMaterial" { &describe::MTOON_MAPS } else { &[] };
        describe::MATERIAL_MAPS.iter().chain(toon).filter_map(|k| Some((*k, id_of(self.get(k))?)))
    }
    pub fn is_texture(&self) -> bool {
        self.kind.ends_with("Texture")
    }
    pub fn is_object(&self) -> bool {
        !self.is_material() && !self.is_geometry() && !self.is_texture()
    }
    pub fn is_light(&self) -> bool {
        self.kind.ends_with("Light")
    }
    pub fn is_camera(&self) -> bool {
        self.kind.ends_with("Camera")
    }

    /// A prop, `undefined` when it has none.
    pub fn get(&self, key: &str) -> &Value {
        static UNDEFINED: Value = Value::Undefined;
        self.props.get(key).unwrap_or(&UNDEFINED)
    }

    pub fn set(&mut self, key: &str, v: Value) {
        self.props.insert(key.to_owned(), v);
    }

    /// A vector prop's components as stored (`position`, `scale`).
    pub fn vec(&self, key: &str) -> Vec<Value> {
        match self.get(key) {
            Value::Array(xs) => xs.to_vec(),
            _ => Vec::new(),
        }
    }

    /// A vector prop as numbers, as three's arithmetic reads it (`a.x - b.x`).
    pub fn vec_num(&self, key: &str) -> V3 {
        let v = self.vec(key);
        let n = |i: usize| v.get(i).map_or(f64::NAN, to_number);
        [n(0), n(1), n(2)]
    }

    /// `quaternion` as numbers.
    pub fn quat(&self) -> math::Quat {
        let v = self.vec("quaternion");
        let n = |i: usize| v.get(i).map_or(f64::NAN, to_number);
        [n(0), n(1), n(2), n(3)]
    }

    /// `v.set(x, y, z)`: the values as given (a missing `z` keeps the old one, as three's does).
    pub fn set_vec(&mut self, key: &str, xs: &[Value]) {
        let mut v = self.vec(key);
        for (i, x) in xs.iter().enumerate() {
            if i < v.len() && !(i == 2 && matches!(x, Value::Undefined)) {
                v[i] = x.clone();
            }
        }
        self.set(key, Value::array(v));
    }

    pub fn set_nums(&mut self, key: &str, xs: &[f64]) {
        self.set(key, Value::array(xs.iter().map(|x| Value::Num(*x)).collect()));
    }

    /// three's `rotation` (XYZ), which it keeps in step with the quaternion: as last set while the
    /// quaternion is still the one that set, else the quaternion's (`setFromQuaternion`, as
    /// three's `onChange` makes it). A fresh object's is `(0, 0, 0)`.
    pub fn rotation(&self) -> [Value; 3] {
        if let Some(e) = self.set_as_euler() {
            return [e[0].clone(), e[1].clone(), e[2].clone()];
        }
        let q = self.quat();
        if q.iter().zip([0.0, 0.0, 0.0, 1.0]).all(|(a, b)| a.to_bits() == f64::to_bits(b)) {
            return [Value::Num(0.0), Value::Num(0.0), Value::Num(0.0)];
        }
        math::euler_xyz_from_quat(q).map(Value::Num)
    }

    /// The angles `rotation` was last set by, while the quaternion is still the one they made.
    pub fn set_as_euler(&self) -> Option<&Arc<Vec<Value>>> {
        match (self.get(EULER), self.get(EULER_FOR), self.get("quaternion")) {
            (Value::Array(e), Value::Array(at), Value::Array(q))
                if e.len() == 3
                    && at.len() == q.len()
                    && at.iter().zip(q.iter()).all(|(a, b)| latch_value::strict_eq(a, b)) =>
            {
                Some(e)
            }
            _ => None,
        }
    }

    /// three's `quaternion` and `rotation` as an object of a host's has them.
    pub fn set_turn(&mut self, quaternion: Value, rotation: Value) {
        self.set("quaternion", quaternion.clone());
        self.set(EULER, rotation);
        self.set(EULER_FOR, quaternion);
    }

    /// `rotation.set(x, y, z)` (kept as given): the quaternion set from it (`setFromEuler`).
    pub fn set_rotation(&mut self, e: [Value; 3]) {
        let q = math::quat_from_euler_xyz(to_number(&e[0]), to_number(&e[1]), to_number(&e[2]));
        self.set_nums("quaternion", &q);
        self.set(EULER, Value::array(e.to_vec()));
        self.set(EULER_FOR, self.get("quaternion").clone());
    }

    /// `quaternion.copy(…)` and the like: the Euler follows it, as three's `onChange` sets it.
    fn rotation_from_quaternion(&mut self) {
        let e = math::euler_xyz_from_quat(self.quat());
        self.set(EULER, Value::array(e.map(Value::Num).to_vec()));
        self.set(EULER_FOR, self.get("quaternion").clone());
    }

    /// `userData`, as an object (a fresh one when it has none).
    pub fn user_data(&self) -> Map {
        match self.get("userData") {
            Value::Object(m) => (**m).clone(),
            _ => Map::new(),
        }
    }

    pub fn set_user_data(&mut self, key: &str, v: Value) {
        let mut m = self.user_data();
        m.insert(key.to_owned(), v);
        self.set("userData", Value::object(m));
    }
}

/// three.js's fresh objects, by kind.
fn defaults() -> &'static HashMap<String, Map> {
    static TABLE: OnceLock<HashMap<String, Map>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let table = latch_value::json::parse(include_str!("defaults.json")).expect("three/defaults.json parses");
        let Value::Object(kinds) = table else { panic!("three/defaults.json is an object") };
        kinds
            .iter()
            .map(|(kind, d)| {
                let Value::Object(d) = d else { panic!("{kind}'s defaults are an object") };
                let mut props = (**d).clone();
                props.shift_remove("kind");
                // What JSON can't hold, as the recordings write it.
                for v in props.values_mut() {
                    if matches!(v, Value::Object(o) if o.get("$num").is_some_and(|n| n.is_str("Infinity"))) {
                        *v = Value::Num(f64::INFINITY);
                    }
                }
                (kind.clone(), props)
            })
            .collect()
    })
}

/// A handle's item number.
pub fn id_of(v: &Value) -> Option<u32> {
    match v {
        Value::Opaque(s) => s.strip_prefix("three#")?.parse().ok(),
        _ => None,
    }
}

/// The handle of item `id`.
pub fn handle(id: u32) -> Value {
    Value::Opaque(format!("three#{id}"))
}

/// A Scene 3D node's own helpers and the upstream objects it holds (`SceneNodeState`).
#[derive(Debug, Clone)]
pub struct SceneNode {
    pub grid: Option<u32>,
    pub ambient: u32,
    pub directional: u32,
    pub current: Vec<u32>,
}

/// A Group 3D node's sources and its copies of them (`groupState`), in order.
#[derive(Debug, Clone, Default)]
pub struct GroupNode {
    pub inputs: Vec<u32>,
    pub clones: Vec<u32>,
}

/// The items by number, each with when it last changed: a host that keeps objects of its own for
/// them (a page's three.js) reads what changed since it last looked ([`Three::changed_since`]).
#[derive(Debug, Default)]
struct Items {
    map: HashMap<u32, (Item, u64)>,
    revision: u64,
}

impl Items {
    fn get(&self, id: &u32) -> Option<&Item> {
        self.map.get(id).map(|(item, _)| item)
    }
    /// Counted as a change, whatever the caller does with it.
    fn get_mut(&mut self, id: &u32) -> Option<&mut Item> {
        self.revision += 1;
        let now = self.revision;
        self.map.get_mut(id).map(|(item, at)| {
            *at = now;
            item
        })
    }
    fn insert(&mut self, id: u32, item: Item) {
        self.revision += 1;
        self.map.insert(id, (item, self.revision));
    }
    fn remove(&mut self, id: &u32) -> Option<Item> {
        self.revision += 1;
        self.map.remove(id).map(|(item, _)| item)
    }
    fn contains_key(&self, id: &u32) -> bool {
        self.map.contains_key(id)
    }
    fn keys(&self) -> impl Iterator<Item = &u32> {
        self.map.keys()
    }
}

/// The flow's three.js objects, and what the 3D nodes keep of them by node (`registry/3d/shared.ts`'s
/// maps and `ThreeRenderer`'s pools), disposed as its `3d` lifecycle disposes them.
#[derive(Debug, Default)]
pub struct Three {
    items: Items,
    next: u32,
    /// `nodeObjects`: a node's own object (a primitive's mesh, a light).
    pub node_objects: HashMap<String, u32>,
    /// `primitiveDefaultMaterials`.
    pub primitive_materials: HashMap<String, u32>,
    /// `primitiveGeoKeys`.
    pub geo_keys: HashMap<String, String>,
    /// `sceneNodeState`.
    pub scene_nodes: HashMap<String, SceneNode>,
    /// `groupState`.
    pub groups: HashMap<String, GroupNode>,
    /// `ThreeRenderer`'s scenes, by node.
    pub scenes: HashMap<String, u32>,
    /// `ThreeRenderer`'s cameras, by node, with the `type` each was made for (as given: the next
    /// frame's is compared with `===`).
    pub cameras: HashMap<String, (u32, Value)>,
    /// `nodeMaterials`: Material 3D's material, with the `type` it was made for (compared with
    /// `!==` next frame).
    pub node_materials: HashMap<String, (u32, Value)>,
    /// A node's materials replaced on a change of type: three's `dispose()` leaves one on the
    /// meshes holding it, so it's freed with the node.
    pub retired_materials: HashMap<String, Vec<u32>>,
    /// `canvasTextures`: a node's texture per slot (Material 3D's maps), freed with the node.
    pub node_textures: HashMap<String, Vec<(&'static str, u32)>>,
    /// What a node's script cloned, each clone's whole tree (a browser leaves them to its
    /// collector): freed with the node.
    pub script_clones: HashMap<String, Vec<u32>>,
    /// Instances 3D's `colA` and `colB`: the module's, shared by every Instances 3D node (a colour
    /// three can't read keeps the last one any of them set). White until one is set.
    pub instance_colors: Option<[color::Rgb; 2]>,
    /// `ThreeRenderer`'s render targets: name by key, and each node's key.
    targets: HashMap<String, String>,
    target_keys: HashMap<String, String>,
    n_targets: u32,
    /// Environment 3D's `envs`, in the order made (as the app's map lets go of them).
    pub environments: Vec<(String, environment::EnvironmentState)>,
    /// Animation clips, by the number in their handles (`clip#<n>`): what an object's
    /// `animations` holds.
    pub clips: HashMap<u64, Arc<animation::Clip>>,
    pub next_clip: u64,
    /// Clip Player's rigs (`clipRigs`), released (`stopAllAction`, `uncacheRoot`) with the node.
    pub clip_rigs: HashMap<String, ClipRig>,
    /// 3D Model's load in flight or failed (`gltfLoadState`): the key it loads, its number, and
    /// the error it ended with.
    pub model_loads: HashMap<String, ModelLoad>,
    /// 3D Model's loaded model and the key it was loaded for (`loadedGLTFs`, `loadedGLTFUrls`).
    pub models: HashMap<String, (u32, String)>,
    next_load: u64,
    /// Particles 3D's rigs (`particleRigs`), freed with the node.
    pub particles: HashMap<String, particles::Rig>,
    /// Points 3D's objects (`pointsStates`), freed with the node.
    pub points: HashMap<String, points::PointsRig>,
    /// Depth to 3D's objects (`depthMeshStates`), freed with the node.
    pub depth_meshes: HashMap<String, depth_mesh::DepthMeshRig>,
    /// Gaussian Splat's objects and loads (`splatStates`), freed with the node.
    pub splats: HashMap<String, splats::SplatNode>,
    /// The splat hooks' material (`HOOK_MATERIAL`): the module's, one for every hook, made with
    /// the first and kept (as the app keeps it).
    pub splat_hook_material: Option<u32>,
    /// Particles 3D's sprite (`spriteTexture()`): the module's, made with the first batch and
    /// kept for the page.
    pub particle_sprite: Option<u32>,
    /// The 2D gradients made so far (`gradient#<n>`, as the recorders number a case's): a
    /// sprite's canvas is described with the one it was filled with.
    pub gradients: u32,
    /// Objects marked live (`markLive`: their contents change after they're output): Group 3D
    /// holds one as it is rather than a copy.
    pub live: HashSet<u32>,
    /// `poseLayer.ts`'s records and each node's layer (Look At's).
    pub poses: pose::Poses,
    /// The live avatars (`avatars.ts`) and three's matrix cache they read.
    pub avatars: vrm::Avatars,
}

/// A Clip Player's mixer on its model (`ClipRig`).
#[derive(Debug, Clone)]
pub struct ClipRig {
    pub root: u32,
    pub mixer: animation::Mixer,
    pub action: Option<animation::ActionId>,
    pub clip: Option<u64>,
    pub playing: bool,
    pub done: bool,
    pub started: bool,
}

/// `gltfLoadState`'s token: the key being loaded, which load it is (a stale one's model is
/// disposed as it lands), and how it failed.
#[derive(Debug, Clone, PartialEq)]
pub struct ModelLoad {
    pub key: String,
    pub token: u64,
    pub error: Option<String>,
}

impl Three {
    /// A fresh three.js `kind`.
    ///
    /// # Panics
    /// On a kind `defaults.json` doesn't have.
    pub fn make(&mut self, kind: &str) -> u32 {
        let props = defaults().get(kind).unwrap_or_else(|| panic!("three: no defaults for {kind}")).clone();
        self.insert(Item { kind: kind.to_owned(), props, parent: None, children: Vec::new() })
    }

    /// What the modules keep rather than a node (the splat hooks' material): no node's Stop lets
    /// go of it.
    pub fn module_items(&self) -> Vec<u32> {
        self.splat_hook_material.into_iter().chain(self.particle_sprite).collect()
    }

    /// The last id given out: what's made from here on is numbered past it.
    pub fn last_id(&self) -> u32 {
        self.next
    }

    /// An item made elsewhere (a replay's, from a description).
    pub fn insert(&mut self, item: Item) -> u32 {
        self.next += 1;
        self.items.insert(self.next, item);
        self.next
    }

    /// A host's own object, by the number the host gave it ([`HOST_ITEMS`]).
    pub fn put(&mut self, id: u32, item: Item) {
        self.items.insert(id, item);
    }

    pub fn get(&self, id: u32) -> Option<&Item> {
        self.items.get(&id)
    }

    /// How far the store's changes are counted: what [`Three::changed_since`] takes next time.
    pub fn revision(&self) -> u64 {
        self.items.revision
    }

    /// The items written since the store was at `revision` (a write of what was there counts).
    pub fn changed_since(&self, revision: u64) -> impl Iterator<Item = (u32, &Item)> {
        self.items.map.iter().filter(move |(_, (_, at))| *at > revision).map(|(id, (item, _))| (*id, item))
    }

    pub fn get_mut(&mut self, id: u32) -> Option<&mut Item> {
        self.items.get_mut(&id)
    }

    /// `item` (a value on a wire), when it's one of these.
    pub fn item(&self, v: &Value) -> Option<(u32, &Item)> {
        let id = id_of(v)?;
        Some((id, self.items.get(&id)?))
    }

    /// `v instanceof THREE.Object3D`.
    pub fn object(&self, v: &Value) -> Option<u32> {
        self.item(v).filter(|(_, i)| i.is_object()).map(|(id, _)| id)
    }

    /// `v instanceof THREE.Material`.
    pub fn material(&self, v: &Value) -> Option<u32> {
        self.item(v).filter(|(_, i)| i.is_material()).map(|(id, _)| id)
    }

    /// Every item held, in order (what a test checks is gone after Stop).
    pub fn item_ids(&self) -> Vec<u32> {
        let mut ids: Vec<u32> = self.items.keys().copied().collect();
        ids.sort_unstable();
        ids
    }

    /// Item `id` let go of (three's `dispose()` frees its GPU side; nothing here reads it again).
    pub fn free(&mut self, id: u32) {
        self.live.remove(&id);
        if let Some(item) = self.items.remove(&id) {
            if let Some(p) = item.parent {
                self.remove(p, id);
            }
            for c in item.children {
                if let Some(c) = self.items.get_mut(&c) {
                    c.parent = None;
                }
            }
        }
    }

    /// `object.clone()`, three's `copy` with its children: what the description holds of it
    /// copied as it is (a mesh's geometry and material shared, a light's colour, target and shadow
    /// its own, as `Light.copy` and `LightShadow.copy` give every field written), its `userData`
    /// through `JSON.parse(JSON.stringify(…))`, each child cloned in turn and added. Not added
    /// anywhere itself.
    pub fn clone_object(&mut self, id: u32) -> Option<u32> {
        let item = self.items.get(&id)?;
        let mut props = item.props.clone();
        let children = item.children.clone();
        let kind = item.kind.clone();
        if let Some(u) = props.get("userData") {
            let copied = json::stringify(u).and_then(|s| json::parse(&s).ok()).unwrap_or(Value::Undefined);
            props.insert("userData".into(), copied);
        }
        if props.contains_key(AIM) {
            props.insert(AIM.into(), Value::Null);
        }
        let mut made = Item { kind, props, parent: None, children: Vec::new() };
        // `this.quaternion.copy(source.quaternion)`, whose `onChange` sets the Euler from it.
        if made.is_object() && made.props.contains_key("quaternion") {
            made.rotation_from_quaternion();
        }
        let copy = self.insert(made);
        for c in children {
            if let Some(c) = self.clone_object(c) {
                self.add(copy, c);
            }
        }
        Some(copy)
    }

    /// `texture.clone()`: a copy flagged for upload once (`version` 1), its picture shared.
    pub fn clone_texture(&mut self, id: u32) -> Option<u32> {
        let mut item = self.items.get(&id)?.clone();
        item.parent = None;
        item.children = Vec::new();
        item.set("version", Value::Num(1.0));
        Some(self.insert(item))
    }

    /// `clone()` called by `node`'s script, which owns the copy.
    pub fn clone_for_script(&mut self, node: &str, id: u32) -> Option<u32> {
        let copy = self.clone_object(id)?;
        let mut tree = vec![copy];
        let mut at = 0;
        while let Some(i) = tree.get(at) {
            tree.extend(self.items.get(i).map(|i| i.children.clone()).unwrap_or_default());
            at += 1;
        }
        self.script_clones.entry(node.to_owned()).or_default().extend(tree);
        Some(copy)
    }

    /// An object and everything under it let go of; their geometries and materials stay (a
    /// clone shares its source's).
    pub fn free_tree(&mut self, id: u32) {
        let children = self.items.get(&id).map(|i| i.children.clone()).unwrap_or_default();
        for c in children {
            self.free_tree(c);
        }
        self.free(id);
    }

    /// `parent.add(child)`: taken from where it was first. Adding an object to itself does nothing.
    pub fn add(&mut self, parent: u32, child: u32) {
        if parent == child || !self.items.contains_key(&parent) {
            return;
        }
        let Some(old) = self.items.get(&child).map(|c| c.parent) else { return };
        if let Some(old) = old {
            self.remove(old, child);
        }
        if let Some(c) = self.items.get_mut(&child) {
            c.parent = Some(parent);
        }
        if let Some(p) = self.items.get_mut(&parent) {
            p.children.push(child);
        }
    }

    /// `parent.remove(child)`, if it's there.
    pub fn remove(&mut self, parent: u32, child: u32) {
        let Some(p) = self.items.get_mut(&parent) else { return };
        if let Some(i) = p.children.iter().position(|c| *c == child) {
            p.children.remove(i);
            if let Some(c) = self.items.get_mut(&child) {
                c.parent = None;
            }
        }
    }

    pub fn parent(&self, id: u32) -> Option<u32> {
        self.items.get(&id)?.parent
    }

    /// `updateWorldMatrix(true, false)`, then `matrixWorld`: the object's matrix (position,
    /// quaternion and scale composed) under its parents'.
    pub fn world_matrix(&self, id: u32) -> M4 {
        let Some(item) = self.items.get(&id) else { return math::IDENTITY };
        let local = math::compose(item.vec_num("position"), item.quat(), item.vec_num("scale"));
        match item.parent {
            Some(p) => math::multiply(&self.world_matrix(p), &local),
            None => local,
        }
    }

    /// `object.lookAt(x, y, z)`: turned to face the point (a camera or a light looks down its -Z,
    /// anything else its +Z), under its parent's rotation.
    pub fn look_at(&mut self, id: u32, target: V3) {
        let world = self.world_matrix(id);
        let position = [world[12], world[13], world[14]];
        let Some(item) = self.items.get(&id) else { return };
        let m = if item.is_camera() || item.is_light() {
            math::look_at(position, target, math::UP)
        } else {
            math::look_at(target, position, math::UP)
        };
        let mut q = math::quat_from_rotation(&m);
        if let Some(p) = item.parent {
            let r = math::extract_rotation(&self.world_matrix(p));
            q = math::quat_multiply(math::quat_invert(math::quat_from_rotation(&r)), q);
        }
        if let Some(item) = self.items.get_mut(&id) {
            item.set_nums("quaternion", &q);
        }
    }

    /// `getWorldPosition` and `getWorldQuaternion`.
    pub fn world_pose(&self, id: u32) -> (V3, math::Quat) {
        let (p, q, _) = math::decompose(&self.world_matrix(id));
        (p, q)
    }

    /// `getOrCreateRenderTarget(nodeId, w, h, depth)`'s target for `key`: its name, `rt-<n>`
    /// numbered as made. A node's new key frees its old target.
    pub fn render_target(&mut self, node: &str, key: &str) -> String {
        if let Some(name) = self.targets.get(key) {
            return name.clone();
        }
        if let Some(prev) = self.target_keys.get(node)
            && prev != key
        {
            self.targets.remove(prev);
        }
        self.n_targets += 1;
        let name = format!("rt-{}", self.n_targets);
        self.targets.insert(key.to_owned(), name.clone());
        self.target_keys.insert(node.to_owned(), key.to_owned());
        name
    }

    /// A new load's token (`{ url: key, error: null }`).
    pub fn begin_load(&mut self, node: &str, key: &str) -> u64 {
        self.next_load += 1;
        let load = ModelLoad { key: key.to_owned(), token: self.next_load, error: None };
        self.model_loads.insert(node.to_owned(), load);
        self.next_load
    }

    /// `disposeGLTFGroup(group)` and the JavaScript that lets go of the objects: a loaded model,
    /// taken out of what holds it, everything in it freed (each object, geometry and material
    /// once) and its clips.
    pub fn free_model(&mut self, root: u32) {
        if let Some(p) = self.parent(root) {
            self.remove(p, root);
        }
        let mut objects = Vec::new();
        let mut parts = Vec::new();
        let mut clips = Vec::new();
        let mut stack = vec![root];
        while let Some(id) = stack.pop() {
            let Some(item) = self.items.get(&id) else { continue };
            objects.push(id);
            for k in ["geometry", "material"] {
                match item.get(k) {
                    Value::Array(ms) => parts.extend(ms.iter().filter_map(id_of)),
                    v => parts.extend(id_of(v)),
                }
            }
            if let Value::Array(hs) = item.get("animations") {
                clips.extend(hs.iter().cloned());
            }
            stack.extend(item.children.iter().copied());
        }
        // The materials' textures (a glTF's maps).
        let maps: Vec<u32> =
            parts.iter().filter_map(|m| self.items.get(m)).flat_map(|m| m.maps().map(|(_, t)| t)).collect();
        for id in objects.into_iter().chain(parts).chain(maps) {
            self.free(id);
        }
        self.free_clips(&clips);
    }

    /// `release(rig)` (registry/3d/clip-player): the mixer stopped and its root uncached, which
    /// puts what it animated back as it was.
    pub fn release_rig(&mut self, mut rig: ClipRig) {
        rig.mixer.stop_all_action(self);
        rig.mixer.uncache_root(self);
    }

    /// `dispose3DNode(nodeId)`: what the node made, let go of; what it was given stays its
    /// maker's.
    pub fn dispose_node(&mut self, node: &str) {
        // Clip Player's rig (`clipRigs`' dispose).
        if let Some(rig) = self.clip_rigs.remove(node) {
            self.release_rig(rig);
        }
        // 3D Model's: its load forgotten (a model landing later is disposed), its model freed.
        self.model_loads.remove(node);
        if let Some((root, _)) = self.models.remove(node) {
            if self.node_objects.get(node) == Some(&root) {
                self.node_objects.remove(node);
            }
            self.free_model(root);
        }
        if let Some(rig) = self.particles.remove(node) {
            self.free_particle_rig(rig);
        }
        if let Some(rig) = self.points.remove(node) {
            self.free_points_rig(rig);
        }
        if let Some(st) = self.splats.remove(node) {
            self.free_splat_node(st);
        }
        if let Some(rig) = self.depth_meshes.remove(node) {
            self.free_depth_mesh_rig(rig);
        }
        // Alive's (`release`), before the avatar it adds to may go.
        if self.avatars.releases.contains_key(node) {
            self.release_adder(node);
        }
        // Avatar's (`release`): unregistered, then its model freed.
        if let Some(root) = self.avatars.by_node.remove(node) {
            self.release_avatar(root);
        }
        if let Some(obj) = self.node_objects.remove(node) {
            // The mesh's geometry is the node's; a wired material isn't.
            let geometry = self.items.get(&obj).and_then(|o| id_of(o.get("geometry")));
            self.free(obj);
            if let Some(g) = geometry {
                self.free(g);
            }
        }
        if let Some(m) = self.primitive_materials.remove(node) {
            self.free(m);
        }
        self.geo_keys.remove(node);
        // A group's copies: JavaScript lets go of them with the group (a light's shadow map is
        // disposed first, which frees nothing here).
        if let Some(g) = self.groups.remove(node) {
            for c in g.clones {
                // A live object is the object itself, not a copy: its node owns it.
                if self.live.contains(&c) {
                    if let Some(p) = self.parent(c) {
                        self.remove(p, c);
                    }
                } else {
                    self.free_tree(c);
                }
            }
        }
        if let Some(st) = self.scene_nodes.remove(node) {
            for obj in st.current {
                if let Some(p) = self.parent(obj) {
                    self.remove(p, obj);
                }
            }
            for helper in st.grid.into_iter().chain([st.ambient, st.directional]) {
                let parts: Vec<u32> = self
                    .get(helper)
                    .map(|h| [h.get("geometry"), h.get("material")].into_iter().filter_map(id_of).collect())
                    .unwrap_or_default();
                self.free(helper);
                for p in parts {
                    self.free(p);
                }
            }
        }
        // `ThreeRenderer.disposeNode`: a scene's children are detached, not disposed.
        if let Some(scene) = self.scenes.remove(node) {
            let children = self.items.get(&scene).map(|s| s.children.clone()).unwrap_or_default();
            for c in children {
                self.remove(scene, c);
            }
            self.free(scene);
        }
        if let Some((camera, _)) = self.cameras.remove(node) {
            self.free(camera);
        }
        if let Some(key) = self.target_keys.remove(node) {
            self.targets.remove(&key);
        }
        let materials = self.node_materials.remove(node).map(|(m, _)| m);
        for m in materials.into_iter().chain(self.retired_materials.remove(node).unwrap_or_default()) {
            self.free(m);
        }
        for (_, t) in self.node_textures.remove(node).unwrap_or_default() {
            self.free(t);
        }
        for i in self.script_clones.remove(node).unwrap_or_default() {
            self.free(i);
        }
    }

    /// The nodes that own anything here.
    fn owners(&self) -> Vec<String> {
        let mut ids: Vec<String> = self
            .node_objects
            .keys()
            .chain(self.primitive_materials.keys())
            .chain(self.scene_nodes.keys())
            .chain(self.groups.keys())
            .chain(self.scenes.keys())
            .chain(self.cameras.keys())
            .chain(self.target_keys.keys())
            .chain(self.node_materials.keys())
            .chain(self.retired_materials.keys())
            .chain(self.node_textures.keys())
            .chain(self.script_clones.keys())
            .chain(self.clip_rigs.keys())
            .chain(self.model_loads.keys())
            .chain(self.models.keys())
            .chain(self.particles.keys())
            .chain(self.points.keys())
            .chain(self.splats.keys())
            .chain(self.depth_meshes.keys())
            .chain(self.avatars.by_node.keys())
            .chain(self.avatars.releases.keys())
            .cloned()
            .collect();
        ids.sort();
        ids.dedup();
        ids
    }
}

impl Three {
    fn quat_of(items: &Items, id: u32) -> math::Quat {
        items.get(&id).map_or([f64::NAN; 4], Item::quat)
    }

    /// `PoseLayer.begin(bones)` for `node`'s layer.
    pub fn pose_begin(&mut self, node: &str, bones: &[u32]) {
        let Three { poses, items, .. } = self;
        let mut set = Vec::new();
        poses.begin(node, bones, |b| Three::quat_of(items, b), |b, q| set.push((b, q)));
        for (b, q) in set {
            if let Some(i) = items.get_mut(&b) {
                i.set_nums("quaternion", &q);
            }
        }
    }

    /// `PoseLayer.end(bones)`.
    pub fn pose_end(&mut self, bones: &[u32]) {
        let Three { poses, items, .. } = self;
        let mut set = Vec::new();
        poses.end(bones, |b| Three::quat_of(items, b), |b, q| set.push((b, q)));
        for (b, q) in set {
            if let Some(i) = items.get_mut(&b) {
                i.set_nums("quaternion", &q);
            }
        }
    }

    /// `PoseLayer.release()` of `node`'s layer.
    pub fn pose_release(&mut self, node: &str) {
        let Three { poses, items, .. } = self;
        let mut set = Vec::new();
        poses.release(node, |b| Three::quat_of(items, b), |b, q| set.push((b, q)));
        for (b, q) in set {
            if let Some(i) = items.get_mut(&b) {
                i.set_nums("quaternion", &q);
            }
        }
    }
}

impl Shared for Three {
    fn begin_frame(&mut self) {
        self.poses.begin_frame();
        self.avatars.begin_frame();
    }

    /// The avatar node's `endFrame`: each avatar's update, unless a render ran it.
    fn end_frame(&mut self) {
        self.update_avatars();
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        for node in self.poses.nodes() {
            if !valid(&node) {
                self.pose_release(&node);
            }
        }
        for node in self.environment_nodes() {
            if !valid(&node) {
                self.environment_dispose(&node, net.gfx());
            }
        }
        for node in self.owners() {
            if !valid(&node) {
                self.dispose_node(&node);
            }
        }
    }

    fn dispose_all(&mut self, net: &mut dyn Net) {
        for node in self.poses.nodes() {
            self.pose_release(&node);
        }
        for node in self.environment_nodes() {
            self.environment_dispose(&node, net.gfx());
        }
        for node in self.owners() {
            self.dispose_node(&node);
        }
    }
}

/// `numbers(a)` of threeDescribe.ts for a `Float32Array`: written out up to 48, else its length
/// and an FNV-1a hash of its values on a grid of 2^-20 (`gridded`: V8's sine and cosine aren't
/// libm's, and a matrix element cancelling to ~1e-17 would differ in its bytes).
pub fn f32_numbers(a: &[f32]) -> Value {
    if a.len() <= 48 {
        return Value::array(a.iter().map(|x| Value::Num(f64::from(*x))).collect());
    }
    let gridded = |x: &f32| {
        // `Math.round(x * 1048576) + 0`: -0 as 0, and NaN as V8's one NaN.
        let g = latch_value::number::js_round(f64::from(*x) * 1_048_576.0) + 0.0;
        if g.is_nan() { f64::NAN } else { g }
    };
    let mut h: u32 = 0x811c_9dc5;
    for b in a.iter().map(gridded).flat_map(f64::to_le_bytes) {
        h ^= u32::from(b);
        h = h.wrapping_mul(0x0100_0193);
    }
    let mut m = Map::new();
    m.insert("length".into(), Value::Num(a.len() as f64));
    m.insert("hash".into(), Value::Str(format!("{h:08x}")));
    Value::object(m)
}

/// `numbers(a)` for a `Uint32Array` (a geometry's index): written out up to 48, else its length
/// and an FNV-1a hash of its bytes.
pub fn u32_numbers(a: &[u32]) -> Value {
    if a.len() <= 48 {
        return Value::array(a.iter().map(|x| Value::Num(f64::from(*x))).collect());
    }
    let mut h: u32 = 0x811c_9dc5;
    for b in a.iter().flat_map(|x| x.to_le_bytes()) {
        h ^= u32::from(b);
        h = h.wrapping_mul(0x0100_0193);
    }
    let mut m = Map::new();
    m.insert("length".into(), Value::Num(a.len() as f64));
    m.insert("hash".into(), Value::Str(format!("{h:08x}")));
    Value::object(m)
}

/// A `BufferAttribute` as described: `{ itemSize, count, normalized, array }`.
fn attribute(item_size: usize, a: &[f32]) -> Value {
    let mut m = Map::new();
    m.insert("itemSize".into(), Value::Num(item_size as f64));
    m.insert("count".into(), Value::Num((a.len() / item_size) as f64));
    m.insert("normalized".into(), Value::Bool(false));
    m.insert("array".into(), f32_numbers(a));
    Value::object(m)
}

impl Three {
    /// `new THREE.BufferGeometry().setFromPoints(points)`: their positions, three to a point, its
    /// one attribute (kept as `buffers` for the renderer too).
    pub fn buffer_geometry(&mut self, position: Vec<f32>) -> u32 {
        let geometry =
            self.insert(Item { kind: "BufferGeometry".into(), props: Map::new(), parent: None, children: Vec::new() });
        let mut attrs = Map::new();
        attrs.insert("position".into(), attribute(3, &position));
        let mut buffers = Map::new();
        buffers.insert("position".into(), Value::f32s(position));
        if let Some(g) = self.get_mut(geometry) {
            g.set("attributes", Value::object(attrs));
            g.set("drawRange", Value::array(vec![Value::Num(0.0), Value::Num(f64::INFINITY)]));
            g.set("buffers", Value::object(buffers));
        }
        geometry
    }

    /// A geometry of `kind` made from its vertices (`TextGeometry`'s, or an empty
    /// `new THREE.BufferGeometry()`): its attributes in the order given (name, item size, values),
    /// its draw range all of it, its groups (start, count, material index); the arrays kept as
    /// `buffers` for the renderer and Pick.
    pub fn attribute_geometry(
        &mut self,
        kind: &str,
        attributes: Vec<(&str, usize, Vec<f32>)>,
        groups: &[[f64; 3]],
    ) -> u32 {
        let geometry = self.insert(Item { kind: kind.into(), props: Map::new(), parent: None, children: Vec::new() });
        let (mut attrs, mut buffers) = (Map::new(), Map::new());
        for (name, item_size, values) in attributes {
            attrs.insert(name.into(), attribute(item_size, &values));
            buffers.insert(name.into(), Value::f32s(values));
        }
        if let Some(g) = self.get_mut(geometry) {
            g.set("attributes", Value::object(attrs));
            g.set("drawRange", Value::array(vec![Value::Num(0.0), Value::Num(f64::INFINITY)]));
            if !groups.is_empty() {
                let gs = groups.iter().map(|g| Value::array(g.iter().map(|x| Value::Num(*x)).collect())).collect();
                g.set("groups", Value::array(gs));
            }
            g.set("buffers", Value::object(buffers));
        }
        geometry
    }

    /// `new THREE.GridHelper(size, divisions, color1, color2)`: lines in the XZ plane, the middle
    /// ones in `color1`; its geometry's arrays are kept (`buffers`) for the renderer.
    pub fn grid_helper(&mut self, size: f64, divisions: f64, color1: f64, color2: f64) -> u32 {
        let (c1, c2) = (color::from_hex(color1), color::from_hex(color2));
        let center = divisions / 2.0;
        let step = size / divisions;
        let half = size / 2.0;
        let (mut vertices, mut colors) = (Vec::new(), Vec::new());
        let mut i = 0.0;
        let mut k = -half;
        while i <= divisions {
            for v in [-half, 0.0, k, half, 0.0, k, k, 0.0, -half, k, 0.0, half] {
                vertices.push(v as f32);
            }
            let c = if i == center { c1 } else { c2 };
            for _ in 0..4 {
                colors.extend(c.map(|x| x as f32));
            }
            i += 1.0;
            k += step;
        }
        let geometry =
            self.insert(Item { kind: "BufferGeometry".into(), props: Map::new(), parent: None, children: Vec::new() });
        let mut attrs = Map::new();
        attrs.insert("position".into(), attribute(3, &vertices));
        attrs.insert("color".into(), attribute(3, &colors));
        let mut buffers = Map::new();
        buffers.insert("position".into(), Value::f32s(vertices));
        buffers.insert("color".into(), Value::f32s(colors));
        if let Some(g) = self.get_mut(geometry) {
            g.set("attributes", Value::object(attrs));
            g.set("drawRange", Value::array(vec![Value::Num(0.0), Value::Num(f64::INFINITY)]));
            g.set("buffers", Value::object(buffers));
        }
        let material = self.make("LineBasicMaterial");
        if let Some(m) = self.get_mut(material) {
            m.set("vertexColors", Value::Bool(true));
            m.set("toneMapped", Value::Bool(false));
        }
        let grid = self.make("LineSegments");
        if let Some(g) = self.get_mut(grid) {
            g.kind = "GridHelper".into();
            g.set("geometry", handle(geometry));
            g.set("material", handle(material));
        }
        grid
    }
}
