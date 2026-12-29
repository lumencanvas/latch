//! `mediapipe-hand` (registry/ai/mediapipe-hand/node.ts): Hand Tracking. The host's MediaPipe hand
//! landmarker looks at the `<video>` on its input ([`Net::mp_detect_hands`], which loads the model
//! in the frame that first looks), and the node hands on the chosen hand's landmarks, handedness,
//! a gesture read from them and its fingertips, and every hand found. What it last found is the
//! AI module's (`nodeCache`), held while it's off.
//!
//! [`Net::mp_detect_hands`]: latch_core::net::Net::mp_detect_hands

use super::mediapipe::look;
use super::mediapipe_audio::AiModule;
use super::mediapipe_pose::{landmark_value, landmarks_value};
use latch_core::net::{HandResult, MpCategory, MpLandmark};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_min, js_pow, to_number};
use latch_value::{Map, Value};

/// `HAND_LANDMARKS`: the wrist, each finger's knuckle (MCP) and tip.
const WRIST: usize = 0;
const THUMB_TIP: usize = 4;
const TIPS: [(&str, usize); 5] = [("thumb", 4), ("index", 8), ("middle", 12), ("ring", 16), ("pinky", 20)];
const MCPS: [usize; 4] = [5, 9, 13, 17];

/// `recognizeGesture(landmarks)`: a few gestures from which fingers are out (a tip above its
/// knuckle) and where the thumb is.
pub fn gesture(lm: &[MpLandmark]) -> &'static str {
    if lm.len() < 21 {
        return "unknown";
    }
    let out: Vec<bool> = MCPS.iter().zip(&TIPS[1..]).map(|(&mcp, (_, tip))| lm[*tip].y < lm[mcp].y - 0.05).collect();
    let (thumb, index, wrist) = (lm[THUMB_TIP], lm[8], lm[WRIST]);
    let pinch =
        (js_pow(thumb.x - index.x, 2.0) + js_pow(thumb.y - index.y, 2.0) + js_pow(thumb.z - index.z, 2.0)).sqrt();
    if pinch < 0.05 {
        return "pinch";
    }
    let curled = out.iter().all(|o| !o);
    if thumb.y < wrist.y - 0.1 && curled {
        return "thumbs_up";
    }
    if thumb.y > wrist.y + 0.1 && curled {
        return "thumbs_down";
    }
    match out[..] {
        [true, true, false, false] => "peace",
        [true, false, false, false] => "pointing",
        [true, true, true, true] => "open",
        [false, false, false, false] => "closed",
        _ => "unknown",
    }
}

/// `extractFingerTips(landmarks)`: each fingertip, or all `null` short of a hand.
fn finger_tips(lm: &[MpLandmark]) -> Value {
    let mut m = Map::new();
    for (name, i) in TIPS {
        m.insert(name.into(), if lm.len() < 21 { Value::Null } else { landmark_value(&lm[i]) });
    }
    Value::object(m)
}

/// `list[i]` for JavaScript's number `i`: only a whole index in range finds anything.
fn at<T>(list: &[T], i: f64) -> Option<&T> {
    (i >= 0.0 && i.fract() == 0.0).then(|| list.get(i as usize)).flatten()
}

/// `handedness[i]?.categoryName || ''` and `handedness[i]?.score || 0`.
fn hand_of(c: Option<&MpCategory>) -> (Value, Value) {
    let name = c.map_or("", |c| c.name.as_str());
    let score = c.map_or(0.0, |c| c.score);
    (Value::from(name), Value::Num(if score != 0.0 && !score.is_nan() { score } else { 0.0 }))
}

/// The outputs every path sets, in the executor's order.
fn outputs(shown: [Value; 8], detected: bool, loading: bool) -> Outputs {
    let names = [
        "landmarks",
        "worldLandmarks",
        "handedness",
        "confidence",
        "gestureType",
        "fingerTips",
        "handCount",
        "allHands",
    ];
    let mut out: Outputs = names.into_iter().map(String::from).zip(shown).collect();
    out.insert("detected".into(), Value::Bool(detected));
    out.insert("loading".into(), Value::Bool(loading));
    out
}

fn none() -> Value {
    Value::array(Vec::new())
}

#[derive(Default)]
pub struct MediapipeHand;

impl Node for MediapipeHand {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let video = ctx.input("video").clone();
        let enabled = ctx.control_or("enabled", Value::Bool(true));
        // `(controls.get('handIndex') as number) ?? 0`
        let hand_index = ctx.controls.get("handIndex").filter(|v| !v.is_nullish()).map_or(0.0, to_number);
        let id = ctx.node_id.to_owned();
        let total = ctx.total_time;
        let key = |name: &str| format!("{id}:{name}");
        let held = |ai: &AiModule, name: &str, or: Value| ai.cached(&key(name)).cloned().unwrap_or(or);

        if !enabled.truthy() || !video.truthy() {
            let loading = ctx.net().is_some_and(|n| n.mp_loading("hand"));
            let ai = ctx.shared::<AiModule>();
            let shown = [
                held(ai, "landmarks", none()),
                held(ai, "worldLandmarks", none()),
                held(ai, "handedness", Value::from("")),
                held(ai, "confidence", Value::Num(0.0)),
                held(ai, "gestureType", Value::from("unknown")),
                held(ai, "fingerTips", Value::Null),
                held(ai, "handCount", Value::Num(0.0)),
                held(ai, "allHands", none()),
            ];
            return Ok(outputs(shown, false, loading));
        }

