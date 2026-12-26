//! `registry/characters/live2d/drive.ts`: what the Live2D node's inputs mean to a Cubism model.
//! Face Mesh's head turn and blendshapes as the standard parameters every model made from Live2D's
//! template has (ParamAngleX, ParamEyeLOpen, ParamMouthOpenY…), Pose's landmarks as the arms of the
//! rigs LATCH knows, and expression and motion names as the model's own.

use crate::avatar::face::mirror_shapes;
use latch_value::math;
use latch_value::number::{js_hypot, js_max, js_min, js_trim};
use latch_value::{Value, jsstr};
use std::collections::HashSet;

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    js_min(hi, js_max(lo, v))
}

/// `typeof v === 'number' && Number.isFinite(v) ? v : 0`.
fn num(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Num(n)) if n.is_finite() => *n,
        _ => 0.0,
    }
}

/// `x || 0`: NaN and both zeros are 0.
fn or_zero(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() { 0.0 } else { x }
}

/// Parameter values by id, in the order first set: a JavaScript object's own keys (none of these
/// ids is an array index), set again in place.
pub type Params = Vec<(String, f64)>;

fn set(out: &mut Params, id: &str, v: f64) {
    match out.iter_mut().find(|(k, _)| k == id) {
        Some(e) => e.1 = v,
        None => out.push((id.to_owned(), v)),
    }
}

/// `Object.entries(v)` of an object-like input: an object's own keys, an array's or a typed
/// array's indices.
pub fn entries(v: &Value) -> Vec<(String, Value)> {
    match v {
        Value::Object(o) => o.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        Value::Array(a) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        Value::Bytes(b) => b.iter().enumerate().map(|(i, v)| (i.to_string(), Value::Num(f64::from(*v)))).collect(),
        Value::F32(f) => f.iter().enumerate().map(|(i, v)| (i.to_string(), Value::Num(f64::from(*v)))).collect(),
        _ => Vec::new(),
    }
}

/// `v && typeof v === 'object'`: what the node takes as an object.
pub fn is_object(v: &Value) -> bool {
    matches!(v, Value::Object(_) | Value::Array(_) | Value::Bytes(_) | Value::F32(_))
}

fn get<'a>(shapes: &'a [(String, Value)], name: &str) -> Option<&'a Value> {
    shapes.iter().find(|(k, _)| k == name).map(|(_, v)| v)
}

/// `faceParams(shapes, rot, mirror)`: the head and face as parameter values. `shapes` is the
/// blendshapes' entries (None: no face); `rot` the head rotation's object, if any.
pub fn face_params(shapes: Option<&[(String, Value)]>, rot: Option<&Value>, mirror: bool) -> Params {
    let mut out = Params::new();
    if let Some(rot) = rot {
        let field = |k: &str| match rot {
            Value::Object(o) => o.get(k),
            _ => None,
        };
        let s = if mirror { -1.0 } else { 1.0 };
        let x = clamp(s * num(field("yaw")), -30.0, 30.0);
        set(&mut out, "ParamAngleX", x);
        set(&mut out, "ParamAngleY", clamp(-num(field("pitch")), -30.0, 30.0));
        set(&mut out, "ParamAngleZ", clamp(-s * num(field("roll")), -30.0, 30.0));
        set(&mut out, "ParamBodyAngleX", clamp(x / 3.0, -10.0, 10.0));
    }
    if let Some(shapes) = shapes {
        let mirrored;
        let f = if mirror {
            mirrored = mirror_shapes(shapes);
            &mirrored[..]
        } else {
            shapes
        };
        let g = |name: &str| clamp(num(get(f, name)), 0.0, 1.0);
        set(&mut out, "ParamEyeLOpen", clamp(1.0 - g("eyeBlinkLeft") * 1.2, 0.0, 1.0));
        set(&mut out, "ParamEyeROpen", clamp(1.0 - g("eyeBlinkRight") * 1.2, 0.0, 1.0));
        set(&mut out, "ParamEyeLSmile", g("eyeSquintLeft"));
        set(&mut out, "ParamEyeRSmile", g("eyeSquintRight"));
        set(
            &mut out,
            "ParamBrowLY",
            clamp((g("browInnerUp") + g("browOuterUpLeft")) / 2.0 - g("browDownLeft"), -1.0, 1.0),
        );
        set(
            &mut out,
            "ParamBrowRY",
            clamp((g("browInnerUp") + g("browOuterUpRight")) / 2.0 - g("browDownRight"), -1.0, 1.0),
        );
        set(&mut out, "ParamMouthOpenY", clamp(g("jawOpen") * 1.3, 0.0, 1.0));
        let smile = (g("mouthSmileLeft") + g("mouthSmileRight")) / 2.0;
        let frown = (g("mouthFrownLeft") + g("mouthFrownRight")) / 2.0;
        set(&mut out, "ParamMouthForm", clamp((smile - frown) * 1.5, -1.0, 1.0));
        set(&mut out, "ParamCheek", clamp((g("cheekSquintLeft") + g("cheekSquintRight")) / 2.0, 0.0, 1.0));
    }
    out
}

