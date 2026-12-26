//! `avatar-pose` (registry/characters/avatar-pose, Body → Avatar): Pose's world landmarks move an
//! avatar's normalized bones, by the node's own direction-matching solver (`solve.ts`), ported here
//! on three's maths. It writes the pose like a clip; when nobody is in view it eases back to rest.

use latch_core::registry::{Parity, Ported};
use latch_core::three::math::{self, Quat, V3};
use latch_core::three::vrm::{Release, from_unit_vectors, quat_slerp};
use latch_core::three::{Three, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_hypot, js_max, js_min, js_pow, to_number};
use latch_value::{Value, math as m};

const IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];

/// MediaPipe Pose landmark numbers.
mod lm {
    pub const NOSE: usize = 0;
    pub const LEFT_EAR: usize = 7;
    pub const RIGHT_EAR: usize = 8;
    pub const LEFT_SHOULDER: usize = 11;
    pub const RIGHT_SHOULDER: usize = 12;
    pub const LEFT_ELBOW: usize = 13;
    pub const RIGHT_ELBOW: usize = 14;
    pub const LEFT_WRIST: usize = 15;
    pub const RIGHT_WRIST: usize = 16;
    pub const LEFT_INDEX: usize = 19;
    pub const RIGHT_INDEX: usize = 20;
    pub const LEFT_HIP: usize = 23;
    pub const RIGHT_HIP: usize = 24;
    pub const LEFT_KNEE: usize = 25;
    pub const RIGHT_KNEE: usize = 26;
    pub const LEFT_ANKLE: usize = 27;
    pub const RIGHT_ANKLE: usize = 28;
    pub const LEFT_FOOT_INDEX: usize = 31;
    pub const RIGHT_FOOT_INDEX: usize = 32;
}

/// Each landmark's mirror image (left and right swapped).
fn mirror_of(i: usize) -> usize {
    const PAIRS: [(usize, usize); 16] = [
        (1, 4),
        (2, 5),
        (3, 6),
        (7, 8),
        (9, 10),
        (11, 12),
        (13, 14),
        (15, 16),
        (17, 18),
        (19, 20),
        (21, 22),
        (23, 24),
        (25, 26),
        (27, 28),
        (29, 30),
        (31, 32),
    ];
    PAIRS
        .iter()
        .find_map(|&(a, b)| {
            if a == i {
                Some(b)
            } else if b == i {
                Some(a)
            } else {
                None
            }
        })
        .unwrap_or(i)
}

fn field<'a>(v: &'a Value, key: &str) -> &'a Value {
    static UNDEFINED: Value = Value::Undefined;
    match v {
        Value::Object(o) => o.get(key).unwrap_or(&UNDEFINED),
        _ => &UNDEFINED,
    }
}

fn finite(v: &Value) -> bool {
    matches!(v, Value::Num(n) if n.is_finite())
}

/// `toAvatarSpace`: MediaPipe's world landmarks (x the person's left, y down, z away) in the
/// avatar's space (x its left, y up, z toward the camera), with each one's visibility.
fn to_avatar_space(lms: &[Value], mirror: bool) -> (Vec<V3>, Vec<f64>) {
    let mut p = Vec::with_capacity(33);
    let mut v = Vec::with_capacity(33);
    for i in 0..33 {
        let src = lms.get(if mirror { mirror_of(i) } else { i }).unwrap_or(&Value::Undefined);
        if !src.truthy() {
            p.push([0.0; 3]);
            v.push(0.0);
            continue;
        }
        let (x, y, z) = (field(src, "x"), field(src, "y"), field(src, "z"));
        let px = to_number(x);
        p.push([if mirror { -px } else { px }, -to_number(y), -to_number(z)]);
        // A point that isn't finite counts as unseen: it would turn every bone it reaches to NaN.
        let ok = finite(x) && finite(y) && finite(z);
        v.push(match field(src, "visibility") {
            _ if !ok => 0.0,
            Value::Num(n) => *n,
            _ => 1.0,
        });
    }
    (p, v)
}

fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn scale(a: V3, s: f64) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `addScaledVector(v, s)`.
fn add_scaled(a: V3, v: V3, s: f64) -> V3 {
    [a[0] + v[0] * s, a[1] + v[1] * s, a[2] + v[2] * s]
}

/// `Vector3.applyQuaternion(q)`.
pub fn apply_quat(v: V3, q: Quat) -> V3 {
    let [vx, vy, vz] = v;
    let [qx, qy, qz, qw] = q;
    let tx = 2.0 * (qy * vz - qz * vy);
    let ty = 2.0 * (qz * vx - qx * vz);
    let tz = 2.0 * (qx * vy - qy * vx);
    [vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx]
}

/// `Quaternion.setFromAxisAngle(axis, angle)`.
fn axis_angle(axis: V3, angle: f64) -> Quat {
    let half = angle / 2.0;
    let s = m::sin(half);
    [axis[0] * s, axis[1] * s, axis[2] * s, m::cos(half)]
}

/// `Quaternion.angleTo(q)`.
fn angle_to(a: Quat, b: Quat) -> f64 {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    2.0 * m::acos(js_max(-1.0, js_min(1.0, d)).abs())
}

/// `frame(side, up)`: an orthonormal frame (x left, y up, z forward), or none when degenerate.
fn frame(side: V3, up: V3) -> Option<Quat> {
    let y = math::normalize(up);
    let x = add_scaled(side, y, -dot(side, y));
    if math::length_sq(x) < 1e-10 || math::length_sq(y) < 1e-10 {
        return None;
    }
    let x = math::normalize(x);
    let z = math::cross(x, y);
    // `makeBasis(x, y, z)`: the three as columns.
    let te = [x[0], x[1], x[2], 0.0, y[0], y[1], y[2], 0.0, z[0], z[1], z[2], 0.0, 0.0, 0.0, 0.0, 1.0];
    Some(math::quat_from_rotation(&te))
}

const COS_FULL: f64 = std::f64::consts::FRAC_1_SQRT_2; // Math.cos(45°) as V8 gives it: the same double
const COS_NONE: f64 = 0.258_819_045_102_520_74; // Math.cos(75°)

fn clamp01(x: f64) -> f64 {
    js_min(1.0, js_max(0.0, x))
}

/// `leanCorrection(line)`: the lean toward (+) or away from the camera to take out.
pub fn lean_correction(line: V3) -> f64 {
    let len = math::length(line);
    let yz = js_hypot(&[line[1], line[2]]);
    if len < 1e-6 || yz < 1e-6 {
        return 0.0;
    }
    let upright = clamp01((line[1] / yz - COS_NONE) / (COS_FULL - COS_NONE));
    let facing = clamp01((yz / len - 0.5) / 0.3);
    m::atan2(line[2], line[1]) * upright * facing
}

struct Options {
    torso: bool,
    head: bool,
    arms: bool,
    legs: bool,
    lean: bool,
    min_visibility: f64,
    amount: f64,
}

/// What the solver reads and moves: the avatar's root and its normalized bones.
struct Rig<'a> {
    three: &'a mut Three,
    root: u32,
    bones: &'a std::collections::HashMap<&'static str, u32>,
    touched: Vec<u32>,
}

