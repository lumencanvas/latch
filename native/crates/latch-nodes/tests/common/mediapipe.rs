//! The MediaPipe service as tests/helpers/fakeMediaPipe.ts is: the audio classifier loaded on first
//! use, landing when the recording says (`mpLanded`), or as each frame starts in a flow; a caller
//! who asks while it loads answered with nothing; YAMNet's stand-in scores worked out as the fake
//! does, each classification logged with them.
//!
//! The pose landmarker loads in the frame that first looks (or fails, as a story says), is reset
//! by a frame time gone back, and finds the story's bodies (`mpBodies`) as standing figures,
//! swaying with the camera's clock and jittered as the fake jitters them. The face and hand
//! landmarkers do the same with the first body's face and the first two hands.

use latch_core::net::{
    AudioCategory, FaceResult, GestureResult, HandResult, MpCategory, MpDetection, MpLandmark, MpTimestamps,
    PoseResult, Ticket,
};
use latch_value::Value;
use latch_value::number::js_round;

/// fakeMediaPipe.ts `FIGURE`: BlazePose's 33 points of a figure facing the camera, in torso
/// lengths from the torso's middle.
const FIGURE: [[f64; 3]; 33] = [
    [0.0, -1.05, -0.3],
    [0.04, -1.12, -0.28],
    [0.07, -1.12, -0.28],
    [0.1, -1.12, -0.28],
    [-0.04, -1.12, -0.28],
    [-0.07, -1.12, -0.28],
    [-0.1, -1.12, -0.28],
    [0.15, -1.08, -0.1],
    [-0.15, -1.08, -0.1],
    [0.04, -0.97, -0.27],
    [-0.04, -0.97, -0.27],
    [0.3, -0.5, 0.0],
    [-0.3, -0.5, 0.0],
    [0.42, -0.05, 0.05],
    [-0.42, -0.05, 0.05],
    [0.46, 0.35, -0.05],
    [-0.46, 0.35, -0.05],
    [0.49, 0.43, -0.06],
    [-0.49, 0.43, -0.06],
    [0.47, 0.45, -0.07],
    [-0.47, 0.45, -0.07],
    [0.44, 0.42, -0.06],
    [-0.44, 0.42, -0.06],
    [0.2, 0.5, 0.0],
    [-0.2, 0.5, 0.0],
    [0.21, 1.15, 0.02],
    [-0.21, 1.15, 0.02],
    [0.22, 1.75, 0.08],
    [-0.22, 1.75, 0.08],
    [0.22, 1.82, 0.12],
    [-0.22, 1.82, 0.12],
    [0.25, 1.88, -0.02],
    [-0.25, 1.88, -0.02],
];

/// fakeCamera.ts `CAMERA_FPS`: frames a camera delivers a second, unless a story says.
pub const CAMERA_FPS: f64 = 30.0;

/// fakeCamera.ts `cameraTime()`: the newest frame's time at clock `t` of a camera delivering `fps`
/// a second.
pub fn camera_time(t: f64, fps: f64) -> f64 {
    (t * fps).floor() / fps
}

/// A fake camera's `<video>` (`video#<n>`), by its handle's name.
pub fn video_handle(v: &Value) -> Option<&str> {
    match v {
        Value::Opaque(h) => h.strip_prefix("handle:").filter(|h| h.starts_with("video#")),
        _ => None,
    }
}

/// tests/helpers/fakeMediaPipe.ts `CLASSES`.
const CLASSES: &[&str] = &[
    "Speech",
    "Music",
    "Silence",
    "Clapping",
    "Whistling",
    "Finger snapping",
    "Laughter",
    "Singing",
    "Guitar",
    "Drum",
    "Applause",
    "Hands",
    "Cough",
    "Dog",
    "Bird",
    "Typing",
    "Vehicle",
    "Siren",
    "White noise",
    "Inside, small room",
];

enum Asked {
    /// Waiting on the load it started: what it will classify once loaded.
    Waiting {
        samples: Vec<f32>,
        rate: f64,
    },
    Ready(Result<Option<Vec<AudioCategory>>, String>),
    Told,
}

