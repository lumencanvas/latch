//! A loaded VRM 1.0 as three-vrm 3.6.1 runs it (`@pixiv/three-vrm`, which `@hackbuild/avatar`'s
//! `vrmHook` registers): the normalized humanoid rig that drives the model's bones, the expression
//! manager over morph target binds, and the spring bones. The loader (latch-net's avatar module)
//! builds one from the file; [`Avatars`] runs each live one at the end of the frame
//! (`updateAvatars`, services/visual/avatars.ts).
//!
//! three-vrm reads `matrixWorld`, three's cached world matrix, where it is (a spring bone's
//! parent's, a joint's child's) rather than recomputing it, and recomputes only what three's
//! `updateWorldMatrix` would (an object whose matrix changed, or under one that did). So the cache
//! is kept here as three keeps it ([`Matrices`]): a native object's world matrix is otherwise
//! computed fresh from its parents ([`Three::world_matrix`]), which is what the cache holds only
//! once something has updated it.
//!
//! Natively only what a VRM 1.0 file with morph target expressions and plain spring bones needs:
//! a file with look-at, colliders, joint limits, a spring centre, node constraints, MToon
//! materials or material and texture expressions fails to load as not native yet (the loader
//! checks).

use super::math::{self, M4, Quat, V3};
use super::pick::{apply_m4, invert, transform_direction};
use super::{Three, id_of};
use latch_value::Value;
use latch_value::number::{js_max, js_min};
use std::collections::{HashMap, HashSet};

/// `VRMHumanBoneList`: every humanoid bone, in three-vrm's order.
pub const HUMAN_BONES: [&str; 55] = [
    "hips",
    "spine",
    "chest",
    "upperChest",
    "neck",
    "head",
    "leftEye",
    "rightEye",
    "jaw",
    "leftUpperLeg",
    "leftLowerLeg",
    "leftFoot",
    "leftToes",
    "rightUpperLeg",
    "rightLowerLeg",
    "rightFoot",
    "rightToes",
    "leftShoulder",
    "leftUpperArm",
    "leftLowerArm",
    "leftHand",
    "rightShoulder",
    "rightUpperArm",
    "rightLowerArm",
    "rightHand",
    "leftThumbMetacarpal",
    "leftThumbProximal",
    "leftThumbDistal",
    "leftIndexProximal",
    "leftIndexIntermediate",
    "leftIndexDistal",
    "leftMiddleProximal",
    "leftMiddleIntermediate",
    "leftMiddleDistal",
    "leftRingProximal",
    "leftRingIntermediate",
    "leftRingDistal",
    "leftLittleProximal",
    "leftLittleIntermediate",
    "leftLittleDistal",
    "rightThumbMetacarpal",
    "rightThumbProximal",
    "rightThumbDistal",
    "rightIndexProximal",
    "rightIndexIntermediate",
    "rightIndexDistal",
    "rightMiddleProximal",
    "rightMiddleIntermediate",
    "rightMiddleDistal",
    "rightRingProximal",
    "rightRingIntermediate",
    "rightRingDistal",
    "rightLittleProximal",
    "rightLittleIntermediate",
    "rightLittleDistal",
];

/// `VRMHumanBoneParentMap`: each bone's parent bone (`None` for the hips).
pub fn bone_parent(bone: &str) -> Option<&'static str> {
    Some(match bone {
        "spine" | "leftUpperLeg" | "rightUpperLeg" => "hips",
        "chest" => "spine",
        "upperChest" => "chest",
        "neck" | "leftShoulder" | "rightShoulder" => "upperChest",
        "head" => "neck",
        "leftEye" | "rightEye" | "jaw" => "head",
        "leftLowerLeg" => "leftUpperLeg",
        "leftFoot" => "leftLowerLeg",
        "leftToes" => "leftFoot",
        "rightLowerLeg" => "rightUpperLeg",
        "rightFoot" => "rightLowerLeg",
        "rightToes" => "rightFoot",
        "leftUpperArm" => "leftShoulder",
        "leftLowerArm" => "leftUpperArm",
        "leftHand" => "leftLowerArm",
        "rightUpperArm" => "rightShoulder",
        "rightLowerArm" => "rightUpperArm",
        "rightHand" => "rightLowerArm",
        "leftThumbMetacarpal"
        | "leftIndexProximal"
        | "leftMiddleProximal"
        | "leftRingProximal"
        | "leftLittleProximal" => "leftHand",
        "rightThumbMetacarpal"
        | "rightIndexProximal"
        | "rightMiddleProximal"
        | "rightRingProximal"
        | "rightLittleProximal" => "rightHand",
        "leftThumbProximal" => "leftThumbMetacarpal",
        "leftThumbDistal" => "leftThumbProximal",
        "leftIndexIntermediate" => "leftIndexProximal",
        "leftIndexDistal" => "leftIndexIntermediate",
        "leftMiddleIntermediate" => "leftMiddleProximal",
        "leftMiddleDistal" => "leftMiddleIntermediate",
        "leftRingIntermediate" => "leftRingProximal",
        "leftRingDistal" => "leftRingIntermediate",
        "leftLittleIntermediate" => "leftLittleProximal",
        "leftLittleDistal" => "leftLittleIntermediate",
        "rightThumbProximal" => "rightThumbMetacarpal",
        "rightThumbDistal" => "rightThumbProximal",
        "rightIndexIntermediate" => "rightIndexProximal",
        "rightIndexDistal" => "rightIndexIntermediate",
        "rightMiddleIntermediate" => "rightMiddleProximal",
        "rightMiddleDistal" => "rightMiddleIntermediate",
        "rightRingIntermediate" => "rightRingProximal",
        "rightRingDistal" => "rightRingIntermediate",
        "rightLittleIntermediate" => "rightLittleProximal",
        "rightLittleDistal" => "rightLittleIntermediate",
        _ => return None,
    })
}

// ── three's matrix cache ────────────────────────────────────────────────────────────────────────