impl Rig<'_> {
    fn bone(&self, name: &str) -> Option<u32> {
        self.bones.get(name).copied()
    }

    fn touch(&mut self, b: u32) {
        if !self.touched.contains(&b) {
            self.touched.push(b);
        }
    }

    /// `worldRel(o, root)`: a bone's rotation relative to the avatar's root.
    fn world_rel(&mut self, o: u32) -> Quat {
        let mut mw = std::mem::take(&mut self.three.avatars.matrices);
        let ow = mw.world_quat(self.three, o);
        let rw = mw.world_quat(self.three, self.root);
        self.three.avatars.matrices = mw;
        math::quat_multiply(math::quat_invert(rw), ow)
    }

    fn quat(&self, b: u32) -> Quat {
        self.three.get(b).map_or(IDENTITY, latch_core::three::Item::quat)
    }

    fn set_quat(&mut self, b: u32, q: Quat) {
        if let Some(item) = self.three.get_mut(b) {
            item.set_nums("quaternion", &q);
        }
    }

    /// `setChain`: a chain of bones (each resting at identity) turned so the last one's frame is
    /// `target`, shared equally.
    fn set_chain(&mut self, chain: &[u32], target: Quat, amount: f64) {
        let Some(&first) = chain.first() else { return };
        let Some(parent) = self.three.parent(first) else { return };
        let parent_w = self.world_rel(parent);
        let delta = math::quat_multiply(math::quat_invert(parent_w), target);
        let share = quat_slerp(IDENTITY, delta, 1.0 / chain.len() as f64);
        for &b in chain {
            let q = quat_slerp(self.quat(b), share, amount);
            self.set_quat(b, q);
            self.touch(b);
        }
    }

    /// `aim`: `bone` turned so the direction to `child` (at rest) lies along `dir`.
    fn aim(&mut self, bone: Option<u32>, child: Option<u32>, dir: V3, amount: f64) {
        let (Some(bone), Some(child)) = (bone, child) else { return };
        let Some(parent) = self.three.parent(bone) else { return };
        if math::length_sq(dir) < 1e-10 {
            return;
        }
        let rest = self.three.get(child).map_or([0.0; 3], |i| i.vec_num("position"));
        if math::length_sq(rest) < 1e-10 {
            return;
        }
        let local = apply_quat(math::normalize(dir), math::quat_invert(self.world_rel(parent)));
        let q = from_unit_vectors(math::normalize(rest), local);
        let q = quat_slerp(self.quat(bone), q, amount);
        self.set_quat(bone, q);
        self.touch(bone);
    }
}