#[derive(Default)]
pub struct ReplayMp {
    loaded: bool,
    loading: bool,
    /// A story's: loads fail with this, and land this many frames on (1 unless it says).
    pub load_fail: Option<String>,
    pub load_frames: Option<u32>,
    /// Classifications made in the case (the fake's request numbers).
    requests: u64,
    /// Loads waiting to land, in order: the frames left, how it goes, and the ask waiting on it.
    queued: Vec<(u32, Option<String>, Ticket)>,
    /// Each ask by ticket (from 1).
    asks: Vec<Asked>,
    /// What the camera sees: each body's `[x, y, size]`, a story's.
    pub bodies: Vec<[f64; 3]>,
    pose_loaded: bool,
    face_loaded: bool,
    hand_loaded: bool,
    gesture_loaded: bool,
    object_loaded: bool,
    segmentation_loaded: bool,
    timestamps: MpTimestamps,
    num_poses: u32,
}

impl ReplayMp {
    pub fn loading(&self) -> bool {
        self.loading
    }

    /// `classifyAudio(samples, rate)`.
    pub fn classify(&mut self, samples: &[f32], rate: f64, calls: &mut Vec<Value>) -> Ticket {
        let ask = if self.loaded {
            Asked::Ready(Ok(self.classified(samples, rate, calls)))
        } else if self.loading {
            // `loadAudioClassifier()` returns at once, and the classifier still isn't there.
            Asked::Ready(Ok(None))
        } else {
            self.loading = true;
            calls.push(Value::array(vec!["mpLoad".into(), "audio".into()]));
            let ticket = self.asks.len() as Ticket + 1;
            self.queued.push((self.load_frames.unwrap_or(1), self.load_fail.clone(), ticket));
            Asked::Waiting { samples: samples.to_vec(), rate }
        };
        self.asks.push(ask);
        self.asks.len() as Ticket
    }

    /// A frame begins: the loads due by now land, in order, and what waited on each goes on. How
    /// many landed.
    pub fn land(&mut self, calls: &mut Vec<Value>) -> usize {
        for q in &mut self.queued {
            q.0 = q.0.saturating_sub(1);
        }
        let (due, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut self.queued).into_iter().partition(|q| q.0 == 0);
        self.queued = rest;
        for (_, fail, ticket) in &due {
            // `finally`: no longer loading, whichever way it went.
            self.loading = false;
            let slot = &mut self.asks[*ticket as usize - 1];
            let Asked::Waiting { samples, rate } = std::mem::replace(slot, Asked::Told) else {
                panic!("a load lands for an ask that isn't waiting");
            };
            let answer = match fail {
                Some(message) => Err(message.clone()),
                None => {
                    self.loaded = true;
                    Ok(self.classified(&samples, rate, calls))
                }
            };
            self.asks[*ticket as usize - 1] = Asked::Ready(answer);
        }
        due.len()
    }

    /// `detectPose(video, timestamp, maxPeople)` while the camera's newest frame is `camera_time`'s.
    pub fn detect_pose(
        &mut self,
        video: &Value,
        timestamp: f64,
        max_people: u32,
        camera_time: f64,
        calls: &mut Vec<Value>,
    ) -> Result<Option<PoseResult>, String> {
        let (safe, reset) = self.timestamps.check("pose", timestamp);
        if reset {
            // `close('pose')`: its last time is set again just after, as `check` leaves it.
            if std::mem::take(&mut self.pose_loaded) {
                calls.push(Value::array(vec!["mpClose".into(), "pose".into()]));
            }
        }
        if !self.pose_loaded {
            self.num_poses = max_people;
            calls.push(Value::array(vec!["mpLoad".into(), "pose".into()]));
            if let Some(fail) = &self.load_fail {
                return Err(fail.clone());
            }
            self.pose_loaded = true;
        }
        if self.num_poses != max_people {
            self.num_poses = max_people;
            calls.push(Value::array(vec!["mpSetOptions".into(), "pose".into(), Value::Num(f64::from(max_people))]));
        }
        let Some(handle) = video_handle(video) else {
            return Ok(None);
        };
        self.requests += 1;
        let n = self.requests;
        let found = &self.bodies[..self.bodies.len().min(self.num_poses as usize)];
        calls.push(Value::array(vec![
            "mpDetectPose".into(),
            Value::Num(n as f64),
            handle.into(),
            Value::Num(safe),
            Value::Num(f64::from(self.num_poses)),
            Value::Num(found.len() as f64),
        ]));
        let t = camera_time;
        let mut result = PoseResult::default();
        for (i, body) in found.iter().enumerate() {
            let (landmarks, world) = figure(n as u32, i as u32, *body, t);
            result.landmarks.push(landmarks);
            result.world_landmarks.push(world);
        }
        Ok(Some(result))
    }