/// Each object's `matrix` and `matrixWorld` as three caches them, with `matrixWorldNeedsUpdate`
/// and `matrixAutoUpdate` (off for a spring bone's joint). An object not here has three's
/// defaults: identity matrices, no update pending, its matrix kept up to date.
#[derive(Debug, Default)]
pub struct Matrices {
    world: HashMap<u32, M4>,
    local: HashMap<u32, M4>,
    needs: HashSet<u32>,
    manual: HashSet<u32>,
}

impl Matrices {
    pub fn world(&self, id: u32) -> M4 {
        self.world.get(&id).copied().unwrap_or(math::IDENTITY)
    }

    fn local(&self, id: u32) -> M4 {
        self.local.get(&id).copied().unwrap_or(math::IDENTITY)
    }

    /// `object.updateMatrix()`.
    pub fn update_matrix(&mut self, three: &Three, id: u32) {
        let Some(item) = three.get(id) else { return };
        self.local.insert(id, math::compose(item.vec_num("position"), item.quat(), item.vec_num("scale")));
        self.needs.insert(id);
    }

    /// `matrixAutoUpdate = false`.
    pub fn set_manual(&mut self, id: u32) {
        self.manual.insert(id);
    }

    /// `matrixWorld.multiplyMatrices(parent.matrixWorld, matrix)`, or the matrix at the top.
    fn recompute(&mut self, three: &Three, id: u32) {
        let local = self.local(id);
        let world = match three.parent(id) {
            Some(p) => math::multiply(&self.world(p), &local),
            None => local,
        };
        self.world.insert(id, world);
    }

    /// `object.updateWorldMatrix(updateParents, updateChildren)`.
    pub fn update_world_matrix(&mut self, three: &Three, id: u32, parents: bool, children: bool) {
        self.update_world_matrix_forced(three, id, parents, children, false);
    }

    fn update_world_matrix_forced(&mut self, three: &Three, id: u32, parents: bool, children: bool, force: bool) {
        if parents && let Some(p) = three.parent(id) {
            self.update_world_matrix_forced(three, p, true, false, false);
        }
        if !self.manual.contains(&id) {
            self.update_matrix(three, id);
        }
        let mut force = force;
        if self.needs.contains(&id) || force {
            self.recompute(three, id);
            self.needs.remove(&id);
            force = true;
        }
        if children {
            let kids = three.get(id).map(|i| i.children.clone()).unwrap_or_default();
            for c in kids {
                self.update_world_matrix_forced(three, c, false, true, force);
            }
        }
    }

    /// `object.updateMatrixWorld(force)`.
    pub fn update_matrix_world(&mut self, three: &Three, id: u32, force: bool) {
        if !self.manual.contains(&id) {
            self.update_matrix(three, id);
        }
        let mut force = force;
        if self.needs.contains(&id) || force {
            self.recompute(three, id);
            self.needs.remove(&id);
            force = true;
        }
        let kids = three.get(id).map(|i| i.children.clone()).unwrap_or_default();
        for c in kids {
            self.update_matrix_world(three, c, force);
        }
    }

    /// `object.getWorldPosition(v)`.
    pub fn world_position(&mut self, three: &Three, id: u32) -> V3 {
        self.update_world_matrix(three, id, true, false);
        let m = self.world(id);
        [m[12], m[13], m[14]]
    }

    /// What an object let go of keeps nothing here.
    pub fn forget(&mut self, ids: &[u32]) {
        for id in ids {
            self.world.remove(id);
            self.local.remove(id);
            self.needs.remove(id);
            self.manual.remove(id);
        }
    }
}

/// `matrixWorld.decompose`'s rotation.
fn world_rotation(m: &M4) -> Quat {
    math::decompose(m).1
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn scale(a: V3, s: f64) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}

/// `addScaledVector(v, s)`.
fn add_scaled(a: V3, v: V3, s: f64) -> V3 {
    [a[0] + v[0] * s, a[1] + v[1] * s, a[2] + v[2] * s]
}

/// `Quaternion.normalize()`.
fn quat_normalize(q: Quat) -> Quat {
    let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if l == 0.0 {
        return [0.0, 0.0, 0.0, 1.0];
    }
    let l = 1.0 / l;
    [q[0] * l, q[1] * l, q[2] * l, q[3] * l]
}

/// `Quaternion.setFromUnitVectors(from, to)`.
pub fn from_unit_vectors(from: V3, to: V3) -> Quat {
    let r = from[0] * to[0] + from[1] * to[1] + from[2] * to[2] + 1.0;
    let q = if r < 1e-8 {
        if from[0].abs() > from[2].abs() { [-from[1], from[0], 0.0, 0.0] } else { [0.0, -from[2], from[1], 0.0] }
    } else {
        [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0], r]
    };
    quat_normalize(q)
}

fn set_quat(three: &mut Three, id: u32, q: Quat) {
    if let Some(item) = three.get_mut(id) {
        item.set_nums("quaternion", &q);
    }
}

// ── the humanoid ────────────────────────────────────────────────────────────────────────────────

/// `VRMHumanoid`: the model's own bones (`rawHumanBones`) and the normalized rig over them
/// (`VRMHumanoidRig`), whose bones face the body's frame at rest: each frame copies their
/// rotations onto the model's, and the hips' position too.
#[derive(Debug)]
pub struct Humanoid {
    /// The model's bone for each humanoid bone it has, by name.
    pub raw: HashMap<&'static str, u32>,
    /// The normalized rig's bone for each.
    pub normalized: HashMap<&'static str, u32>,
    /// The rig's root (`VRMHumanoidRig`), in the scene beside the model.
    pub root: u32,
    /// The normalized bones' rest positions (`normalizedRestPose`; their rotations are identity).
    pub rest: HashMap<&'static str, V3>,
    parent_world_rotations: HashMap<&'static str, Quat>,
    bone_rotations: HashMap<&'static str, Quat>,
    /// `autoUpdateHumanBones`.
    pub auto_update: bool,
}