/// `solvePose`: the avatar's normalized bones posed from world landmarks; the bones it moved.
fn solve_pose(rig: &mut Rig<'_>, lms: &[Value], mirror: bool, o: &Options) {
    if lms.len() < 33 {
        return;
    }
    let (mut p, v) = to_avatar_space(lms, mirror);
    let seen = |ids: &[usize]| ids.iter().all(|&i| v[i] >= o.min_visibility);
    let amount = js_min(1.0, js_max(0.0, o.amount));
    let shoulders_seen = seen(&[lm::LEFT_SHOULDER, lm::RIGHT_SHOULDER]);
    let hips_seen = seen(&[lm::LEFT_HIP, lm::RIGHT_HIP]);
    let mid = |p: &[V3], a: usize, b: usize| scale(add(p[a], p[b]), 0.5);
    if !o.lean {
        let r = if shoulders_seen && hips_seen {
            Some(sub(mid(&p, lm::LEFT_SHOULDER, lm::RIGHT_SHOULDER), mid(&p, lm::LEFT_HIP, lm::RIGHT_HIP)))
        } else if shoulders_seen && seen(&[lm::LEFT_EAR, lm::RIGHT_EAR]) {
            Some(sub(mid(&p, lm::LEFT_EAR, lm::RIGHT_EAR), mid(&p, lm::LEFT_SHOULDER, lm::RIGHT_SHOULDER)))
        } else {
            None
        };
        let angle = r.map_or(0.0, lean_correction);
        if angle != 0.0 {
            let upright = axis_angle([1.0, 0.0, 0.0], -angle);
            for q in &mut p {
                *q = apply_quat(*q, upright);
            }
        }
    }
    let up = if shoulders_seen && hips_seen {
        sub(mid(&p, lm::LEFT_SHOULDER, lm::RIGHT_SHOULDER), mid(&p, lm::LEFT_HIP, lm::RIGHT_HIP))
    } else {
        [0.0, 1.0, 0.0]
    };
    let chest_frame = if shoulders_seen { frame(sub(p[lm::LEFT_SHOULDER], p[lm::RIGHT_SHOULDER]), up) } else { None };
    if o.torso
        && let Some(chest) = chest_frame
    {
        let hips_frame =
            if hips_seen { frame(sub(p[lm::LEFT_HIP], p[lm::RIGHT_HIP]), up) } else { None }.unwrap_or(chest);
        if let Some(h) = rig.bone("hips") {
            rig.set_chain(&[h], hips_frame, amount);
        }
        let spine: Vec<u32> = ["spine", "chest", "upperChest"].iter().filter_map(|n| rig.bone(n)).collect();
        rig.set_chain(&spine, chest, amount);
    }
    if o.head && seen(&[lm::LEFT_EAR, lm::RIGHT_EAR, lm::NOSE]) {
        let side = sub(p[lm::LEFT_EAR], p[lm::RIGHT_EAR]);
        let forward = sub(p[lm::NOSE], mid(&p, lm::LEFT_EAR, lm::RIGHT_EAR));
        let side_n = math::normalize(side);
        let f = add_scaled(forward, side_n, -dot(forward, side_n));
        if math::length_sq(f) > 1e-10 {
            let head_up = math::cross(math::normalize(f), math::normalize(side));
            if let Some(head_frame) = frame(side, head_up) {
                let chain: Vec<u32> = ["neck", "head"].iter().filter_map(|n| rig.bone(n)).collect();
                rig.set_chain(&chain, head_frame, amount);
            }
        }
    }
    let limb = |rig: &mut Rig<'_>, bone: String, child: String, a: usize, b: usize| {
        if seen(&[a, b]) {
            let (bone, child) = (rig.bone(&bone), rig.bone(&child));
            rig.aim(bone, child, sub(p[b], p[a]), amount);
        }
    };
    for side in ["left", "right"] {
        let l = side == "left";
        let pick = |a: usize, b: usize| if l { a } else { b };
        if o.arms {
            let (s, e, w, i) = (
                pick(lm::LEFT_SHOULDER, lm::RIGHT_SHOULDER),
                pick(lm::LEFT_ELBOW, lm::RIGHT_ELBOW),
                pick(lm::LEFT_WRIST, lm::RIGHT_WRIST),
                pick(lm::LEFT_INDEX, lm::RIGHT_INDEX),
            );
            limb(rig, format!("{side}UpperArm"), format!("{side}LowerArm"), s, e);
            limb(rig, format!("{side}LowerArm"), format!("{side}Hand"), e, w);
            limb(rig, format!("{side}Hand"), format!("{side}MiddleProximal"), w, i);
        }
        if o.legs {
            let (h, k, a, t) = (
                pick(lm::LEFT_HIP, lm::RIGHT_HIP),
                pick(lm::LEFT_KNEE, lm::RIGHT_KNEE),
                pick(lm::LEFT_ANKLE, lm::RIGHT_ANKLE),
                pick(lm::LEFT_FOOT_INDEX, lm::RIGHT_FOOT_INDEX),
            );
            limb(rig, format!("{side}UpperLeg"), format!("{side}LowerLeg"), h, k);
            limb(rig, format!("{side}LowerLeg"), format!("{side}Foot"), k, a);
            limb(rig, format!("{side}Foot"), format!("{side}Toes"), a, t);
        }
    }
}

/// `PoseState`: the avatar, and its own smoothed pose per bone it moved, in the order moved.
struct St {
    root: u32,
    pose: Vec<(u32, Quat)>,
}

#[derive(Default)]
pub struct AvatarPose {
    st: Option<St>,
}

impl AvatarPose {
    /// `poseStates.delete`: the bones it posed back to rest (normalized bones rest at identity).
    fn drop_state(&mut self, three: &mut Three, node: &str) {
        if self.st.take().is_some() {
            three.release_adder(node);
        }
    }
}