    /// A vision task's part of a look, as the fake's `checkTimestampReset` and load are: closed by
    /// a frame time gone back, then loaded if it isn't (or failing, as the story says). The time
    /// to hand it.
    fn vision(&mut self, task: &'static str, timestamp: f64, calls: &mut Vec<Value>) -> Result<f64, String> {
        let (safe, reset) = self.timestamps.check(task, timestamp);
        let loaded = match task {
            "face" => &mut self.face_loaded,
            "gesture" => &mut self.gesture_loaded,
            "object" => &mut self.object_loaded,
            "segmentation" => &mut self.segmentation_loaded,
            _ => &mut self.hand_loaded,
        };
        if reset && std::mem::take(loaded) {
            calls.push(Value::array(vec!["mpClose".into(), task.into()]));
        }
        if !*loaded {
            calls.push(Value::array(vec!["mpLoad".into(), task.into()]));
            if let Some(fail) = &self.load_fail {
                return Err(fail.clone());
            }
            *loaded = true;
        }
        Ok(safe)
    }

    /// `detectFace(video, timestamp)`: the first body's face.
    pub fn detect_face(
        &mut self,
        video: &Value,
        timestamp: f64,
        camera_time: f64,
        calls: &mut Vec<Value>,
    ) -> Result<Option<FaceResult>, String> {
        let safe = self.vision("face", timestamp, calls)?;
        let Some(handle) = video_handle(video) else {
            return Ok(None);
        };
        self.requests += 1;
        let n = self.requests;
        let found = &self.bodies[..self.bodies.len().min(1)];
        calls.push(Value::array(vec![
            "mpDetectFace".into(),
            Value::Num(n as f64),
            handle.into(),
            Value::Num(safe),
            Value::Num(found.len() as f64),
        ]));
        let mut result = FaceResult::default();
        for body in found {
            let (landmarks, blendshapes, matrix) = face(n as u32, *body, camera_time);
            result.landmarks.push(landmarks);
            result.blendshapes.push(blendshapes);
            result.matrices.push(matrix);
        }
        Ok(Some(result))
    }

    /// `detectHands(video, timestamp)`: the first two hands, each body's left then right.
    pub fn detect_hands(
        &mut self,
        video: &Value,
        timestamp: f64,
        camera_time: f64,
        calls: &mut Vec<Value>,
    ) -> Result<Option<HandResult>, String> {
        let safe = self.vision("hand", timestamp, calls)?;
        let Some(handle) = video_handle(video) else {
            return Ok(None);
        };
        self.requests += 1;
        let n = self.requests;
        let found: Vec<([f64; 3], u32, f64)> = self
            .bodies
            .iter()
            .enumerate()
            .flat_map(|(i, b)| [(*b, i as u32, 1.0), (*b, i as u32, -1.0)])
            .take(2)
            .collect();
        calls.push(Value::array(vec![
            "mpDetectHands".into(),
            Value::Num(n as f64),
            handle.into(),
            Value::Num(safe),
            Value::Num(found.len() as f64),
        ]));
        let mut result = HandResult::default();
        for (k, (body, i, side)) in found.into_iter().enumerate() {
            let (landmarks, world, handedness) = hand(n as u32, k as u32, body, i, side, camera_time);
            result.landmarks.push(landmarks);
            result.world_landmarks.push(world);
            result.handedness.push(handedness);
        }
        Ok(Some(result))
    }

