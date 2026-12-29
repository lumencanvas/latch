//! `mediapipe-face` (registry/ai/mediapipe-face/node.ts): Face Mesh. The host's MediaPipe face
//! landmarker looks at the `<video>` on its input ([`Net::mp_detect_face`], which loads the model
//! in the frame that first looks), and the node hands on the face's landmarks, its blendshapes by
//! name, the head's rotation from its matrix, the box around it and five expressions. What it last
//! found is the AI module's (`nodeCache`), held while it's off.
//!
//! [`Net::mp_detect_face`]: latch_core::net::Net::mp_detect_face

use super::mediapipe::look;
use super::mediapipe_audio::AiModule;
use super::mediapipe_pose::landmarks_value;
use latch_core::net::{FaceResult, MpLandmark};
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, to_number};
use latch_value::{Map, Value, math};

/// The expressions handed on, in the order set, all 0 until a face is seen.
const EXPRESSIONS: [&str; 5] = ["mouthOpen", "eyeBlinkLeft", "eyeBlinkRight", "browRaise", "smile"];

/// `extractHeadRotation(matrix)`: pitch, yaw and roll in degrees from a face's transformation
/// matrix (4 × 4, column-major), Euler angles in YXZ order; zeros for anything that isn't a finite
/// 4 × 4 matrix.
pub fn head_rotation(matrix: &[f64]) -> [f64; 3] {
    if matrix.len() < 16 {
        return [0.0; 3];
    }
    let m = |row: usize, col: usize| matrix[col * 4 + row];
    let deg = 180.0 / std::f64::consts::PI;
    let pitch = math::asin(js_min(1.0, js_max(-1.0, -m(1, 2)))) * deg;
    let yaw = math::atan2(m(0, 2), m(2, 2)) * deg;
    let roll = math::atan2(m(1, 0), m(1, 1)) * deg;
    if [pitch, yaw, roll].iter().all(|v| v.is_finite()) { [pitch, yaw, roll] } else { [0.0; 3] }
}

