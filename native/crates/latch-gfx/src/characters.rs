//! The character nodes (`registry/characters`) that work on any 3D object. On an avatar, Look At
//! turns its chest, neck and head by `@hackbuild/ik` ([`latch_core::three::vrm::look_at_chain`]).

use latch_core::registry::{Parity, Ported};
use latch_core::three::{Three, math};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::math::{acos, atan2, sin};
use latch_value::number::{js_hypot, js_max, js_min};

/// three's `Quaternion.slerp(qb, t)` on `a` (r187: no shortcut at the ends).
pub fn quat_slerp(a: math::Quat, qb: math::Quat, t: f64) -> math::Quat {
    let [mut x, mut y, mut z, mut w] = qb;
    let mut dot = a[0] * qb[0] + a[1] * qb[1] + a[2] * qb[2] + a[3] * qb[3];
    if dot < 0.0 {
        (x, y, z, w) = (-x, -y, -z, -w);
        dot = -dot;
    }
    let mut s = 1.0 - t;
    let mut t = t;
    if dot < 0.9995 {
        let theta = acos(dot);
        let sine = sin(theta);
        s = sin(s * theta) / sine;
        t = sin(t * theta) / sine;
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

/// `look-at`: turns an object's front toward a point or another object, each frame, on top of its
/// pose (a `PoseLayer`, so turns don't pile up); Yaw and Pitch the direction to the point.
#[derive(Default)]
pub struct LookAt {
    /// `lookStates`' object, if the node has a state.
    obj: Option<u32>,
    /// Its `prevYaw`: last frame's yaw, for the seam behind an avatar.
    prev_yaw: f64,
}

/// `WEIGHTS`: how an avatar's turn is shared down the chain.
const CHAIN: [(&str, f64); 3] = [("chest", 0.15), ("neck", 0.35), ("head", 0.5)];

impl LookAt {
    /// `lookStates.delete(nodeId)`: the layer released, the object turned back.
    fn forget(&mut self, three: &mut Three, node: &str) {
        if self.obj.take().is_some() {
            three.pose_release(node);
        }
    }
}

impl Node for LookAt {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let obj = ctx.input("object").clone();
        let tgt = ctx.input("target").clone();
        let point = [ctx.num("x", 0.0), ctx.num("y", 1.5), ctx.num("z", 3.0)];
        let amount = js_min(1.0, js_max(0.0, ctx.num("amount", 1.0)));
        let node = ctx.node_id;
        let shown = if obj.is_nullish() { Value::Null } else { obj.clone() };
        let out = |yaw: f64, pitch: f64, behind: bool| {
            latch_core::outputs([
                ("object", shown.clone()),
                ("yaw", Value::Num(yaw)),
                ("pitch", Value::Num(pitch)),
                ("behind", Value::Bool(behind)),
            ])
        };
        let three = ctx.shared::<Three>();
        let Some(o) = three.object(&obj) else {
            // Unwired, or not an object: turn back.
            self.forget(three, node);
            return Ok(out(0.0, 0.0, false));
        };
        // An avatar's world matrices go through its copy of three's cache, which three-vrm reads.
        let chain: Option<Vec<(u32, f64)>> = three.avatars.of(&latch_core::three::handle(o)).and_then(|a| {
            let bones = &a.vrm.humanoid.normalized;
            bones.get("head")?;
            Some(CHAIN.iter().filter_map(|(n, w)| bones.get(n).map(|&b| (b, *w))).collect())
        });
        let target = match (three.object(&tgt), &chain) {
            (Some(t), Some(_)) => {
                let mut mw = std::mem::take(&mut three.avatars.matrices);
                mw.update_world_matrix(three, t, true, false);
                let p = mw.world_position(three, t);
                three.avatars.matrices = mw;
                p
            }
            (Some(t), None) => three.world_pose(t).0,
            (None, _) => point,
        };
        if self.obj != Some(o) {
            self.forget(three, node);
            self.obj = Some(o);
            self.prev_yaw = 0.0;
        }
        if let Some(chain) = chain {
            let (bones, weights): (Vec<u32>, Vec<f64>) = chain.into_iter().unzip();
            three.pose_begin(node, &bones);
            let mut mw = std::mem::take(&mut three.avatars.matrices);
            mw.update_world_matrix(three, o, true, true);
            let frame = mw.world_quat(three, o);
            let r = latch_core::three::vrm::look_at_chain(
                three,
                &mut mw,
                &bones,
                &weights,
                target,
                frame,
                amount,
                self.prev_yaw,
            );
            three.avatars.matrices = mw;
            three.pose_end(&bones);
            self.prev_yaw = r.yaw;
            return Ok(out(r.yaw * amount, r.pitch * amount, r.behind));
        }
        three.pose_begin(node, &[o]);
        let under = three.get(o).map_or([f64::NAN; 4], |i| i.quat());
        three.look_at(o, target);
        if amount < 1.0 {
            let turned = three.get(o).map_or([f64::NAN; 4], |i| i.quat());
            let q = quat_slerp(under, turned, amount);
            if let Some(i) = three.get_mut(o) {
                i.set_nums("quaternion", &q);
            }
        }
        three.pose_end(&[o]);
        let at = three.world_pose(o).0;
        let dir = [target[0] - at[0], target[1] - at[1], target[2] - at[2]];
        Ok(out(atan2(dir[0], dir[2]), atan2(dir[1], js_hypot(&[dir[0], dir[2]])), false))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<LookAt>("look-at").parity(Parity::Ulps(4)).changes_input("object")];