    /// `recognizeGestures(video, timestamp)`: the hand landmarker's hands, each one's shape named.
    pub fn recognize_gestures(
        &mut self,
        video: &Value,
        timestamp: f64,
        camera_time: f64,
        calls: &mut Vec<Value>,
    ) -> Result<Option<GestureResult>, String> {
        let safe = self.vision("gesture", timestamp, calls)?;
        let Some(handle) = video_handle(video) else {
            return Ok(None);
        };
        self.requests += 1;
        let n = self.requests;
        let found: Vec<([f64; 3], u32, f64)> = self
            .bodies
            .iter()
            .enumerate()
            .flat_map(|(i, b)| [(*b, i as u32, 1.0), (*b, i as u32, -1.0)])
            .take(2)
            .collect();
        calls.push(Value::array(vec![
            "mpRecognizeGestures".into(),
            Value::Num(n as f64),
            handle.into(),
            Value::Num(safe),
            Value::Num(found.len() as f64),
        ]));
        let mut result = GestureResult::default();
        for (k, (body, i, side)) in found.into_iter().enumerate() {
            let (landmarks, world, handedness) = hand(n as u32, k as u32, body, i, side, camera_time);
            result.landmarks.push(landmarks);
            result.world_landmarks.push(world);
            result.handedness.push(handedness);
            result.gestures.push(vec![canned_gesture(n as u32, k as u32, camera_time)]);
        }
        Ok(Some(result))
    }

    /// `detectObjects(video, timestamp)`: each body and what the first three hold, in a `size` video.
    pub fn detect_objects(
        &mut self,
        video: &Value,
        timestamp: f64,
        camera_time: f64,
        size: Option<(f64, f64)>,
        calls: &mut Vec<Value>,
    ) -> Result<Option<Vec<MpDetection>>, String> {
        let safe = self.vision("object", timestamp, calls)?;
        let (Some(handle), Some((w, h))) = (video_handle(video), size) else {
            return Ok(None);
        };
        self.requests += 1;
        let n = self.requests;
        let found = objects(n as u32, &self.bodies, w, h, camera_time);
        calls.push(Value::array(vec![
            "mpDetectObjects".into(),
            Value::Num(n as f64),
            handle.into(),
            Value::Num(safe),
            Value::Num(found.len() as f64),
        ]));
        Ok(Some(found))
    }

    /// `segmentImage(video, timestamp)`: the bodies' silhouettes in a `size` video, a handle naming
    /// the look (`mp-mask#<n>`); the call logs the mask's hash.
    pub fn segment(
        &mut self,
        video: &Value,
        timestamp: f64,
        camera_time: f64,
        size: Option<(f64, f64)>,
        calls: &mut Vec<Value>,
    ) -> Result<Option<Value>, String> {
        let safe = self.vision("segmentation", timestamp, calls)?;
        let (Some(handle), Some((w, h))) = (video_handle(video), size) else {
            return Ok(None);
        };
        self.requests += 1;
        let n = self.requests;
        let rgba = silhouettes(&self.bodies, w as usize, h as usize, camera_time);
        calls.push(Value::array(vec![
            "mpSegment".into(),
            Value::Num(n as f64),
            handle.into(),
            Value::Num(safe),
            Value::Num(w),
            Value::Num(h),
            Value::from(latch_gfx::presets::bytes_hash(&rgba).as_str()),
        ]));
        Ok(Some(Value::Opaque(format!("handle:mp-mask#{n}"))))
    }

    /// The answer to `ticket`, once there is one, told once.
    pub fn answer(&mut self, ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
        let slot = self.asks.get_mut((ticket as usize).checked_sub(1)?)?;
        match std::mem::replace(slot, Asked::Told) {
            Asked::Ready(a) => Some(a),
            other => {
                *slot = other;
                None
            }
        }
    }

    /// The loaded classifier on `samples`: nothing for none, else the stand-in's scores, logged.
    fn classified(&mut self, samples: &[f32], rate: f64, calls: &mut Vec<Value>) -> Option<Vec<AudioCategory>> {
        if samples.is_empty() {
            return None;
        }
        self.requests += 1;
        let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        let hash = latch_gfx::presets::bytes_hash(&bytes);
        let categories = yamnet(samples, &hash);
        let logged = categories
            .iter()
            .map(|c| {
                let mut m = latch_value::Map::new();
                m.insert("categoryName".into(), Value::from(c.name.as_str()));
                m.insert("score".into(), Value::Num(c.score));
                Value::object(m)
            })
            .collect();
        calls.push(Value::array(vec![
            "mpClassifyAudio".into(),
            Value::Num(self.requests as f64),
            Value::Num(samples.len() as f64),
            Value::Num(rate),
            Value::from(hash.as_str()),
            Value::array(logged),
        ]));
        Some(categories)
    }
}