/// `calculateFaceBox(landmarks)`: the box around them, 0–1 of the image.
fn face_box(landmarks: &[MpLandmark]) -> Value {
    let (mut min_x, mut min_y) = (f64::INFINITY, f64::INFINITY);
    let (mut max_x, mut max_y) = (f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in landmarks {
        min_x = js_min(min_x, p.x);
        min_y = js_min(min_y, p.y);
        max_x = js_max(max_x, p.x);
        max_y = js_max(max_y, p.y);
    }
    let [x, y, w, h] = if landmarks.is_empty() { [0.0; 4] } else { [min_x, min_y, max_x - min_x, max_y - min_y] };
    object([("x", x), ("y", y), ("width", w), ("height", h)])
}

fn object<const N: usize>(fields: [(&str, f64); N]) -> Value {
    Value::object(fields.into_iter().map(|(k, v)| (k.to_owned(), Value::Num(v))).collect())
}

/// JavaScript's `a || b` for a number that may be missing.
fn or(a: Option<f64>, b: f64) -> f64 {
    match a {
        Some(x) if x != 0.0 && !x.is_nan() => x,
        _ => b,
    }
}

/// What the node shows: the face's landmarks, blendshapes, head rotation (as an object and as
/// three numbers), box and expressions.
struct Shown {
    landmarks: Value,
    blendshapes: Value,
    head: Value,
    angles: [f64; 3],
    face_box: Value,
    expressions: [f64; 5],
}

impl Shown {
    /// No face: these held values, the numbers 0.
    fn nobody(landmarks: Value, blendshapes: Value, head: Value, face_box: Value) -> Shown {
        Shown { landmarks, blendshapes, head, angles: [0.0; 3], face_box, expressions: [0.0; 5] }
    }

    fn none() -> Shown {
        Shown::nobody(Value::array(Vec::new()), Value::object(Map::new()), Value::Null, Value::Null)
    }
}

/// The outputs every path sets, in the executor's order.
fn outputs(shown: Shown, detected: bool, loading: bool) -> Outputs {
    let mut out = Outputs::new();
    out.insert("landmarks".into(), shown.landmarks);
    out.insert("blendshapes".into(), shown.blendshapes);
    out.insert("headRotation".into(), shown.head);
    for (name, v) in ["pitch", "yaw", "roll"].into_iter().zip(shown.angles) {
        out.insert(name.into(), Value::Num(v));
    }
    out.insert("faceBox".into(), shown.face_box);
    for (name, v) in EXPRESSIONS.into_iter().zip(shown.expressions) {
        out.insert(name.into(), Value::Num(v));
    }
    out.insert("detected".into(), Value::Bool(detected));
    out.insert("loading".into(), Value::Bool(loading));
    out
}

#[derive(Default)]
pub struct MediapipeFace;

impl Node for MediapipeFace {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let video = ctx.input("video").clone();
        let enabled = ctx.control_or("enabled", Value::Bool(true));
        let id = ctx.node_id.to_owned();
        let total = ctx.total_time;
        let key = |name: &str| format!("{id}:{name}");

        if !enabled.truthy() || !video.truthy() {
            let loading = ctx.net().is_some_and(|n| n.mp_loading("face"));
            let ai = ctx.shared::<AiModule>();
            let cached = |name: &str, or: Value| ai.cached(&key(name)).cloned().unwrap_or(or);
            let shown = Shown::nobody(
                cached("landmarks", Value::array(Vec::new())),
                cached("blendshapes", Value::object(Map::new())),
                cached("headRotation", Value::Null),
                cached("faceBox", Value::Null),
            );
            return Ok(outputs(shown, false, loading));
        }

        let looked = match ctx.net() {
            None => Err("MediaPipe isn't in this build".into()),
            Some(net) => match look(net, "face", total * 1000.0, |n, t| n.mp_detect_face(&video, t)) {
                Some(looked) => looked,
                None => return Ok(outputs(Shown::none(), false, true)),
            },
        };
        let ai = ctx.shared::<AiModule>();
        let result: FaceResult = match looked {
            Ok(Some(r)) if !r.landmarks.is_empty() => r,
            Ok(_) => {
                ai.clear_cached(&id, &["landmarks", "blendshapes", "headRotation", "faceBox"]);
                return Ok(outputs(Shown::none(), false, false));
            }
            Err(message) => {
                // The executor's `catch`: the landmarks last found, nothing else, and why.
                let landmarks = ai.cached(&key("landmarks")).cloned().unwrap_or_else(|| Value::array(Vec::new()));
                let mut out = outputs(
                    Shown::nobody(landmarks, Value::object(Map::new()), Value::Null, Value::Null),
                    false,
                    false,
                );
                out.insert("_error".into(), Value::from(message));
                return Ok(out);
            }
        };

        let landmarks = &result.landmarks[0];
        // `extractBlendshapeValues(faceBlendshapes[0].categories)`: each score by its name.
        let mut shapes = Map::new();
        for c in result.blendshapes.first().into_iter().flatten() {
            shapes.insert(c.name.clone(), Value::Num(c.score));
        }
        let shape = |name: &str| shapes.get(name).map(to_number);
        let angles = result.matrices.first().map_or([0.0; 3], |m| head_rotation(m));
        let expressions = [
            or(shape("jawOpen"), or(shape("mouthOpen"), 0.0)),
            or(shape("eyeBlinkLeft"), 0.0),
            or(shape("eyeBlinkRight"), 0.0),
            (or(shape("browInnerUp"), 0.0) + or(shape("browOuterUpLeft"), 0.0) + or(shape("browOuterUpRight"), 0.0))
                / 3.0,
            (or(shape("mouthSmileLeft"), 0.0) + or(shape("mouthSmileRight"), 0.0)) / 2.0,
        ];
        let head = object([("pitch", angles[0]), ("yaw", angles[1]), ("roll", angles[2])]);
        let (landmarks, blendshapes, face_box) =
            (landmarks_value(landmarks), Value::object(shapes), face_box(landmarks));
        ai.set_cached(key("landmarks"), landmarks.clone());
        ai.set_cached(key("blendshapes"), blendshapes.clone());
        ai.set_cached(key("headRotation"), head.clone());
        ai.set_cached(key("faceBox"), face_box.clone());
        Ok(outputs(Shown { landmarks, blendshapes, head, angles, face_box, expressions }, true, false))
    }
}

/// The head's angles come through `asin` and `atan2`, whose last bits differ from V8's.
pub const NODES: &[Ported] = &[Ported::new::<MediapipeFace>("mediapipe-face")
    .parity(Parity::Ulps(4))
    .faked_tests("they mock the MediaPipe service")];

#[cfg(test)]
mod tests {
    use super::head_rotation;

    #[test]
    fn a_head_turned_about_one_axis_reads_as_that_angle() {
        // About y by 30°: yaw; the identity: nothing; too short or not finite: zeros.
        let (s, c) = (0.5, 3f64.sqrt() / 2.0);
        let yaw = [c, 0.0, -s, 0.0, 0.0, 1.0, 0.0, 0.0, s, 0.0, c, 0.0, 0.0, 0.0, 0.0, 1.0];
        let [p, y, r] = head_rotation(&yaw);
        assert!(p.abs() < 1e-12 && (y - 30.0).abs() < 1e-9 && r.abs() < 1e-12, "{p} {y} {r}");
        let id = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
        assert_eq!(head_rotation(&id), [0.0, 0.0, 0.0]);
        assert_eq!(head_rotation(&id[..15]), [0.0; 3]);
        let mut bad = id;
        bad[10] = f64::NAN;
        assert_eq!(head_rotation(&bad), [0.0; 3]);
    }
}
