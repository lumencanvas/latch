//! The humanoid: the model's own bones, and the normalized rig that drives them.

use super::matrices::{Matrices, set_quat, world_rotation};
use crate::three::math::{self, Quat, V3, apply_m4, invert, sub};
use crate::three::{Item, Three};
use latch_value::Value;
use std::collections::HashMap;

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
            bone_rotations.insert(name, three.get(bone).map_or([0.0, 0.0, 0.0, 1.0], Item::quat));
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
            let rig_q = three.get(rig).map_or([0.0, 0.0, 0.0, 1.0], Item::quat);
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
                mw.set_world(parent, inverse);
                let local = apply_m4(world_position, &inverse);
                if let Some(item) = three.get_mut(bone) {
                    item.set_nums("position", &local);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