/// fakeMediaPipe.ts `yamnet`: silence is Silence, sure of it; anything else scores from xorshift32
/// seeded with the samples' hash. Highest first, ties in class order.
fn yamnet(samples: &[f32], hash: &str) -> Vec<AudioCategory> {
    let mut all: Vec<AudioCategory> = if samples.iter().all(|&s| s == 0.0) {
        CLASSES
            .iter()
            .enumerate()
            .map(|(i, name)| {
                let score = if *name == "Silence" { 0.96875 } else { (CLASSES.len() - i) as f64 / 256.0 };
                AudioCategory { name: (*name).into(), score: f64::from(score as f32) }
            })
            .collect()
    } else {
        let mut x = u32::from_str_radix(hash, 16).unwrap_or(0);
        if x == 0 {
            x = 1;
        }
        CLASSES
            .iter()
            .map(|name| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                AudioCategory { name: (*name).into(), score: f64::from((f64::from(x) / 4_294_967_296.0) as f32) }
            })
            .collect()
    };
    all.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    all
}

/// fakeMediaPipe.ts `figure`: body `i` of look `n`, where the story put it, swayed by the camera
/// time `t`, jittered by xorshift32 seeded from the two.
fn figure(n: u32, i: u32, [cx, cy, size]: [f64; 3], t: f64) -> (Vec<MpLandmark>, Vec<MpLandmark>) {
    let mut next = draws(n.wrapping_mul(0x9e37_79b1) ^ (i + 1).wrapping_mul(0x85eb_ca77));
    let x0 = cx + 0.04 * (triangle(t / 3.0 + f64::from(i) * 0.25) - 0.5);
    let mut point = |x: f64, y: f64, z: f64, jitter: f64| {
        let jx = (next() - 0.5) * jitter;
        let jy = (next() - 0.5) * jitter;
        let jz = (next() - 0.5) * jitter;
        let visibility = 0.6 + 0.4 * next();
        let presence = 0.6 + 0.4 * next();
        let f = |v: f64| f64::from(v as f32);
        MpLandmark { x: f(x + jx), y: f(y + jy), z: f(z + jz), visibility: f(visibility), presence: Some(f(presence)) }
    };
    let landmarks =
        FIGURE.iter().map(|[dx, dy, dz]| point(x0 + dx * size, cy + dy * size, dz * size, 0.01 * size)).collect();
    let world = FIGURE.iter().map(|[dx, dy, dz]| point(dx * 0.5, dy * 0.5, dz * 0.5, 0.005)).collect();
    (landmarks, world)
}

/// fakeMediaPipe.ts `draws`: xorshift32 from `seed` (0: 1), each draw 0–1.
fn draws(seed: u32) -> impl FnMut() -> f64 {
    let mut x = if seed == 0 { 1 } else { seed };
    move || {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        f64::from(x) / 4_294_967_296.0
    }
}

/// 0 → 1 → 0 over each whole of `u`.
fn triangle(u: f64) -> f64 {
    1.0 - 2.0 * (u - u.floor() - 0.5).abs()
}

fn frac(u: f64) -> f64 {
    u - u.floor()
}

/// A value as MediaPipe's float32 gives it.
fn f32_of(v: f64) -> f64 {
    f64::from(v as f32)
}

