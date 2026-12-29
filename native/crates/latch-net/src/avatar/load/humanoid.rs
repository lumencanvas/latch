//! `VRMHumanoidLoaderPlugin`: which of the model's nodes are the body's bones.

use super::{Parts, not_native};
use crate::model::gltf::{field, obj};
use latch_core::three::Three;
use latch_core::three::vrm::{HUMAN_BONES, Humanoid, Matrices};
use latch_value::Map;
use latch_value::number::to_js_string;
use std::collections::HashMap;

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

/// `VRMHumanoidLoaderPlugin._v1Import`: the model's humanoid bones (the old thumb names moved
/// up one, as three-vrm reads a 1.0-beta file), every required one there.
pub fn humanoid(three: &mut Three, mw: &mut Matrices, parts: &Parts<'_>, vrm: &Map) -> Result<Humanoid, String> {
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
    over(three, mw, parts, raw)
}

/// The humanoid over the bones found (`_ensureRequiredBonesExist`), its rig in the scene.
pub(super) fn over(
    three: &mut Three,
    mw: &mut Matrices,
    parts: &Parts<'_>,
    raw: HashMap<&'static str, u32>,
) -> Result<Humanoid, String> {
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