/// `eyesTracked(shapes)`: whether the eyes are tracked (then the model's own blinking stays off).
pub fn eyes_tracked(shapes: Option<&[(String, Value)]>, is_array: bool) -> bool {
    // `'eyeBlinkLeft' in shapes`: an array's keys are its indices.
    shapes.is_some_and(|s| !is_array && s.iter().any(|(k, _)| k == "eyeBlinkLeft" || k == "eyeBlinkRight"))
}

pub const MAX_PARAMS: usize = 256;

/// `paramValues(v)`: the Params input, an object of parameter ids and values.
pub fn param_values(v: &Value) -> Params {
    if !is_object(v) || matches!(v, Value::Array(_)) {
        return Params::new();
    }
    let mut out = Params::new();
    for (id, value) in entries(v) {
        let Value::Num(n) = value else { continue };
        if !n.is_finite() || id.is_empty() {
            continue;
        }
        out.push((id, n));
        if out.len() >= MAX_PARAMS {
            break;
        }
    }
    out
}

/// `matchName(names, want)`: the same name (ignoring case), else the only one starting so.
pub fn match_name<'a>(names: &'a [String], want: &str) -> Option<&'a str> {
    let w = jsstr::to_lower(js_trim(want));
    if w.is_empty() {
        return None;
    }
    if let Some(exact) = names.iter().find(|n| jsstr::to_lower(n) == w) {
        return Some(exact);
    }
    let mut starts = names.iter().filter(|n| jsstr::to_lower(n).starts_with(&w));
    match (starts.next(), starts.next()) {
        (Some(one), None) => Some(one),
        _ => None,
    }
}

/// `motionNames(groups)`: each motion by name, its group's, numbered from 1 when the group has
/// more than one.
pub fn motion_names(groups: &[(String, u32)]) -> Vec<String> {
    groups
        .iter()
        .flat_map(
            |(name, count)| {
                if *count == 1 { vec![name.clone()] } else { (1..=*count).map(|i| format!("{name} {i}")).collect() }
            },
        )
        .collect()
}

/// `/^(.*?)\s+(\d+)$/.exec(w)`: the name before a number at the end.
fn numbered(w: &str) -> Option<(&str, &str)> {
    let digits = w.len() - w.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    if digits == 0 {
        return None;
    }
    let (head, number) = w.split_at(w.len() - digits);
    let name = head.trim_end_matches(latch_value::number::is_js_space);
    if name.len() == head.len() {
        return None;
    }
    // `.` doesn't match a line terminator.
    if name.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    Some((name, number))
}

/// `findMotion(groups, want)`: "TapBody 2" is that one; a group's name alone ("TapBody", "idle")
/// any of its motions (index `None`).
pub fn find_motion(groups: &[(String, u32)], want: &str) -> Option<(String, Option<u32>)> {
    let w = js_trim(want);
    if w.is_empty() {
        return None;
    }
    if let Some((name, number)) = numbered(w) {
        let lower = jsstr::to_lower(name);
        let g = groups.iter().find(|(n, _)| jsstr::to_lower(n) == lower);
        // `Number(digits) - 1`.
        let i = latch_value::number::string_to_number(number) - 1.0;
        if let Some((n, count)) = g
            && i >= 0.0
            && i < f64::from(*count)
        {
            return Some((n.clone(), Some(i as u32)));
        }
    }
    let names: Vec<String> = groups.iter().map(|(n, _)| n.clone()).collect();
    match_name(&names, w).map(|n| (n.to_owned(), None))
}

/// A joint's furthest value one way, and the angle in degrees it draws there.
#[derive(Clone, Copy)]
struct Reach {
    value: f64,
    angle: f64,
}

#[derive(Clone, Copy)]
struct ArmJoint {
    id: &'static str,
    outward: Reach,
    inward: Reach,
}