        // Loading, or the `catch`: the landmarks and hands last found, nothing else.
        let holding = |ai: &AiModule| {
            [
                held(ai, "landmarks", none()),
                held(ai, "worldLandmarks", none()),
                Value::from(""),
                Value::Num(0.0),
                Value::from("unknown"),
                Value::Null,
                Value::Num(0.0),
                held(ai, "allHands", none()),
            ]
        };
        let looked = match ctx.net() {
            None => Some(Err("MediaPipe isn't in this build".into())),
            Some(net) => look(net, "hand", total * 1000.0, |n, t| n.mp_detect_hands(&video, t)),
        };
        let Some(looked) = looked else {
            return Ok(outputs(holding(ctx.shared::<AiModule>()), false, true));
        };
        let ai = ctx.shared::<AiModule>();
        let result: HandResult = match looked {
            Ok(Some(r)) if !r.landmarks.is_empty() => r,
            Ok(_) => {
                ai.set_cached(key("detected"), Value::Bool(false));
                let names = [
                    "landmarks",
                    "worldLandmarks",
                    "handedness",
                    "confidence",
                    "gestureType",
                    "fingerTips",
                    "handCount",
                    "allHands",
                ];
                ai.clear_cached(&id, &names);
                let shown = [
                    none(),
                    none(),
                    Value::from(""),
                    Value::Num(0.0),
                    Value::from("unknown"),
                    Value::Null,
                    Value::Num(0.0),
                    none(),
                ];
                return Ok(outputs(shown, false, false));
            }
            Err(message) => {
                let mut out = outputs(holding(ai), false, false);
                out.insert("_error".into(), Value::from(message));
                return Ok(out);
            }
        };

        let count = result.landmarks.len();
        let idx = js_min(hand_index, count as f64 - 1.0);
        let landmarks = at(&result.landmarks, idx).map_or(&[][..], Vec::as_slice);
        let world = at(&result.world_landmarks, idx).map_or(&[][..], Vec::as_slice);
        let (handedness, confidence) = hand_of(at(&result.handedness, idx));
        let gesture = Value::from(gesture(landmarks));
        let tips = finger_tips(landmarks);
        let all = Value::array(
            result
                .landmarks
                .iter()
                .enumerate()
                .map(|(i, lm)| {
                    let (handedness, confidence) = hand_of(result.handedness.get(i));
                    let mut m = Map::new();
                    m.insert("landmarks".into(), landmarks_value(lm));
                    m.insert(
                        "worldLandmarks".into(),
                        landmarks_value(result.world_landmarks.get(i).map_or(&[][..], Vec::as_slice)),
                    );
                    m.insert("handedness".into(), handedness);
                    m.insert("confidence".into(), confidence);
                    Value::object(m)
                })
                .collect(),
        );
        let shown = [
            landmarks_value(landmarks),
            landmarks_value(world),
            handedness,
            confidence,
            gesture,
            tips,
            Value::Num(count as f64),
            all,
        ];
        let names = [
            "landmarks",
            "worldLandmarks",
            "handedness",
            "confidence",
            "gestureType",
            "fingerTips",
            "handCount",
            "allHands",
        ];
        for (name, v) in names.into_iter().zip(&shown) {
            ai.set_cached(key(name), v.clone());
        }
        ai.set_cached(key("detected"), Value::Bool(true));
        Ok(outputs(shown, true, false))
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<MediapipeHand>("mediapipe-hand").faked_tests("they mock the MediaPipe service")];

#[cfg(test)]
mod tests {
    use super::gesture;
    use latch_core::net::MpLandmark;

    fn hand(tips_up: [bool; 4], thumb: (f64, f64)) -> Vec<MpLandmark> {
        let p = |x: f64, y: f64| MpLandmark { x, y, z: 0.0, visibility: 0.0, presence: None };
        let mut lm = vec![p(0.5, 0.8), p(0.45, 0.75), p(0.42, 0.72), p(0.4, 0.7), p(thumb.0, thumb.1)];
        for (f, up) in tips_up.into_iter().enumerate() {
            let x = 0.45 + 0.03 * f as f64;
            lm.extend([p(x, 0.6), p(x, 0.55), p(x, 0.5), p(x, if up { 0.45 } else { 0.62 })]);
        }
        lm
    }

    #[test]
    fn gestures_read_from_the_fingers_and_thumb() {
        let side = (0.35, 0.72);
        assert_eq!(gesture(&hand([true; 4], side)), "open");
        assert_eq!(gesture(&hand([false; 4], side)), "closed");
        assert_eq!(gesture(&hand([true, true, false, false], side)), "peace");
        assert_eq!(gesture(&hand([true, false, false, false], side)), "pointing");
        assert_eq!(gesture(&hand([false; 4], (0.4, 0.6))), "thumbs_up");
        assert_eq!(gesture(&hand([false; 4], (0.4, 0.95))), "thumbs_down");
        assert_eq!(gesture(&hand([true; 4], (0.45, 0.46))), "pinch");
        assert_eq!(gesture(&hand([false, true, false, true], side)), "unknown");
        assert_eq!(gesture(&hand([true; 4], side)[..20]), "unknown");
    }
}