impl Humanoid {
    /// `new VRMHumanoid(humanBones)`: the normalized rig built over the model's bones as they
    /// stand (`VRMHumanoidRig._setupTransforms`); its root is made here and added by the caller.
    pub fn new(three: &mut Three, mw: &mut Matrices, raw: HashMap<&'static str, u32>) -> Humanoid {
        let mut world_positions: HashMap<&'static str, V3> = HashMap::new();
        let mut parent_world_rotations = HashMap::new();
        let mut bone_rotations = HashMap::new();
        for name in HUMAN_BONES {
            let Some(&bone) = raw.get(name) else { continue };
            mw.update_world_matrix(three, bone, true, false);
            let (p, _, _) = math::decompose(&mw.world(bone));
            world_positions.insert(name, p);
            bone_rotations.insert(name, three.get(bone).map_or([0.0, 0.0, 0.0, 1.0], super::Item::quat));
            // `boneNode.parent?.matrixWorld.decompose(…)`: identity without a parent.
            let parent = three.parent(bone).map_or([0.0, 0.0, 0.0, 1.0], |p| world_rotation(&mw.world(p)));
            parent_world_rotations.insert(name, parent);
        }
        let root = three.make("Object3D");
        if let Some(item) = three.get_mut(root) {
            item.set("name", Value::Str("VRMHumanoidRig".into()));
        }
        let mut normalized: HashMap<&'static str, u32> = HashMap::new();
        let mut rest = HashMap::new();
        for name in HUMAN_BONES {
            let Some(&bone) = raw.get(name) else { continue };
            let position = world_positions[name];
            let mut current = Some(name);
            let mut parent_position = None;
            while parent_position.is_none() {
                current = current.and_then(bone_parent);
                let Some(c) = current else { break };
                parent_position = world_positions.get(c).copied();
            }
            let node = three.make("Object3D");
            let bone_name =
                three.get(bone).map(|i| latch_value::number::to_js_string(i.get("name"))).unwrap_or_default();
            let parent_node = match current {
                Some(c) => normalized.get(c).copied().unwrap_or(root),
                None => root,
            };
            three.add(parent_node, node);
            let local = match parent_position {
                Some(pp) => sub(position, pp),
                None => position,
            };
            if let Some(item) = three.get_mut(node) {
                item.set("name", Value::Str(format!("Normalized_{bone_name}")));
                item.set_nums("position", &local);
            }
            normalized.insert(name, node);
            rest.insert(name, local);
        }
        Humanoid { raw, normalized, root, rest, parent_world_rotations, bone_rotations, auto_update: true }
    }

    /// `VRMHumanoid.update()`: the normalized bones' rotations onto the model's (in the model's
    /// own frame), and the hips' world position onto the model's hips.
    pub fn update(&self, three: &mut Three, mw: &mut Matrices) {
        if !self.auto_update {
            return;
        }
        for name in HUMAN_BONES {
            let Some(&bone) = self.raw.get(name) else { continue };
            let Some(&rig) = self.normalized.get(name) else { continue };
            let parent_world = self.parent_world_rotations[name];
            let inv = math::quat_invert(parent_world);
            let rig_q = three.get(rig).map_or([0.0, 0.0, 0.0, 1.0], super::Item::quat);
            let q = math::quat_multiply(rig_q, parent_world);
            let q = math::quat_multiply(inv, q);
            let q = math::quat_multiply(q, self.bone_rotations[name]);
            set_quat(three, bone, q);
            if name == "hips" {
                let world_position = mw.world_position(three, rig);
                let Some(parent) = three.parent(bone) else { continue };
                mw.update_world_matrix(three, parent, true, false);
                // `parentWorldMatrix.invert()` turns the parent's cached matrix itself.
                let inverse = invert(&mw.world(parent));
                mw.world.insert(parent, inverse);
                let local = apply_m4(world_position, &inverse);
                if let Some(item) = three.get_mut(bone) {
                    item.set_nums("position", &local);
                }
            }
        }
    }
}

// ── expressions ─────────────────────────────────────────────────────────────────────────────────

/// `overrideBlink` / `overrideLookAt` / `overrideMouth`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Override {
    None,
    Block,
    Blend,
}

impl Override {
    /// The schema's value: anything but `block` or `blend` overrides nothing.
    pub fn of(v: &Value) -> Override {
        match v {
            Value::Str(s) if s == "block" => Override::Block,
            Value::Str(s) if s == "blend" => Override::Blend,
            _ => Override::None,
        }
    }
}

/// `VRMExpressionMorphTargetBind`: a morph target of some meshes moved by an expression.
#[derive(Debug)]
pub struct MorphBind {
    pub primitives: Vec<u32>,
    pub index: f64,
    pub weight: f64,
}

impl MorphBind {
    /// The influence slot `index` names, if the mesh has it (`morphTargetInfluences[index] != null`).
    fn slot(&self, three: &Three, mesh: u32) -> Option<usize> {
        let i = self.index;
        if !(i >= 0.0 && i.fract() == 0.0) {
            return None;
        }
        let n = match three.get(mesh)?.get("morphTargetInfluences") {
            Value::Array(xs) => xs.len(),
            _ => return None,
        };
        let i = i as usize;
        (i < n && !three.get(mesh)?.vec("morphTargetInfluences")[i].is_nullish()).then_some(i)
    }

    fn influence(three: &Three, mesh: u32, i: usize) -> f64 {
        three.get(mesh).map_or(0.0, |m| latch_value::number::to_number(&m.vec("morphTargetInfluences")[i]))
    }

    fn set_influence(three: &mut Three, mesh: u32, i: usize, v: f64) {
        if let Some(item) = three.get_mut(mesh) {
            let mut xs = item.vec("morphTargetInfluences");
            xs[i] = Value::Num(v);
            item.set("morphTargetInfluences", Value::array(xs));
        }
    }