struct ArmRig {
    shoulder: ArmJoint,
    elbow: ArmJoint,
    show: &'static str,
    hide: &'static [&'static str],
    raised: (&'static str, &'static [&'static str]),
}

struct Rig {
    left: ArmRig,
    right: ArmRig,
}

const NATORI_SHOULDER_OUT: Reach = Reach { value: 30.0, angle: 45.0 };
const NATORI_SHOULDER_IN: Reach = Reach { value: -30.0, angle: 15.0 };
const NATORI_ELBOW_OUT: Reach = Reach { value: 10.0, angle: 25.0 };
const NATORI_ELBOW_IN: Reach = Reach { value: -40.0, angle: 130.0 };

const fn joint(id: &'static str, outward: Reach, inward: Reach) -> ArmJoint {
    ArmJoint { id, outward, inward }
}

/// `ARM_RIGS`: Natori's arm set A on both sides (drive.ts has the measurements).
const ARM_RIGS: [Rig; 1] = [Rig {
    left: ArmRig {
        shoulder: joint("ParamArmAL01", NATORI_SHOULDER_OUT, NATORI_SHOULDER_IN),
        elbow: joint("ParamArmAL02", NATORI_ELBOW_OUT, NATORI_ELBOW_IN),
        show: "PartArmAL",
        hide: &["PartArmCL", "PartArmDL"],
        raised: ("PartArmDL", &["PartArmAL", "PartArmCL"]),
    },
    right: ArmRig {
        shoulder: joint("ParamArmAR01", NATORI_SHOULDER_OUT, NATORI_SHOULDER_IN),
        elbow: joint("ParamArmAR02", NATORI_ELBOW_OUT, NATORI_ELBOW_IN),
        show: "PartArmAR",
        hide: &["PartArmBR", "PartArmER"],
        raised: ("PartArmBR", &["PartArmAR", "PartArmER"]),
    },
}];

/// `ARM_PARTS`: the arm drawings the rigs show and hide, switched at once (not eased).
pub fn is_arm_part(id: &str) -> bool {
    ARM_RIGS.iter().any(|r| {
        [&r.left, &r.right]
            .iter()
            .any(|a| a.show == id || a.hide.contains(&id) || a.raised.0 == id || a.raised.1.contains(&id))
    })
}

const MIN_VISIBILITY: f64 = 0.5;
const IN_PICTURE: f64 = 0.5;
const RAISED: f64 = 0.25;
const LOWERED: f64 = 0.0;

fn deg() -> f64 {
    180.0 / std::f64::consts::PI
}

type Pt = (f64, f64, Option<f64>);

fn point(lms: &[Value], i: usize) -> Option<Pt> {
    let Some(Value::Object(p)) = lms.get(i) else { return None };
    let (Some(Value::Num(x)), Some(Value::Num(y))) = (p.get("x"), p.get("y")) else { return None };
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    if let Some(Value::Num(v)) = p.get("visibility")
        && *v < MIN_VISIBILITY
    {
        return None;
    }
    let z = match p.get("z") {
        Some(Value::Num(z)) if z.is_finite() => Some(*z),
        _ => None,
    };
    Some((*x, *y, z))
}

struct ArmPose {
    shoulder: f64,
    elbow: f64,
    lift: f64,
}

/// `armPose(lms, shoulder, elbow, wrist, outward)`: one arm as two angles in degrees and how far
/// the hand is above the shoulder.
fn arm_pose(lms: &[Value], shoulder: usize, elbow: usize, wrist: usize, outward: f64) -> Option<ArmPose> {
    let s = point(lms, shoulder)?;
    let e = point(lms, elbow)?;
    let deg = deg();
    let u = [
        (e.0 - s.0) * outward,
        e.1 - s.1,
        match (s.2, e.2) {
            (Some(a), Some(b)) => b - a,
            _ => 0.0,
        },
    ];
    let flat = js_hypot(&[u[0], u[1]]);
    let long = js_hypot(&[u[0], u[1], u[2]]);
    let end_on = flat < IN_PICTURE * long;
    let forward = end_on && u[2] < 0.0;
    let shoulder_angle = if end_on {
        if forward { -math::acos(clamp(u[1] / long, -1.0, 1.0)) * deg } else { 0.0 }
    } else {
        let a = math::atan2(u[0], u[1]) * deg;
        if a < -90.0 { a + 360.0 } else { a }
    };
    let mut elbow_angle = 0.0;
    let mut lift = 0.0;
    if let Some(w) = point(lms, wrist) {
        lift = or_zero((s.1 - w.1) / long);
        let f = [
            (w.0 - e.0) * outward,
            w.1 - e.1,
            match (e.2, w.2) {
                (Some(a), Some(b)) => b - a,
                _ => 0.0,
            },
        ];
        let f_long = js_hypot(&[f[0], f[1], f[2]]);
        let denom = long * f_long;
        let denom = if denom == 0.0 || denom.is_nan() { 1.0 } else { denom };
        let bend = math::acos(clamp((u[0] * f[0] + u[1] * f[1] + u[2] * f[2]) / denom, -1.0, 1.0)) * deg;
        let turn = u[0] * f[1] - u[1] * f[0];
        let sideways = math::sin(15.0 / deg);
        let out = !end_on && turn < -sideways * flat * f_long;
        elbow_angle = or_zero(if out { bend } else { -bend });
    }
    Some(ArmPose { shoulder: shoulder_angle, elbow: elbow_angle, lift })
}

/// `reach(joint, angle)`: a joint's value for an angle, as far as the model draws it.
fn reach(joint: &ArmJoint, angle: f64) -> f64 {
    let r = if angle >= 0.0 { joint.outward } else { joint.inward };
    or_zero(r.value * js_min(1.0, angle.abs() / r.angle))
}

/// `armParams(lms, mirror, has, was)`: the arms as parameter values for the first rig the model
/// has; `was` is what the node gave last time (a raised hand stays raised until it's back below
/// the shoulder).
pub fn arm_params(lms: &Value, mirror: bool, has: &HashSet<String>, was: &Params) -> Params {
    let mut out = Params::new();
    let Value::Array(lms) = lms else { return out };
    if lms.len() < 17 {
        return out;
    }
    let ids = |a: &ArmRig| [a.shoulder.id, a.elbow.id];
    let Some(rig) =
        ARM_RIGS.iter().find(|r| ids(&r.left).iter().chain(ids(&r.right).iter()).all(|id| has.contains(*id)))
    else {
        return out;
    };
    let person_left = arm_pose(lms, 11, 13, 15, 1.0);
    let person_right = arm_pose(lms, 12, 14, 16, -1.0);
    let sides = if mirror {
        [(&rig.right, person_left), (&rig.left, person_right)]
    } else {
        [(&rig.left, person_left), (&rig.right, person_right)]
    };
    for (arm, pose) in sides {
        let Some(pose) = pose else { continue };
        set(&mut out, arm.shoulder.id, reach(&arm.shoulder, pose.shoulder));
        set(&mut out, arm.elbow.id, reach(&arm.elbow, pose.elbow));
        let shown_raised = was.iter().find(|(k, _)| k == arm.raised.0).is_some_and(|(_, v)| *v == 1.0);
        let raised = pose.lift > if shown_raised { LOWERED } else { RAISED };
        let (show, hide) = if raised { arm.raised } else { (arm.show, arm.hide) };
        set(&mut out, show, 1.0);
        for part in hide {
            set(&mut out, part, 0.0);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_motions() {
        let names: Vec<String> = ["Smile", "Smirk", "Sad"].map(String::from).to_vec();
        assert_eq!(match_name(&names, " smile "), Some("Smile"));
        assert_eq!(match_name(&names, "sm"), None);
        assert_eq!(match_name(&names, "SMI"), None);
        assert_eq!(match_name(&names, "smir"), Some("Smirk"));
        assert_eq!(match_name(&names, ""), None);
        let groups = vec![("Idle".to_owned(), 3), ("TapBody".to_owned(), 1), ("None".to_owned(), 0)];
        assert_eq!(motion_names(&groups), ["Idle 1", "Idle 2", "Idle 3", "TapBody"]);
        assert_eq!(find_motion(&groups, "idle  2"), Some(("Idle".into(), Some(1))));
        assert_eq!(find_motion(&groups, "Idle 0"), None);
        assert_eq!(find_motion(&groups, "Idle 4"), None);
        assert_eq!(find_motion(&groups, "tap"), Some(("TapBody".into(), None)));
        assert_eq!(find_motion(&groups, "Idle\n2"), Some(("Idle".into(), Some(1))));
        assert_eq!(find_motion(&groups, "Id\nle 2"), None);
        assert_eq!(numbered("TapBody2"), None);
    }
}