/// fakeMediaPipe.ts `BLENDSHAPES`.
const BLENDSHAPES: [&str; 52] = [
    "_neutral",
    "browDownLeft",
    "browDownRight",
    "browInnerUp",
    "browOuterUpLeft",
    "browOuterUpRight",
    "cheekPuff",
    "cheekSquintLeft",
    "cheekSquintRight",
    "eyeBlinkLeft",
    "eyeBlinkRight",
    "eyeLookDownLeft",
    "eyeLookDownRight",
    "eyeLookInLeft",
    "eyeLookInRight",
    "eyeLookOutLeft",
    "eyeLookOutRight",
    "eyeLookUpLeft",
    "eyeLookUpRight",
    "eyeSquintLeft",
    "eyeSquintRight",
    "eyeWideLeft",
    "eyeWideRight",
    "jawForward",
    "jawLeft",
    "jawOpen",
    "jawRight",
    "mouthClose",
    "mouthDimpleLeft",
    "mouthDimpleRight",
    "mouthFrownLeft",
    "mouthFrownRight",
    "mouthFunnel",
    "mouthLeft",
    "mouthLowerDownLeft",
    "mouthLowerDownRight",
    "mouthPressLeft",
    "mouthPressRight",
    "mouthPucker",
    "mouthRight",
    "mouthRollLower",
    "mouthRollUpper",
    "mouthShrugLower",
    "mouthShrugUpper",
    "mouthSmileLeft",
    "mouthSmileRight",
    "mouthStretchLeft",
    "mouthStretchRight",
    "mouthUpperUpLeft",
    "mouthUpperUpRight",
    "noseSneerLeft",
    "noseSneerRight",
];

/// fakeMediaPipe.ts `face`: the face of body `[cx, cy, size]` at look `n`, at camera time `t`.
fn face(n: u32, [cx, cy, size]: [f64; 3], t: f64) -> (Vec<MpLandmark>, Vec<MpCategory>, Vec<f64>) {
    let mut next = draws(n.wrapping_mul(0x9e37_79b1) ^ 0x27d4_eb2f);
    let hx = cx + 0.04 * (triangle(t / 3.0) - 0.5);
    let hy = cy - 1.05 * size;
    let landmarks = (0..478)
        .map(|i| {
            let i = f64::from(i);
            let dx = frac(i * 0.618_033_988_749_894_9) - 0.5;
            let dy = (i + 0.5) / 478.0 - 0.5;
            let jx = (next() - 0.5) * 0.004 * size;
            let jy = (next() - 0.5) * 0.004 * size;
            let jz = (next() - 0.5) * 0.004 * size;
            MpLandmark {
                x: f32_of(hx + 0.32 * size * dx + jx),
                y: f32_of(hy + 0.42 * size * dy + jy),
                z: f32_of(0.1 * size * (dx * dx + dy * dy) + jz),
                visibility: 0.0,
                presence: None,
            }
        })
        .collect();
    let mut scores: Vec<f64> = BLENDSHAPES.iter().map(|_| 0.1 * next()).collect();
    let mut set = |name: &str, v: f64| {
        let i = BLENDSHAPES.iter().position(|b| *b == name).expect("a blendshape");
        scores[i] = v;
    };
    set("jawOpen", triangle(t / 2.0));
    let blink = if frac(t / 3.0) < 0.1 { 0.92 } else { 0.04 };
    set("eyeBlinkLeft", blink);
    set("eyeBlinkRight", blink);
    set("mouthSmileLeft", 0.8 * triangle(t / 5.0 + 0.5));
    set("mouthSmileRight", 0.8 * triangle(t / 5.0 + 0.5));
    set("browInnerUp", 0.5 * triangle(t / 6.0));
    let blendshapes = BLENDSHAPES
        .iter()
        .enumerate()
        .map(|(i, name)| MpCategory {
            index: i as f64,
            score: f32_of(scores[i]),
            name: (*name).into(),
            display_name: String::new(),
        })
        .collect();
    let a = 0.3 * (triangle(t / 4.0) - 0.5);
    let b = 0.2 * (triangle(t / 5.0 + 0.3) - 0.5);
    let c = 0.15 * (triangle(t / 7.0 + 0.6) - 0.5);
    let len = (1.0 + a * a + b * b + c * c).sqrt();
    let (w, x, y, z) = (1.0 / len, b / len, a / len, c / len);
    let r = [
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w), 2.0 * (x * z + y * w)],
        [2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w)],
        [2.0 * (x * z - y * w), 2.0 * (y * z + x * w), 1.0 - 2.0 * (x * x + y * y)],
    ];
    let moved = [(hx - 0.5) * 40.0, (0.5 - hy) * 30.0, -60.0 + 40.0 * size];
    // Column-major, as MediaPipe gives it.
    let columns = [
        [r[0][0], r[1][0], r[2][0], 0.0],
        [r[0][1], r[1][1], r[2][1], 0.0],
        [r[0][2], r[1][2], r[2][2], 0.0],
        [moved[0], moved[1], moved[2], 1.0],
    ];
    let matrix = columns.iter().flatten().map(|&v| f32_of(v)).collect();
    (landmarks, blendshapes, matrix)
}

