//! `mediapipe-pose` (registry/ai/mediapipe-pose/node.ts): Pose. The host's MediaPipe pose
//! landmarker looks at the `<video>` on its input ([`Net::mp_detect_pose`], which loads the model
//! in the frame that first looks: the engine awaits the node), and the node hands on the first
//! person's 33 landmarks and a few joints, and everyone found, each kept to an id by
//! [`PeopleTracker`].
//!
//! Looking for several people costs far more than one, so a look then waits for a new camera frame,
//! comes at most 15 times a second and takes at most half the time; a host that looks beside the
//! frame keeps that pace itself ([`Net::mp_paces_itself`]). What it last found is the AI
//! module's (`nodeCache`), cleared on Stop; each node's tracker and pacing are `poseNodeStates`.

use super::mediapipe_audio::AiModule;
use super::people::{PeopleTracker, Person};
use latch_core::net::{MpLandmark, Net, PoseResult};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, js_round, to_number};
use latch_value::{Map, Value};

/// Looks a second at most, when several people are looked for.
const GROUP_RATE: f64 = 15.0;

/// The joints handed on by name (`POSE_LANDMARKS`).
const JOINTS: [(&str, usize); 9] = [
    ("nose", 0),
    ("leftShoulder", 11),
    ("rightShoulder", 12),
    ("leftElbow", 13),
    ("rightElbow", 14),
    ("leftWrist", 15),
    ("rightWrist", 16),
    ("leftHip", 23),
    ("rightHip", 24),
];

/// A landmark as MediaPipe's JavaScript gives it: `{ x, y, z, visibility }`, and `presence` where
/// the model has it.
pub fn landmark_value(l: &MpLandmark) -> Value {
    let mut m = Map::new();
    m.insert("x".into(), Value::Num(l.x));
    m.insert("y".into(), Value::Num(l.y));
    m.insert("z".into(), Value::Num(l.z));
    m.insert("visibility".into(), Value::Num(l.visibility));
    if let Some(p) = l.presence {
        m.insert("presence".into(), Value::Num(p));
    }
    Value::object(m)
}

pub fn landmarks_value(list: &[MpLandmark]) -> Value {
    Value::array(list.iter().map(landmark_value).collect())
}

fn person_value(p: &Person) -> Value {
    let mut m = Map::new();
    m.insert("id".into(), Value::Num(p.id as f64));
    m.insert("landmarks".into(), landmarks_value(&p.landmarks));
    m.insert("worldLandmarks".into(), landmarks_value(&p.world_landmarks));
    m.insert("x".into(), Value::Num(p.x));
    m.insert("y".into(), Value::Num(p.y));
    m.insert("size".into(), Value::Num(p.size));
    Value::object(m)
}

/// `PoseNodeState`.
struct PoseState {
    tracker: PeopleTracker,
    max_people: f64,
    /// The last look's result (`null` and never looked alike: neither is waited on).
    last: Option<PoseResult>,
    looked_at: Option<f64>,
    /// How long a look takes here, in seconds.
    cost: Option<f64>,
    /// The `<video>`'s `currentTime` at the last look (`None`: `undefined`).
    video_time: Option<f64>,
}

/// `poseNodeStates`: per node, in the order made; dropped on Stop and with the node.
#[derive(Default)]
pub struct PoseStates {
    states: Vec<(String, PoseState)>,
}

impl PoseStates {
    fn remove(&mut self, id: &str) {
        self.states.retain(|(k, _)| k != id);
    }

    fn get(&mut self, id: &str) -> &mut PoseState {
        let i = self.states.iter().position(|(k, _)| k == id).expect("made first");
        &mut self.states[i].1
    }
}

impl Shared for PoseStates {
    fn dispose_all(&mut self, _net: &mut dyn Net) {
        self.states.clear();
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        self.states.retain(|(id, _)| valid(id));
    }
}

/// What a node shows of the first person: their landmarks in the image and the world, how visible
/// each is, and the joints by name (none: all `null`).
struct Shown {
    landmarks: Value,
    world: Value,
    visibility: Value,
    joints: Vec<Value>,
}

impl Shown {
    /// Nobody, with these landmarks (the last found, where a path keeps them).
    fn nobody(landmarks: Value) -> Shown {
        Shown { landmarks, world: none(), visibility: empty_object(), joints: Vec::new() }
    }
}

/// The outputs every path sets, in the order the executor sets them: People and Count first,
/// then the landmarks, the joints, Detected and Loading.
fn outputs(people: Value, count: f64, shown: Shown, detected: bool, loading: bool) -> Outputs {
    let mut out = Outputs::new();
    out.insert("people".into(), people);
    out.insert("count".into(), Value::Num(count));
    out.insert("landmarks".into(), shown.landmarks);
    out.insert("worldLandmarks".into(), shown.world);
    out.insert("visibility".into(), shown.visibility);
    for (i, (name, _)) in JOINTS.iter().enumerate() {
        out.insert((*name).into(), shown.joints.get(i).cloned().unwrap_or(Value::Null));
    }
    out.insert("detected".into(), Value::Bool(detected));
    out.insert("loading".into(), Value::Bool(loading));
    out
}

/// The executor's `catch`: the landmarks last found, nothing else, and why.
fn failed(ai: &AiModule, id: &str, message: &str) -> Outputs {
    let landmarks = ai.cached(&format!("{id}:landmarks")).cloned().unwrap_or_else(none);
    let mut out = outputs(none(), 0.0, Shown::nobody(landmarks), false, false);
    out.insert("_error".into(), Value::from(message));
    out
}