    fn apply(&self, three: &mut Three, weight: f64) {
        for &mesh in &self.primitives {
            if let Some(i) = self.slot(three, mesh) {
                let v = Self::influence(three, mesh, i) + self.weight * weight;
                Self::set_influence(three, mesh, i, v);
            }
        }
    }

    fn clear(&self, three: &mut Three) {
        for &mesh in &self.primitives {
            if let Some(i) = self.slot(three, mesh) {
                Self::set_influence(three, mesh, i, 0.0);
            }
        }
    }
}

/// `VRMExpression`: a face (or a mouth shape, a blink) at a weight.
#[derive(Debug)]
pub struct Expression {
    pub name: String,
    pub weight: f64,
    pub is_binary: bool,
    pub override_blink: Override,
    pub override_look_at: Override,
    pub override_mouth: Override,
    pub binds: Vec<MorphBind>,
}

impl Expression {
    /// `outputWeight`.
    fn output_weight(&self) -> f64 {
        if self.is_binary { if self.weight > 0.5 { 1.0 } else { 0.0 } } else { self.weight }
    }

    fn override_amount(&self, o: Override) -> f64 {
        match o {
            Override::Block => {
                if 0.0 < self.output_weight() {
                    1.0
                } else {
                    0.0
                }
            }
            Override::Blend => self.output_weight(),
            Override::None => 0.0,
        }
    }
}

const BLINKS: [&str; 3] = ["blink", "blinkLeft", "blinkRight"];
const LOOKS: [&str; 4] = ["lookLeft", "lookRight", "lookUp", "lookDown"];
const MOUTHS: [&str; 5] = ["aa", "ee", "ih", "oh", "ou"];

/// `VRMExpressionManager`: the expressions in the order registered.
#[derive(Debug, Default)]
pub struct Expressions {
    pub list: Vec<Expression>,
}

impl Expressions {
    /// `getExpression(name)`: the last registered under it (`_expressionMap`).
    fn find(&mut self, name: &str) -> Option<&mut Expression> {
        self.list.iter_mut().rev().find(|e| e.name == name)
    }

    /// `setValue(name, weight)`: saturated; an unknown name does nothing.
    pub fn set_value(&mut self, name: &str, weight: f64) {
        if let Some(e) = self.find(name) {
            // `Math.max(Math.min(value, 1), 0)`.
            e.weight = latch_value::number::js_max(latch_value::number::js_min(weight, 1.0), 0.0);
        }
    }

    /// `update()`: every bound morph cleared, then each expression's weight added in order,
    /// scaled down by what the others override.
    pub fn update(&self, three: &mut Three) {
        let (mut blink, mut look, mut mouth) = (1.0_f64, 1.0_f64, 1.0_f64);
        for e in &self.list {
            blink -= e.override_amount(e.override_blink);
            look -= e.override_amount(e.override_look_at);
            mouth -= e.override_amount(e.override_mouth);
        }
        let (blink, look, mouth) = (blink.max(0.0), look.max(0.0), mouth.max(0.0));
        for e in &self.list {
            for b in &e.binds {
                b.clear(three);
            }
        }
        for e in &self.list {
            let mut multiplier = 1.0;
            if BLINKS.contains(&e.name.as_str()) {
                multiplier *= blink;
            }
            if LOOKS.contains(&e.name.as_str()) {
                multiplier *= look;
            }
            if MOUTHS.contains(&e.name.as_str()) {
                multiplier *= mouth;
            }
            let mut actual = e.output_weight() * multiplier;
            if e.is_binary && actual < 1.0 {
                actual = 0.0;
            }
            for b in &e.binds {
                b.apply(three, actual);
            }
        }
    }
}

// ── spring bones ────────────────────────────────────────────────────────────────────────────────

/// A joint's settings (`hitRadius` is only for colliders, which aren't native yet).
#[derive(Clone, Copy, Debug)]
pub struct JointSettings {
    pub stiffness: f64,
    pub gravity_power: f64,
    pub gravity_dir: V3,
    pub drag_force: f64,
}

/// `VRMSpringBoneJoint`: a bone swung toward its rest direction, its tail carried on by inertia
/// and gravity.
#[derive(Debug)]
pub struct Joint {
    pub bone: u32,
    pub child: Option<u32>,
    pub settings: JointSettings,
    current_tail: V3,
    prev_tail: V3,
    bone_axis: V3,
    world_space_bone_length: f64,
    initial_local_matrix: M4,
    initial_local_rotation: Quat,
    initial_local_child_position: V3,
}

impl Joint {
    /// `new VRMSpringBoneJoint(bone, child, settings)`: the bone's matrix no longer updated by
    /// three.
    pub fn new(mw: &mut Matrices, bone: u32, child: Option<u32>, settings: JointSettings) -> Joint {
        mw.set_manual(bone);
        Joint {
            bone,
            child,
            settings,
            current_tail: [0.0; 3],
            prev_tail: [0.0; 3],
            bone_axis: [0.0; 3],
            world_space_bone_length: 0.0,
            initial_local_matrix: math::IDENTITY,
            initial_local_rotation: [0.0, 0.0, 0.0, 1.0],
            initial_local_child_position: [0.0; 3],
        }
    }

    fn parent_world(&self, three: &Three, mw: &Matrices) -> M4 {
        three.parent(self.bone).map_or(math::IDENTITY, |p| mw.world(p))
    }

    /// `setInitState()`.
    fn set_init_state(&mut self, three: &Three, mw: &mut Matrices) {
        self.initial_local_matrix = mw.local(self.bone);
        let item = three.get(self.bone);
        self.initial_local_rotation = item.map_or([0.0, 0.0, 0.0, 1.0], super::Item::quat);
        self.initial_local_child_position = match self.child.and_then(|c| three.get(c)) {
            Some(c) => c.vec_num("position"),
            None => scale(math::normalize(item.map_or([0.0; 3], |i| i.vec_num("position"))), 0.07),
        };
        // `bone.localToWorld(v)`, then the world-to-centre matrix (the identity: no centre).
        mw.update_world_matrix(three, self.bone, true, false);
        self.current_tail =
            apply_m4(apply_m4(self.initial_local_child_position, &mw.world(self.bone)), &math::IDENTITY);
        self.prev_tail = self.current_tail;
        self.bone_axis = math::normalize(self.initial_local_child_position);
    }

