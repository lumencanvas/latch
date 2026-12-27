//! `@hackbuild/ik`'s three.js adapter: its solvers run on a character's bones.

use super::matrices::{Matrices, set_quat};
use crate::three::Three;
use crate::three::math::{self, Quat, V3};
use latch_value::number::{js_max, js_min};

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