fn none() -> Value {
    Value::array(Vec::new())
}

fn empty_object() -> Value {
    Value::object(Map::new())
}

#[derive(Default)]
pub struct MediapipePose;

impl Node for MediapipePose {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let video = ctx.input("video").clone();
        let enabled = ctx.control_or("enabled", Value::Bool(true));
        let asked = to_number(&ctx.control_or("maxPeople", Value::Num(1.0)));
        let max_people = if asked.is_finite() { js_min(6.0, js_max(1.0, js_round(asked))) } else { 1.0 };
        let id = ctx.node_id.to_owned();
        let total = ctx.total_time;
        let key = |name: &str| format!("{id}:{name}");

        if !enabled.truthy() || !video.truthy() {
            let (states, net, _) = ctx.shared_net::<PoseStates>();
            states.remove(&id);
            let loading = net.is_some_and(|n| n.mp_loading("pose"));
            let ai = ctx.shared::<AiModule>();
            let cached = |name: &str, or: Value| ai.cached(&key(name)).cloned().unwrap_or(or);
            let shown = Shown {
                landmarks: cached("landmarks", none()),
                world: cached("worldLandmarks", none()),
                visibility: cached("visibility", empty_object()),
                joints: Vec::new(),
            };
            return Ok(outputs(none(), 0.0, shown, false, loading));
        }

        let (states, net, clock) = ctx.shared_net::<PoseStates>();
        let Some(net) = net else {
            return Ok(failed(ctx.shared::<AiModule>(), &id, "MediaPipe isn't in this build"));
        };
        if net.mp_loading("pose") {
            return Ok(outputs(none(), 0.0, Shown::nobody(none()), false, true));
        }
        if !states.states.iter().any(|(k, _)| *k == id) {
            states.states.push((
                id.clone(),
                PoseState {
                    tracker: PeopleTracker::default(),
                    max_people,
                    last: None,
                    looked_at: None,
                    cost: None,
                    video_time: None,
                },
            ));
        }
        states.get(&id).max_people = max_people;
        // The Pose nodes share one landmarker: it looks for as many as the node that wants the most.
        let most = states.states.iter().fold(f64::NEG_INFINITY, |m, (_, s)| js_max(m, s.max_people));
        let state = states.get(&id);
        let since = total - state.looked_at.unwrap_or(-1.0);
        let wait = most > 1.0
            && !net.mp_paces_itself("pose")
            && state.last.is_some()
            && since >= 0.0
            && (since < js_max(1.0 / GROUP_RATE, 2.0 * state.cost.unwrap_or(0.0))
                || net.video_time(&video) == state.video_time);
        let people = most as u32;
        let ready = if wait { Ok(true) } else { net.mp_ready("pose", total * 1000.0, people) };
        if ready == Ok(false) {
            return Ok(outputs(none(), 0.0, Shown::nobody(none()), false, true));
        }
        let clock = clock.expect("the engine gives a clock");
        let began = clock.performance_now();
        let looked = match ready {
            Err(why) => Err(why),
            Ok(_) if wait => Ok(state.last.clone()),
            Ok(_) => net.mp_detect_pose(&video, total * 1000.0, people),
        };
        let result = match looked {
            Ok(result) => result,
            Err(message) => return Ok(failed(ctx.shared::<AiModule>(), &id, &message)),
        };
        if !wait {
            // Loading the model is no look, and one slow look shouldn't hold back the next for long.
            state.cost = Some(js_min(0.1, (clock.performance_now() - began) / 1000.0));
            state.last = result.clone();
            state.looked_at = Some(total);
            state.video_time = net.video_time(&video);
        }
        let (found, world): (&[Vec<MpLandmark>], &[Vec<MpLandmark>]) =
            result.as_ref().map_or((&[], &[]), |r| (&r.landmarks, &r.world_landmarks));
        let people = state.tracker.update(found, world, max_people as usize, total);
        let people_value = Value::array(people.iter().map(person_value).collect());
        let count = people.len() as f64;

        let ai = ctx.shared::<AiModule>();
        let Some(result) = result.filter(|r| !r.landmarks.is_empty()) else {
            ai.clear_cached(&id, &["landmarks", "worldLandmarks", "visibility"]);
            return Ok(outputs(people_value, count, Shown::nobody(none()), false, false));
        };
        // The person listed first, not the body: MediaPipe's order changes from frame to frame.
        let landmarks = people.first().map_or_else(|| result.landmarks[0].clone(), |p| p.landmarks.clone());
        let world = people
            .first()
            .map_or_else(|| result.world_landmarks.first().cloned().unwrap_or_default(), |p| p.world_landmarks.clone());
        let mut visibility = Map::new();
        for (i, l) in landmarks.iter().enumerate() {
            visibility.insert(format!("landmark_{i}"), Value::Num(l.visibility));
        }
        let joints: Vec<Value> =
            JOINTS.iter().map(|(_, i)| landmarks.get(*i).map_or(Value::Null, landmark_value)).collect();
        let (landmarks, world, visibility) =
            (landmarks_value(&landmarks), landmarks_value(&world), Value::object(visibility));
        ai.set_cached(key("landmarks"), landmarks.clone());
        ai.set_cached(key("worldLandmarks"), world.clone());
        ai.set_cached(key("visibility"), visibility.clone());
        Ok(outputs(people_value, count, Shown { landmarks, world, visibility, joints }, true, false))
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<MediapipePose>("mediapipe-pose").faked_tests("they mock the MediaPipe service")];