    /// `update(delta)`.
    fn update(&mut self, three: &mut Three, mw: &mut Matrices, delta: f64) {
        if delta <= 0.0 {
            return;
        }
        // `_calcWorldSpaceBoneLength`.
        let bone_world = mw.world(self.bone);
        let head = [bone_world[12], bone_world[13], bone_world[14]];
        let tail = match self.child {
            Some(c) => {
                let m = mw.world(c);
                [m[12], m[13], m[14]]
            }
            None => apply_m4(self.initial_local_child_position, &bone_world),
        };
        self.world_space_bone_length = math::length(sub(head, tail));
        let parent_world = self.parent_world(three, mw);
        let initial = math::multiply(&parent_world, &self.initial_local_matrix);
        let initial_inv = invert(&initial);
        let position = head;
        let axis = transform_direction(self.bone_axis, &initial);
        let s = self.settings;
        let inertia = scale(sub(self.current_tail, self.prev_tail), 1.0 - s.drag_force);
        let next =
            [self.current_tail[0] + inertia[0], self.current_tail[1] + inertia[1], self.current_tail[2] + inertia[2]];
        let next = apply_m4(next, &math::IDENTITY);
        let next = add_scaled(next, axis, s.stiffness * delta);
        let next = add_scaled(next, s.gravity_dir, s.gravity_power * delta);
        let next = math::normalize(sub(next, position));
        let next = scale(next, self.world_space_bone_length);
        let next = [next[0] + position[0], next[1] + position[1], next[2] + position[2]];
        self.prev_tail = self.current_tail;
        self.current_tail = apply_m4(next, &math::IDENTITY);
        let to = math::normalize(apply_m4(next, &initial_inv));
        let q = math::quat_multiply(self.initial_local_rotation, from_unit_vectors(self.bone_axis, to));
        set_quat(three, self.bone, q);
        mw.update_matrix(three, self.bone);
        let world = math::multiply(&parent_world, &mw.local(self.bone));
        mw.world.insert(self.bone, world);
    }
}

/// `VRMSpringBoneManager`: the joints in the order added, run parents first.
#[derive(Debug, Default)]
pub struct Springs {
    pub joints: Vec<Joint>,
    sorted: Vec<usize>,
    ancestors: Vec<u32>,
    dirty: bool,
}

impl Springs {
    /// `addJoint(joint)`.
    pub fn add(&mut self, joint: Joint) {
        self.joints.push(joint);
        self.dirty = true;
    }

    fn has_joint(&self, o: u32) -> bool {
        self.joints.iter().any(|j| j.bone == o)
    }

    /// `_sortJoints()`: each joint after the joints its parent's chain holds; the objects above
    /// them all that move them (`_ancestors`): their lowest common ancestor, then what's under it
    /// down to the first joints.
    fn sort(&mut self, three: &Three) {
        if !self.dirty {
            return;
        }
        let mut order = Vec::new();
        let mut tried = HashSet::new();
        let mut done = HashSet::new();
        let mut ancestors: Vec<u32> = Vec::new();
        for j in 0..self.joints.len() {
            self.insert_sort(three, j, &mut tried, &mut done, &mut order, &mut ancestors);
        }
        self.sorted = order;
        self.ancestors.clear();
        if let Some(lca) = lowest_common_ancestor(three, &ancestors) {
            self.ancestors.push(lca);
            let mut out = Vec::new();
            self.until_joint(three, lca, &mut |o| out.push(o));
            self.ancestors.extend(out);
        }
        self.dirty = false;
    }

    /// `traverseChildrenUntilConditionMet(object, o => joint(o) || (visit(o), false))`.
    fn until_joint(&self, three: &Three, object: u32, visit: &mut dyn FnMut(u32)) {
        let kids = three.get(object).map(|i| i.children.clone()).unwrap_or_default();
        for c in kids {
            if !self.has_joint(c) {
                visit(c);
                self.until_joint(three, c, visit);
            }
        }
    }

    fn insert_sort(
        &self,
        three: &Three,
        j: usize,
        tried: &mut HashSet<usize>,
        done: &mut HashSet<usize>,
        order: &mut Vec<usize>,
        ancestors: &mut Vec<u32>,
    ) {
        if done.contains(&j) || !tried.insert(j) {
            return;
        }
        // Its dependencies: its bone's parent (colliders aren't native).
        if let Some(dep) = three.parent(self.joints[j].bone) {
            let mut chain = vec![dep];
            let mut head = dep;
            while let Some(p) = three.parent(head) {
                chain.push(p);
                head = p;
            }
            chain.reverse();
            let mut met = false;
            let mut ancestor = None;
            for o in chain {
                let owners: Vec<usize> = (0..self.joints.len()).filter(|&k| self.joints[k].bone == o).collect();
                if owners.is_empty() {
                    if !met {
                        ancestor = Some(o);
                    }
                } else {
                    for k in owners {
                        met = true;
                        self.insert_sort(three, k, tried, done, order, ancestors);
                    }
                }
            }
            if let Some(a) = ancestor
                && !ancestors.contains(&a)
            {
                ancestors.push(a);
            }
        }
        order.push(j);
        done.insert(j);
    }

    /// `setInitState()`.
    pub fn set_init_state(&mut self, three: &Three, mw: &mut Matrices) {
        self.sort(three);
        for &j in &self.sorted {
            let bone = self.joints[j].bone;
            mw.update_matrix(three, bone);
            mw.update_world_matrix(three, bone, false, false);
            self.joints[j].set_init_state(three, mw);
        }
    }

