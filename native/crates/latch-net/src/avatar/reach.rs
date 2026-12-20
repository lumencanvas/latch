//! Reach (`reach`, registry/characters/reach/node.ts): an avatar's arm reaches for a point or an
//! object by `@hackbuild/ik`'s two-bone solve (his Rust crate, which the app's wasm is built from),
//! the elbow bending down and back. Added on top of the pose each frame (the pose layer).

use latch_core::registry::{Parity, Ported};
use latch_core::three::math;
use latch_core::three::pick::apply_m4;
use latch_core::three::vrm::solve_two_bone;
use latch_core::three::{Three, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};

/// `reachStates`' avatar and arm, if the node has a state.
#[derive(Default)]
pub struct Reach {
    st: Option<(u32, &'static str)>,
}

impl Reach {
    /// `reachStates.delete(nodeId)`: the layer released, the arm let go.
    fn forget(&mut self, three: &mut Three, node: &str) {
        if self.st.take().is_some() {
            three.pose_release(node);
        }
    }
}

impl Node for Reach {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let node = ctx.node_id.to_owned();
        let obj = ctx.input("object").clone();
        let tgt = ctx.input("target").clone();
        let mut out: Outputs = latch_core::outputs([
            ("object", if obj.is_nullish() { Value::Null } else { obj.clone() }),
            ("reached", Value::Bool(false)),
        ]);
        let side = if ctx.str("arm", "right") == "left" { "left" } else { "right" };
        let point = [ctx.num("x", -0.25), ctx.num("y", 1.3), ctx.num("z", 0.4)];
        let weight = js_min(1.0, js_max(0.0, ctx.num("weight", 1.0)));
        let three = ctx.shared::<Three>();
        if !obj.truthy() {
            self.forget(three, &node);
            return Ok(out);
        }
        let Some(root) = id_of(&obj).filter(|&r| three.avatars.of(&handle(r)).is_some()) else {
            self.forget(three, &node);
            out.insert(
                "_error".into(),
                Value::Str("Wire an Avatar into Avatar (a plain 3D model has no arms to move)".into()),
            );
            return Ok(out);
        };
        let bones = &three.avatars.of(&handle(root)).expect("checked above").vrm.humanoid.normalized;
        let bone = |part: &str| bones.get(format!("{side}{part}").as_str()).copied();
        let (Some(upper), Some(lower), Some(hand)) = (bone("UpperArm"), bone("LowerArm"), bone("Hand")) else {
            out.insert("_error".into(), Value::Str(format!("This avatar has no {side} arm and hand bones")));
            return Ok(out);
        };
        if self.st != Some((root, side)) {
            self.forget(three, &node);
            self.st = Some((root, side));
        }

        let mut mw = std::mem::take(&mut three.avatars.matrices);
        mw.update_world_matrix(three, root, true, true);
        let target = match three.object(&tgt) {
            Some(t) => {
                mw.update_world_matrix(three, t, true, false);
                mw.world_position(three, t)
            }
            None => {
                mw.update_world_matrix(three, root, true, false);
                apply_m4(point, &mw.world(root))
            }
        };
        let pole = apply_quat(math::normalize([0.0, -1.0, -0.5]), mw.world_quat(three, root));
        let arm = [upper, lower, hand];
        three.avatars.matrices = mw;
        three.pose_begin(&node, &arm);
        let reached = weight > 0.0 && {
            let mut mw = std::mem::take(&mut three.avatars.matrices);
            let r = solve_two_bone(three, &mut mw, [upper, lower, hand], target, pole, weight);
            three.avatars.matrices = mw;
            r
        };
        three.pose_end(&arm);
        out.insert("reached".into(), Value::Bool(reached));
        Ok(out)
    }
}

/// `Vector3.applyQuaternion(q)`.
fn apply_quat(v: math::V3, q: math::Quat) -> math::V3 {
    let [vx, vy, vz] = v;
    let [qx, qy, qz, qw] = q;
    let tx = 2.0 * (qy * vz - qz * vy);
    let ty = 2.0 * (qz * vx - qx * vz);
    let tz = 2.0 * (qx * vy - qy * vx);
    [vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx]
}

pub const NODES: &[Ported] = &[Ported::new::<Reach>("reach")
    .parity(Parity::Exact)
    .faked_tests("they drive a hand-made avatar")
    .changes_input("object")];