/// Where a hand's thumb tip is.
#[derive(Clone, Copy)]
enum Thumb {
    Side,
    Up,
    Down,
    Pinch,
}

/// fakeMediaPipe.ts `SHAPES`: which fingers are out, and the thumb.
const SHAPES: [([bool; 4], Thumb); 7] = [
    ([true, true, true, true], Thumb::Side),
    ([false, false, false, false], Thumb::Side),
    ([true, true, false, false], Thumb::Side),
    ([true, false, false, false], Thumb::Side),
    ([false, false, false, false], Thumb::Up),
    ([false, false, false, false], Thumb::Down),
    ([true, true, true, true], Thumb::Pinch),
];

/// fakeMediaPipe.ts `silhouettes`: the category mask of `bodies`, white on each torso and head.
fn silhouettes(bodies: &[[f64; 3]], w: usize, h: usize, t: f64) -> Vec<u8> {
    let shapes: Vec<[f64; 3]> = bodies
        .iter()
        .enumerate()
        .map(|(i, &[cx, cy, size])| [cx + 0.04 * (triangle(t / 3.0 + i as f64 * 0.25) - 0.5), cy, size])
        .collect();
    let mut rgba = vec![0u8; w * h * 4];
    for py in 0..h {
        let v = (py as f64 + 0.5) / h as f64;
        for px in 0..w {
            let u = (px as f64 + 0.5) / w as f64;
            let on = shapes.iter().any(|&[x0, cy, size]| {
                if (u - x0).abs() <= 0.3 * size && v >= cy - 0.9 * size && v <= cy + 1.8 * size {
                    return true;
                }
                let dx = (u - x0) / (0.14 * size);
                let dy = (v - (cy - 1.05 * size)) / (0.18 * size);
                dx * dx + dy * dy <= 1.0
            });
            let o = (py * w + px) * 4;
            let c = if on { 255 } else { 0 };
            rgba[o..o + 4].copy_from_slice(&[c, c, c, 255]);
        }
    }
    rgba
}

/// fakeMediaPipe.ts `HELD`: what the first three bodies hold (label, index, the hand's landmark).
const HELD: [(&str, f64, usize); 3] = [("cell phone", 76.0, 16), ("cup", 46.0, 15), ("book", 83.0, 16)];

/// fakeMediaPipe.ts `objects`: look `n`'s detections of `bodies` in a `w` × `h` video.
fn objects(n: u32, bodies: &[[f64; 3]], w: f64, h: f64, t: f64) -> Vec<MpDetection> {
    let mut next = draws(n.wrapping_mul(0x27d4_eb2f) ^ 0x1656_67b1);
    let mut found = Vec::new();
    let mut add = |label: &str, index: f64, x: f64, y: f64, bw: f64, bh: f64| {
        let bounding_box = [js_round(x * w), js_round(y * h), js_round(bw * w), js_round(bh * h), 0.0];
        let score = f32_of(0.5 + 0.5 * next());
        let category = MpCategory { index, score, name: label.into(), display_name: String::new() };
        found.push(MpDetection { bounding_box, categories: vec![category] });
    };
    for (i, &[cx, cy, size]) in bodies.iter().enumerate() {
        let x0 = cx + 0.04 * (triangle(t / 3.0 + i as f64 * 0.25) - 0.5);
        add("person", 0.0, x0 - 0.55 * size, cy - 1.2 * size, 1.1 * size, 3.1 * size);
        if let Some(&(label, index, hand)) = HELD.get(i) {
            let [fx, fy, _] = FIGURE[hand];
            add(label, index, x0 + fx * size - 0.08 * size, cy + fy * size - 0.1 * size, 0.16 * size, 0.2 * size);
        }
    }
    found.sort_by(|a, b| b.categories[0].score.total_cmp(&a.categories[0].score));
    found
}