    /// `update(delta)`.
    pub fn update(&mut self, three: &mut Three, mw: &mut Matrices, delta: f64) {
        self.sort(three);
        for (i, &a) in self.ancestors.iter().enumerate() {
            mw.update_world_matrix(three, a, i == 0, false);
        }
        for k in 0..self.sorted.len() {
            let j = self.sorted[k];
            let bone = self.joints[j].bone;
            mw.update_matrix(three, bone);
            mw.update_world_matrix(three, bone, false, false);
            self.joints[j].update(three, mw, delta);
            let mut below = Vec::new();
            self.until_joint(three, bone, &mut |o| below.push(o));
            for o in below {
                mw.update_world_matrix(three, o, false, false);
            }
        }
    }
}

/// `lowestCommonAncestor(objects)`.
fn lowest_common_ancestor(three: &Three, objects: &[u32]) -> Option<u32> {
    let mut counts: HashMap<u32, usize> = HashMap::new();
    for &o in objects {
        let mut current = Some(o);
        while let Some(c) = current {
            let n = counts.get(&c).copied().unwrap_or(0) + 1;
            if n == objects.len() {
                return Some(c);
            }
            counts.insert(c, n);
            current = three.parent(c);
        }
    }
    None
}

// ── the VRM ─────────────────────────────────────────────────────────────────────────────────────

/// `VRM`: what `vrm.update(dt)` runs, in its order.
#[derive(Debug)]
pub struct Vrm {
    /// `vrm.scene`: the file's scene, holding the model, the rig and the expressions.
    pub scene: u32,
    pub humanoid: Humanoid,
    pub expressions: Option<Expressions>,
    pub springs: Option<Springs>,
}

impl Vrm {
    /// `vrm.update(delta)`: the humanoid, the expressions, the spring bones.
    pub fn update(&mut self, three: &mut Three, mw: &mut Matrices, delta: f64) {
        self.humanoid.update(three, mw);
        if let Some(e) = &self.expressions {
            e.update(three);
        }
        if let Some(s) = &mut self.springs {
            s.update(three, mw, delta);
        }
    }

    /// The expression names, as registered (`expressionManager.expressions`).
    pub fn expression_names(&self) -> Vec<String> {
        self.expressions.as_ref().map(|e| e.list.iter().map(|x| x.name.clone()).collect()).unwrap_or_default()
    }
}

/// Where an avatar was loaded from: the URL fetched and the name it was told by (`handle.source`).
pub type Source = Option<(String, Option<String>)>;

/// A live avatar (`AvatarHandle`): what the nodes pose, whoever runs it.
#[derive(Debug)]
pub struct Avatar {
    /// Its root object.
    pub root: u32,
    /// The body-aligned skeleton every node poses: each humanoid bone it has.
    pub bones: HashMap<&'static str, u32>,
    pub source: Source,
    body: Body,
}

/// What runs an avatar.
#[derive(Debug)]
enum Body {
    /// Here, with the seconds since the last frame its node gave.
    Ours(Box<Vrm>, f64),
    /// The host (a page's three-vrm): what the nodes say to it is in [`Avatars::cues`].
    Hosts,
}

/// What a node said to an avatar the host runs.
#[derive(Debug, Clone, PartialEq)]
pub enum Cue {
    /// `expressions.setValue(name, weight)`.
    Express(String, f64),
    /// The seconds since the last frame (`handle.dt`).
    Pace(f64),
    /// Its parts as the file had them, but for the ones this names (Hide Parts).
    Hide(String),
}

/// The live avatars (services/visual/avatars.ts): by their root object, in the order registered,
/// each updated once a frame.
#[derive(Debug, Default)]
pub struct Avatars {
    pub live: Vec<Avatar>,
    /// Each Avatar node's avatar, by its root.
    pub by_node: HashMap<String, u32>,
    /// What each node that adds to an avatar's pose (Alive) puts back when it goes.
    pub releases: HashMap<String, Release>,
    pub matrices: Matrices,
    frame: u64,
    updated_in: Option<u64>,
    /// What was said this frame to those the host runs, and how much was before it.
    cues: Vec<(u32, Cue)>,
    cues_before: usize,
}

impl Avatars {
    /// `beginFrame`: a new frame.
    pub fn begin_frame(&mut self) {
        self.frame += 1;
        self.cues_before += self.cues.len();
        self.cues.clear();
    }

    /// What was said to the avatars the host runs since `told` of it was passed on, in order, and how
    /// much there is now.
    pub fn cues(&self, told: usize) -> (&[(u32, Cue)], usize) {
        let now = self.cues_before + self.cues.len();
        (&self.cues[told.saturating_sub(self.cues_before).min(self.cues.len())..], now)
    }

    /// The avatar whose root is `root` (`avatarOf`).
    pub fn of(&mut self, root: &Value) -> Option<&mut Avatar> {
        let id = id_of(root)?;
        self.live.iter_mut().find(|a| a.root == id)
    }

    /// `registerAvatar`, of one that runs here.
    pub fn register(&mut self, vrm: Vrm, source: Source) {
        let (root, bones) = (vrm.scene, vrm.humanoid.normalized.clone());
        self.live.push(Avatar { root, bones, source, body: Body::Ours(Box::new(vrm), 1.0 / 60.0) });
    }

    /// `registerAvatar`, of one the host runs. `bones`: by VRM's names.
    pub fn register_hosts(&mut self, root: u32, bones: &[(String, u32)], source: Source) {
        let bones =
            HUMAN_BONES.iter().filter_map(|n| bones.iter().find(|(b, _)| b == n).map(|(_, id)| (*n, *id))).collect();
        self.unregister(root);
        self.live.push(Avatar { root, bones, source, body: Body::Hosts });
    }

