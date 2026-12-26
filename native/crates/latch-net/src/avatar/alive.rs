//! Alive (`avatar-presence`, registry/characters/avatar-presence/node.ts): an avatar that looks
//! present through `@hackbuild/presence` ([`super::presence`]). Arms come down from the T pose,
//! the chest breathes, the eyes and head turn toward the Look point with the look-aways people
//! make, it blinks, and its face rests at a slight smile or eases into a mood. Breath and gaze go
//! on top of the pose through the shared pose layer, so nothing piles up.
//!
//! Bones' world matrices go through the avatar's copy of three's matrix cache
//! ([`latch_core::three::vrm::Matrices`]): three-vrm reads what these calls leave there.

use super::presence::{BreathFrame, Face, Gaze, GazeMode, seeded_rng};
use latch_core::registry::{Parity, Ported};
use latch_core::three::math::{self, Quat, V3};
use latch_core::three::pick::{apply_m4, invert};
use latch_core::three::vrm::{Matrices, Release};
use latch_core::three::{Three, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::math::{cos, sin};
use latch_value::number::{js_max, js_min, number_to_string};
use std::f64::consts::PI;

const ARMS: [&str; 4] = ["leftUpperArm", "rightUpperArm", "leftLowerArm", "rightLowerArm"];

/// `RELAXED`: each arm's turn about the body's forward axis, radians.
fn relaxed(name: &str) -> Option<f64> {
    match name {
        "leftUpperArm" => Some(-1.18),
        "rightUpperArm" => Some(1.18),
        "leftLowerArm" => Some(-0.08),
        "rightLowerArm" => Some(0.08),
        _ => None,
    }
}

/// `GazeRig`.
struct GazeRig {
    head: u32,
    neck: Option<u32>,
    left_eye: Option<u32>,
    right_eye: Option<u32>,
}

struct Arms {
    bones: Vec<u32>,
    /// The rest stance, as its `Float32Array` holds it.
    down: Vec<Quat>,
    rest: Vec<Quat>,
}

/// `AliveState`.
struct Rig {
    /// The avatar's root.
    root: u32,
    gaze: Gaze,
    breath: super::presence::Breath,
    face: Face,
    written: Vec<String>,
    rig: Option<GazeRig>,
    chest: Option<u32>,
    arms: Option<Arms>,
    arms_down: bool,
    additive: Vec<u32>,
    mood: String,
}

#[derive(Default)]
pub struct Alive {
    rig: Option<Rig>,
}

fn quat(three: &Three, id: u32) -> Quat {
    three.get(id).map_or([f64::NAN; 4], |i| i.quat())
}

fn set_quat(three: &mut Three, id: u32, q: Quat) {
    if let Some(item) = three.get_mut(id) {
        item.set_nums("quaternion", &q);
    }
}

/// `setFromAxisAngle(axis, angle)`.
fn axis_angle(axis: V3, angle: f64) -> Quat {
    let half = angle / 2.0;
    let s = sin(half);
    [axis[0] * s, axis[1] * s, axis[2] * s, cos(half)]
}

/// `Vector3.applyQuaternion(q)`.
fn apply_quat(v: V3, q: Quat) -> V3 {
    let [vx, vy, vz] = v;
    let [qx, qy, qz, qw] = q;
    let tx = 2.0 * (qy * vz - qz * vy);
    let ty = 2.0 * (qz * vx - qx * vz);
    let tz = 2.0 * (qx * vy - qy * vx);
    [vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx]
}

/// `getWorldQuaternion`: the world matrix refreshed up the chain, then its rotation.
fn world_quat(mw: &mut Matrices, three: &Three, id: u32) -> Quat {
    mw.update_world_matrix(three, id, true, false);
    math::decompose(&mw.world(id)).1
}

/// `yawPitchQuat(yaw, pitch)`: pitch up is a turn about -X.
fn yaw_pitch_quat(yaw: f64, pitch: f64) -> Quat {
    math::quat_multiply(axis_angle([0.0, 1.0, 0.0], yaw), axis_angle([1.0, 0.0, 0.0], -pitch))
}

/// `Math.fround` of each of a quaternion's numbers.
fn f32_quat(q: Quat) -> Quat {
    q.map(|x| f64::from(x as f32))
}

/// `restStanceFromThree(bones, names, root)`'s first frame.
fn rest_stance(three: &Three, mw: &mut Matrices, bones: &[u32], names: &[&str], root: u32) -> Vec<Quat> {
    let frame = world_quat(mw, three, root);
    let fwd = apply_quat([0.0, 0.0, 1.0], frame);
    let mut out = Vec::with_capacity(bones.len());
    for (i, &b) in bones.iter().enumerate() {
        let mut q = quat(three, b);
        if let Some(a) = relaxed(names[i]) {
            let parent_q = match three.parent(b) {
                Some(p) => world_quat(mw, three, p),
                None => [0.0, 0.0, 0.0, 1.0],
            };
            let d = axis_angle(fwd, a);
            let turn = math::quat_multiply(math::quat_multiply(math::quat_invert(parent_q), d), parent_q);
            q = math::quat_multiply(turn, q);
        }
        out.push(f32_quat(q));
    }
    out
}

/// `setup(lib, avatar, seed)`.
fn setup(three: &mut Three, root: u32, seed: &str) -> Option<Rig> {
    let bones = three.avatars.of(&latch_core::three::handle(root))?.vrm.humanoid.normalized.clone();
    let b = |n: &str| bones.get(n).copied();
    let present: Vec<&str> = ARMS.iter().copied().filter(|n| b(n).is_some()).collect();
    let arm_bones: Vec<u32> = present.iter().filter_map(|n| b(n)).collect();
    let arms = if arm_bones.is_empty() {
        None
    } else {
        let mut mw = std::mem::take(&mut three.avatars.matrices);
        let down = rest_stance(three, &mut mw, &arm_bones, &present, root);
        three.avatars.matrices = mw;
        let rest = arm_bones.iter().map(|&x| quat(three, x)).collect();
        Some(Arms { bones: arm_bones, down, rest })
    };
    let chest = b("chest").or_else(|| b("spine"));
    let rig = b("head").map(|head| GazeRig { head, neck: b("neck"), left_eye: b("leftEye"), right_eye: b("rightEye") });
    let additive =
        [rig.as_ref().and_then(|r| r.neck), rig.as_ref().map(|r| r.head), chest].into_iter().flatten().collect();
    Some(Rig {
        root,
        gaze: Gaze::new(seeded_rng(&format!("gaze:{seed}"))),
        breath: super::presence::Breath::new(seeded_rng(&format!("breath:{seed}"))),
        face: Face::default(),
        written: Vec::new(),
        rig,
        chest,
        arms,
        arms_down: false,
        additive,
        mood: String::new(),
    })
}

/// `applyGaze(g, rig)` with no rest frames (Alive gives none): neck and head share the head's
/// turn, the eyes turn inside 12° by 8°.
fn apply_gaze(three: &mut Three, g: &super::presence::GazeFrame, rig: &GazeRig) {
    let share = if rig.neck.is_some() { 0.35 } else { 0.0 };
    if let Some(neck) = rig.neck {
        let q = math::quat_multiply(yaw_pitch_quat(g.head_yaw * share, g.head_pitch * share), quat(three, neck));
        set_quat(three, neck, q);
    }
    let q = math::quat_multiply(
        yaw_pitch_quat(g.head_yaw * (1.0 - share), g.head_pitch * (1.0 - share)),
        quat(three, rig.head),
    );
    set_quat(three, rig.head, q);
    let (ly, lp) = ((12.0 * PI) / 180.0, (8.0 * PI) / 180.0);
    let ey = js_max(-ly, js_min(ly, g.eye_yaw));
    let ep = js_max(-lp, js_min(lp, g.eye_pitch));
    for eye in [rig.left_eye, rig.right_eye].into_iter().flatten() {
        set_quat(three, eye, yaw_pitch_quat(ey, ep));
    }
}

impl Alive {
    /// `aliveStates.delete(nodeId)`.
    fn drop_rig(&mut self, three: &mut Three, node: &str) {
        if self.rig.take().is_some() {
            three.release_adder(node);
        }
    }
}

impl Node for Alive {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let node = ctx.node_id.to_owned();
        let obj = ctx.input("object").clone();
        let mut out: Outputs = latch_core::outputs([
            ("object", if obj.is_nullish() { Value::Null } else { obj.clone() }),
            ("blink", Value::Num(0.0)),
            ("breath", Value::Num(0.0)),
            ("averted", Value::Bool(false)),
        ]);
        if !obj.truthy() {
            self.drop_rig(ctx.shared::<Three>(), &node);
            return Ok(out);
        }
        let root = {
            let three = ctx.shared::<Three>();
            id_of(&obj).filter(|&r| three.avatars.of(&latch_core::three::handle(r)).is_some())
        };
        let Some(root) = root else {
            self.drop_rig(ctx.shared::<Three>(), &node);
            out.insert(
                "_error".into(),
                Value::Str("Wire an Avatar into Avatar (a plain 3D model has no face or skeleton to drive)".into()),
            );
            return Ok(out);
        };
        if self.rig.as_ref().is_none_or(|r| r.root != root) {
            self.drop_rig(ctx.shared::<Three>(), &node);
            self.rig = setup(ctx.shared::<Three>(), root, &node);
        }
        let dt = js_min(0.1, js_max(0.0, ctx.delta_time));
        let arms_down = ctx.bool("armsDown", true);
        let breathe = ctx.bool("breathe", true);
        let mode = ctx.str("mode", "listen");
        let look_at = [ctx.num("lookX", 0.0), ctx.num("lookY", 1.4), ctx.num("lookZ", 2.0)];
        let look = ctx.bool("look", true);
        let blink = ctx.bool("blink", true);
        let mood = ctx.str("mood", "neutral").trim().to_lowercase();
        let mood = if mood.is_empty() { "neutral".to_owned() } else { mood };
        let amount = js_min(1.0, js_max(0.0, ctx.num("amount", 0.7)));
        let three = ctx.shared::<Three>();
        let Some(st) = self.rig.as_mut() else { return Ok(out) };

        if let Some(arms) = &st.arms {
            if arms_down {
                for (i, &b) in arms.bones.iter().enumerate() {
                    set_quat(three, b, arms.down[i]);
                }
            } else if st.arms_down {
                for (i, &b) in arms.bones.iter().enumerate() {
                    set_quat(three, b, arms.rest[i]);
                }
            }
        }
        st.arms_down = arms_down;

        three.pose_begin(&node, &st.additive);
        let breath: BreathFrame = st.breath.update(dt);
        if breathe && let Some(chest) = st.chest {
            let q = math::quat_multiply(axis_angle([1.0, 0.0, 0.0], -breath.chest_pitch), quat(three, chest));
            set_quat(three, chest, q);
        }
        st.gaze.set_mode(match mode.as_str() {
            "talk" => GazeMode::Talk,
            "think" => GazeMode::Think,
            _ => GazeMode::Listen,
        });
        st.gaze.set_target(look_at);
        let eye = match &st.rig {
            Some(rig) => {
                let mut mw = std::mem::take(&mut three.avatars.matrices);
                let head = mw.world_position(three, rig.head);
                mw.update_world_matrix(three, st.root, true, false);
                let local = apply_m4(head, &invert(&mw.world(st.root)));
                three.avatars.matrices = mw;
                local
            }
            None => [0.0, 1.5, 0.0],
        };
        let g = st.gaze.update(dt, eye, 0.0);
        if look && let Some(rig) = &st.rig {
            apply_gaze(three, &g, rig);
        }
        three.pose_end(&st.additive);

        // The face writes through the avatar's expressions, keeping the names it wrote.
        let root = st.root;
        let written = &mut st.written;
        let mut writes: Vec<(String, f64)> = Vec::new();
        let mut sink = |name: &str, w: f64| writes.push((name.to_owned(), w));
        st.face.set_blink(blink, &mut sink);
        st.face.lid(g.blink);
        let mood_key = format!("{mood}|{}", number_to_string(amount));
        if mood_key != st.mood {
            st.face.set(if mood == "neutral" { None } else { Some(&mood) }, amount);
            st.mood = mood_key;
        }
        st.face.update(dt, None, &mut sink);
        let manager = three.avatars.of(&latch_core::three::handle(root)).and_then(|a| a.vrm.expressions.as_mut());
        if let Some(m) = manager {
            for (name, w) in &writes {
                m.set_value(name, js_max(0.0, js_min(1.0, *w)));
            }
        }
        for (name, _) in writes {
            if !written.contains(&name) {
                written.push(name);
            }
        }
        let arms = match (&st.arms, st.arms_down) {
            (Some(a), true) => a.bones.iter().copied().zip(a.rest.iter().copied()).collect(),
            _ => Vec::new(),
        };
        three.avatars.releases.insert(node, Release { root, arms, positions: Vec::new(), written: st.written.clone() });

        out.insert("blink".into(), Value::Num(if blink { g.blink } else { 0.0 }));
        out.insert("breath".into(), Value::Num(breath.fill));
        out.insert("averted".into(), Value::Bool(g.averted));
        Ok(out)
    }
}

// `@hackbuild/presence` runs on V8's `Math`, these on libm: a cosine's last bit can differ, and a
// breath's `0.5 - 0.5 cos` keeps the difference.
pub const NODES: &[Ported] = &[Ported::new::<Alive>("avatar-presence")
    .parity(Parity::Relative(1e-12))
    .faked_tests("they drive a hand-made avatar")
    .changes_input("object")];