impl Node for AvatarPose {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let node = ctx.node_id.to_owned();
        let obj = ctx.input("object").clone();
        let mut out: Outputs = latch_core::outputs([
            ("object", if obj.is_nullish() { Value::Null } else { obj.clone() }),
            ("detected", Value::Bool(false)),
        ]);
        let dt = js_min(0.1, js_max(0.0, ctx.delta_time));
        let smoothing = js_min(0.99, js_max(0.0, ctx.num("smoothing", 0.5)));
        let amount = 1.0 - js_pow(smoothing, dt * 60.0);
        let lms: Option<Vec<Value>> = match ctx.input("worldLandmarks") {
            Value::Array(a) if a.len() >= 33 => Some((**a).clone()),
            _ => None,
        };
        let mirror = ctx.bool("mirror", true);
        let o = Options {
            torso: ctx.bool("torso", true),
            head: ctx.bool("head", true),
            arms: ctx.bool("arms", true),
            legs: ctx.bool("legs", true),
            lean: ctx.bool("lean", false),
            min_visibility: js_min(1.0, js_max(0.0, ctx.num("minVisibility", 0.5))),
            amount,
        };
        let three = ctx.shared::<Three>();
        if !obj.truthy() {
            self.drop_state(three, &node); // unwired: back to rest
            return Ok(out);
        }
        let Some(root) = id_of(&obj).filter(|&r| three.avatars.of(&handle(r)).is_some()) else {
            self.drop_state(three, &node);
            out.insert(
                "_error".into(),
                Value::Str("Wire an Avatar into Avatar (a plain 3D model has no skeleton to pose)".into()),
            );
            return Ok(out);
        };
        if self.st.as_ref().is_some_and(|s| s.root != root) {
            self.drop_state(three, &node);
        }
        let st = self.st.get_or_insert_with(|| St { root, pose: Vec::new() });
        // Start from its own pose, not from what the nodes after it added last frame.
        for &(b, q) in &st.pose {
            if let Some(item) = three.get_mut(b) {
                item.set_nums("quaternion", &q);
            }
        }
        if let Some(lms) = lms {
            let bones = three.avatars.of(&handle(root)).expect("checked above").vrm.humanoid.normalized.clone();
            let mut rig = Rig { three, root, bones: &bones, touched: Vec::new() };
            solve_pose(&mut rig, &lms, mirror, &o);
            let moved = std::mem::take(&mut rig.touched);
            for b in moved {
                let q = three.get(b).map_or(IDENTITY, latch_core::three::Item::quat);
                match st.pose.iter_mut().find(|(x, _)| *x == b) {
                    Some(e) => e.1 = q,
                    None => st.pose.push((b, q)),
                }
            }
            out.insert("detected".into(), Value::Bool(true));
        } else {
            // Nobody in view: ease what it moved back to rest, then let go.
            st.pose.retain_mut(|(b, q)| {
                *q = quat_slerp(*q, IDENTITY, amount);
                let item = three.get_mut(*b);
                if angle_to(*q, IDENTITY) < 1e-3 {
                    if let Some(item) = item {
                        item.set_nums("quaternion", &IDENTITY);
                    }
                    return false;
                }
                if let Some(item) = item {
                    item.set_nums("quaternion", q);
                }
                true
            });
        }
        // What `release` puts back: every bone it posed, at rest.
        let arms = st.pose.iter().map(|&(b, _)| (b, IDENTITY)).collect();
        three.avatars.releases.insert(node, Release { root, arms, positions: Vec::new(), written: Vec::new() });
        Ok(out)
    }
}

// three's maths on V8's sin, cos, acos and pow, here on libm's.
pub const NODES: &[Ported] = &[Ported::new::<AvatarPose>("avatar-pose")
    .parity(Parity::Relative(1e-12))
    .changes_input("object")
    .faked_tests("they drive a hand-made avatar")];