    /// Whether the host runs this one.
    pub fn hosts(&self, root: u32) -> bool {
        self.live.iter().any(|a| a.root == root && matches!(a.body, Body::Hosts))
    }

    /// Those the host runs, by their roots.
    pub fn hosted(&self) -> Vec<u32> {
        self.live.iter().filter(|a| matches!(a.body, Body::Hosts)).map(|a| a.root).collect()
    }

    /// `avatar.expressions.setValue(name, weight)`, which keeps it in 0 to 1.
    pub fn express(&mut self, root: u32, name: &str, weight: f64) {
        let weight = js_max(0.0, js_min(1.0, weight));
        match self.live.iter_mut().find(|a| a.root == root).map(|a| &mut a.body) {
            Some(Body::Ours(vrm, _)) => {
                if let Some(m) = vrm.expressions.as_mut() {
                    m.set_value(name, weight);
                }
            }
            Some(Body::Hosts) => self.cues.push((root, Cue::Express(name.to_owned(), weight))),
            None => {}
        }
    }

    /// `handle.dt = dt`.
    pub fn pace(&mut self, root: u32, dt: f64) {
        match self.live.iter_mut().find(|a| a.root == root).map(|a| &mut a.body) {
            Some(Body::Ours(_, d)) => *d = dt,
            Some(Body::Hosts) => self.cues.push((root, Cue::Pace(dt))),
            None => {}
        }
    }

    /// Hide Parts, on an avatar the host runs.
    pub fn hide(&mut self, root: u32, names: &str) {
        self.cues.push((root, Cue::Hide(names.to_owned())));
    }

    /// `unregisterAvatar`: the avatar out of the table, handed back to be freed.
    pub fn unregister(&mut self, root: u32) -> Option<Avatar> {
        let i = self.live.iter().position(|a| a.root == root)?;
        Some(self.live.remove(i))
    }
}

/// What an adder puts back when it goes (Alive's `release`): its pose layer taken off, the arms
/// it lowered back to their rest, and every expression its face wrote back to 0.
#[derive(Debug, Clone, Default)]
pub struct Release {
    /// The avatar's root.
    pub root: u32,
    pub arms: Vec<(u32, Quat)>,
    /// Positions to put back (Motion's hips).
    pub positions: Vec<(u32, V3)>,
    pub written: Vec<String>,
}

impl Three {
    /// An adder's `release` (see [`Release`]).
    pub fn release_adder(&mut self, node: &str) {
        self.pose_release(node);
        let Some(r) = self.avatars.releases.remove(node) else { return };
        for (bone, q) in r.arms {
            set_quat(self, bone, q);
        }
        for (bone, p) in r.positions {
            if let Some(item) = self.get_mut(bone) {
                item.set_nums("position", &p);
            }
        }
        for name in &r.written {
            self.avatars.express(r.root, name, 0.0);
        }
    }

    /// `unregisterAvatar(h)` and `h.avatar.dispose()`: out of the table, its objects freed.
    pub fn release_avatar(&mut self, root: u32) {
        self.avatars.unregister(root);
        let mut ids = Vec::new();
        let mut stack = vec![root];
        while let Some(o) = stack.pop() {
            let Some(item) = self.get(o) else { continue };
            ids.push(o);
            stack.extend(item.children.iter().copied());
        }
        self.avatars.matrices.forget(&ids);
        self.free_model(root);
    }

    /// What `WebGLRenderer.render` does first: the scene's world matrices updated, then a lone
    /// camera's. Kept in the avatars' copy of three's cache, which their next update reads; with
    /// no avatar nothing reads it.
    pub fn draw_updates_matrices(&mut self, scene: u32, camera: u32) {
        if self.avatars.live.is_empty() {
            return;
        }
        let mut mw = std::mem::take(&mut self.avatars.matrices);
        mw.update_matrix_world(self, scene, false);
        if self.parent(camera).is_none() {
            mw.update_matrix_world(self, camera, false);
        }
        self.avatars.matrices = mw;
    }

    /// `updateAvatars()`: each live avatar's update, once a frame.
    pub fn update_avatars(&mut self) {
        if self.avatars.updated_in == Some(self.avatars.frame) {
            return;
        }
        self.avatars.updated_in = Some(self.avatars.frame);
        let mut live = std::mem::take(&mut self.avatars.live);
        let mut mw = std::mem::take(&mut self.avatars.matrices);
        for a in &mut live {
            if let Body::Ours(vrm, dt) = &mut a.body {
                vrm.update(self, &mut mw, *dt);
            }
        }
        self.avatars.matrices = mw;
        self.avatars.live = live;
    }
}

// ── @hackbuild/ik's three.js adapter ────────────────────────────────────────────────────────────

impl Matrices {
    /// `object.getWorldQuaternion(q)`.
    pub fn world_quat(&mut self, three: &Three, id: u32) -> Quat {
        self.update_world_matrix(three, id, true, false);
        world_rotation(&self.world(id))
    }
}

fn ik_v3(v: V3) -> ik::Vec3 {
    ik::Vec3::from_slice(&v)
}

fn ik_quat(q: &ik::Quat) -> Quat {
    [q.x, q.y, q.z, q.w]
}

/// `rotateWorld(o, delta)`: a world rotation premultiplied onto an object under its parent, then
/// its world matrices and its children's updated.
pub fn rotate_world(three: &mut Three, mw: &mut Matrices, o: u32, delta: Quat) {
    mw.update_world_matrix(three, o, true, false);
    let world = math::quat_multiply(delta, mw.world_quat(three, o));
    let parent = match three.parent(o) {
        Some(p) => mw.world_quat(three, p),
        None => [0.0, 0.0, 0.0, 1.0],
    };
    set_quat(three, o, math::quat_multiply(math::quat_invert(parent), world));
    mw.update_matrix_world(three, o, true);
}

