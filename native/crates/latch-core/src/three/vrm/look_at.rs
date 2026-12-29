//! Look-at (`VRMLookAt`): the eyes turned to a target, by their bones or by expressions.
//!
//! LATCH gives it no target (Look At and Alive turn the head and eyes themselves), so all three-vrm
//! does with it is face front once, at the first update: whatever a node posed the eyes to before
//! then is put back.

use super::expressions::Expressions;
use super::humanoid::Humanoid;
use super::matrices::{Matrices, set_quat, world_rotation};
use crate::three::math::{Quat, quat_from_euler_yzx, quat_invert, quat_multiply};
use crate::three::{Item, Three};
use std::f64::consts::PI;

const IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];

/// An eye's bones, and how the model's rests.
#[derive(Debug)]
struct Eye {
    bone: u32,
    normalized: u32,
    rest: Quat,
    parent_world: Quat,
}

#[derive(Debug)]
enum By {
    /// `VRMLookAtBoneApplier`, with the way the face fronts.
    Bones(Vec<Eye>, Quat),
    /// `VRMLookAtExpressionApplier`.
    Expressions,
}

#[derive(Debug)]
pub struct LookAt {
    by: By,
    faced: bool,
}

impl LookAt {
    pub fn by_expressions() -> LookAt {
        LookAt { by: By::Expressions, faced: false }
    }

    /// The eyes' bones as they stand. `backward`: a VRM 0.x model, which faces -Z.
    pub fn by_bones(three: &Three, mw: &Matrices, humanoid: &Humanoid, backward: bool) -> LookAt {
        let eyes = ["leftEye", "rightEye"]
            .iter()
            .filter_map(|name| {
                let (bone, normalized) = (*humanoid.raw.get(name)?, *humanoid.normalized.get(name)?);
                let parent_world = three.parent(bone).map_or(IDENTITY, |p| world_rotation(&mw.world(p)));
                Some(Eye { bone, normalized, rest: three.get(bone).map_or(IDENTITY, Item::quat), parent_world })
            })
            .collect();
        // `_getWorldFaceFrontQuat`, of (0, 0, 1) or (0, 0, -1).
        let front = if backward { quat_from_euler_yzx(0.0, 0.5 * PI + PI / 2.0, 0.0) } else { IDENTITY };
        LookAt { by: By::Bones(eyes, front), faced: false }
    }

    /// `update()`.
    pub fn update(&mut self, three: &mut Three, expressions: Option<&mut Expressions>) {
        if std::mem::replace(&mut self.faced, true) {
            return;
        }
        match &self.by {
            // `applyYawPitch(0, 0)`.
            By::Expressions => {
                if let Some(e) = expressions {
                    for name in ["lookUp", "lookDown", "lookRight", "lookLeft"] {
                        e.set_value(name, 0.0);
                    }
                }
            }
            By::Bones(eyes, front) => {
                for eye in eyes {
                    let turn = quat_multiply(quat_multiply(*front, IDENTITY), quat_invert(*front));
                    set_quat(three, eye.normalized, turn);
                    let p = eye.parent_world;
                    let q = quat_multiply(quat_invert(p), quat_multiply(turn, p));
                    set_quat(three, eye.bone, quat_multiply(q, eye.rest));
                }
            }
        }
    }
}