/// fakeMediaPipe.ts `GESTURES`: the canned gesture each of [`SHAPES`] is.
const GESTURES: [&str; 7] = ["Open_Palm", "Closed_Fist", "Victory", "Pointing_Up", "Thumb_Up", "Thumb_Down", "None"];

/// fakeMediaPipe.ts `cannedGesture`: hand `k` of look `n`'s gesture, the score drawn.
fn canned_gesture(n: u32, k: u32, t: f64) -> (String, f64) {
    let mut next = draws(n.wrapping_mul(0x85eb_ca6b) ^ (k + 1).wrapping_mul(0xc2b2_ae35));
    let name = GESTURES[(((t / 1.5).floor() + f64::from(k)) % SHAPES.len() as f64) as usize];
    (name.into(), f32_of(0.3 + 0.7 * next()))
}

/// fakeMediaPipe.ts `hand`: hand `k` of look `n`, body `i`'s left (`side` 1) or right (−1).
fn hand(
    n: u32,
    k: u32,
    [cx, cy, size]: [f64; 3],
    i: u32,
    side: f64,
    t: f64,
) -> (Vec<MpLandmark>, Vec<MpLandmark>, MpCategory) {
    let mut next = draws(n.wrapping_mul(0x9e37_79b1) ^ (k + 1).wrapping_mul(0x1656_67b1));
    let (fingers, thumb) = SHAPES[(((t / 1.5).floor() + f64::from(k)) % SHAPES.len() as f64) as usize];
    let x0 = cx + 0.04 * (triangle(t / 3.0 + f64::from(i) * 0.25) - 0.5);
    let [fx, fy, _] = FIGURE[if side > 0.0 { 15 } else { 16 }];
    let (wx, wy) = (x0 + fx * size, cy + fy * size);
    let inward = -side;
    let tip = match thumb {
        Thumb::Side => [0.36, -0.32],
        Thumb::Up => [0.12, -0.58],
        Thumb::Down => [0.12, 0.52],
        Thumb::Pinch => [0.12, -0.76],
    };
    let mut rows: Vec<[f64; 3]> = vec![[0.0, 0.0, 0.0]];
    for [x, y] in [[0.12, -0.08], [0.22, -0.16], [0.3, -0.24], tip] {
        rows.push([x * inward, y, 0.0]);
    }
    let across = [0.12, 0.03, -0.06, -0.14];
    for (f, out) in fingers.into_iter().enumerate() {
        let reach = if f == 3 { 0.8 } else { 1.0 };
        let x = across[f] * inward;
        rows.push([x, -0.4, 0.0]);
        if out {
            rows.extend([[x, -0.4 - 0.15 * reach, 0.0], [x, -0.4 - 0.26 * reach, 0.0], [x, -0.4 - 0.36 * reach, 0.0]]);
        } else {
            rows.extend([[x, -0.5, -0.05], [x, -0.42, -0.1], [x, -0.36, -0.1]]);
        }
    }
    let mut point = |x: f64, y: f64, z: f64, jitter: f64| MpLandmark {
        x: f32_of(x + (next() - 0.5) * jitter),
        y: f32_of(y + (next() - 0.5) * jitter),
        z: f32_of(z + (next() - 0.5) * jitter),
        visibility: 0.0,
        presence: None,
    };
    let landmarks = rows.iter().map(|[x, y, z]| point(wx + x * size, wy + y * size, z * size, 0.004 * size)).collect();
    let world = rows.iter().map(|[x, y, z]| point(x * 0.08, y * 0.08, z * 0.08, 0.001)).collect();
    let right = side > 0.0;
    let name = if right { "Right" } else { "Left" };
    let handedness = MpCategory {
        index: if right { 1.0 } else { 0.0 },
        score: f32_of(0.9 + 0.1 * next()),
        name: name.into(),
        display_name: name.into(),
    };
    (landmarks, world, handedness)
}