/// `solveTwoBone(upper, lower, end, target, pole, { weight })`: whether the end reached it.
pub fn solve_two_bone(
    three: &mut Three,
    mw: &mut Matrices,
    [upper, lower, end]: [u32; 3],
    target: V3,
    pole: V3,
    weight: f64,
) -> bool {
    mw.update_world_matrix(three, upper, true, true);
    let w = js_min(1.0, js_max(0.0, weight));
    let e = mw.world_position(three, end);
    let t = [e[0] + (target[0] - e[0]) * w, e[1] + (target[1] - e[1]) * w, e[2] + (target[2] - e[2]) * w];
    let a = mw.world_position(three, upper);
    let b = mw.world_position(three, lower);
    let s = ik::two_bone::two_bone(ik_v3(a), ik_v3(b), ik_v3(e), ik_v3(t), ik_v3(pole), 0.0);
    rotate_world(three, mw, upper, ik_quat(&s.upper));
    rotate_world(three, mw, lower, ik_quat(&s.lower));
    s.reached
}

/// `lookAtChain(bones, weights, target, frame, DEFAULT_LOOK_LIMITS, amount, prevYaw)`.
#[allow(clippy::too_many_arguments)] // the library's own arguments, in its order
pub fn look_at_chain(
    three: &mut Three,
    mw: &mut Matrices,
    bones: &[u32],
    weights: &[f64],
    target: V3,
    frame: Quat,
    amount: f64,
    prev_yaw: f64,
) -> ik::look::LookAngles {
    let Some(&last) = bones.last() else { unreachable!("a chain has a bone") };
    let origin = mw.world_position(three, last);
    let fq = ik::Quat::from_slice(&frame);
    let limits = ik::look::LookLimits { yaw_min: -1.25, yaw_max: 1.25, pitch_min: -0.8, pitch_max: 0.6 };
    let a = ik::look::look_angles_from(fq, ik_v3(origin), ik_v3(target), limits, prev_yaw);
    let deltas = ik::look::look_chain(fq, a.yaw * amount, a.pitch * amount, weights);
    for (i, &b) in bones.iter().enumerate() {
        rotate_world(three, mw, b, ik_quat(&deltas[i]));
    }
    a
}

/// three's `Quaternion.slerp(qb, t)` on `a` (r187: no shortcut at the ends).
pub fn quat_slerp(a: Quat, qb: Quat, t: f64) -> Quat {
    let [mut x, mut y, mut z, mut w] = qb;
    let mut dot = a[0] * qb[0] + a[1] * qb[1] + a[2] * qb[2] + a[3] * qb[3];
    if dot < 0.0 {
        (x, y, z, w) = (-x, -y, -z, -w);
        dot = -dot;
    }
    let mut s = 1.0 - t;
    let mut t = t;
    if dot < 0.9995 {
        let theta = latch_value::math::acos(dot);
        let sine = latch_value::math::sin(theta);
        s = latch_value::math::sin(s * theta) / sine;
        t = latch_value::math::sin(t * theta) / sine;
        [a[0] * s + x * t, a[1] * s + y * t, a[2] * s + z * t, a[3] * s + w * t]
    } else {
        let q = [a[0] * s + x * t, a[1] * s + y * t, a[2] * s + z * t, a[3] * s + w * t];
        // `normalize()`.
        let l = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
        if l == 0.0 {
            [0.0, 0.0, 0.0, 1.0]
        } else {
            let l = 1.0 / l;
            [q[0] * l, q[1] * l, q[2] * l, q[3] * l]
        }
    }
}

/// `Quaternion.slerpFlat`: as `slerp`, but two equal quaternions give the first unchanged, and the
/// near case scales by `1 / sqrt` instead of normalizing.
pub fn slerp_flat(q0: Quat, q1: Quat, t: f64) -> Quat {
    let [mut x0, mut y0, mut z0, mut w0] = q0;
    let [mut x1, mut y1, mut z1, mut w1] = q1;
    if w0 != w1 || x0 != x1 || y0 != y1 || z0 != z1 {
        let mut dot = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
        if dot < 0.0 {
            (x1, y1, z1, w1) = (-x1, -y1, -z1, -w1);
            dot = -dot;
        }
        let mut s = 1.0 - t;
        let mut t = t;
        if dot < 0.9995 {
            let theta = latch_value::math::acos(dot);
            let sine = latch_value::math::sin(theta);
            s = latch_value::math::sin(s * theta) / sine;
            t = latch_value::math::sin(t * theta) / sine;
            (x0, y0, z0, w0) = (x0 * s + x1 * t, y0 * s + y1 * t, z0 * s + z1 * t, w0 * s + w1 * t);
        } else {
            (x0, y0, z0, w0) = (x0 * s + x1 * t, y0 * s + y1 * t, z0 * s + z1 * t, w0 * s + w1 * t);
            let f = 1.0 / (x0 * x0 + y0 * y0 + z0 * z0 + w0 * w0).sqrt();
            (x0, y0, z0, w0) = (x0 * f, y0 * f, z0 * f, w0 * f);
        }
    }
    [x0, y0, z0, w0]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_vectors_turn_one_onto_the_other() {
        // (0, 0, -1, 1) normalized: times 1 / √2, as three multiplies by the reciprocal.
        let h = 1.0 / 2f64.sqrt();
        assert_eq!(from_unit_vectors([0.0, 1.0, 0.0], [1.0, 0.0, 0.0]), [0.0, 0.0, -h, h]);
        // Opposite: about an axis at right angles (x is no longer than z: the second branch).
        assert_eq!(from_unit_vectors([0.0, 1.0, 0.0], [0.0, -1.0, 0.0]), [0.0, 0.0, 1.0, 0.0]);
    }

    #[test]
    fn every_bone_but_the_hips_has_a_parent_listed_before_it() {
        for (i, b) in HUMAN_BONES.iter().enumerate() {
            match bone_parent(b) {
                None => assert_eq!(*b, "hips"),
                Some(p) => assert!(HUMAN_BONES[..i].contains(&p), "{b}"),
            }
        }
    }
}
