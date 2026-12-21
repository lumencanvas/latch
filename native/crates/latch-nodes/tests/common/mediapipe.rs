//! The MediaPipe service as tests/helpers/fakeMediaPipe.ts is: the audio classifier loaded on first
//! use, landing when the recording says (`mpLanded`), or as each frame starts in a flow; a caller
//! who asks while it loads answered with nothing; YAMNet's stand-in scores worked out as the fake
//! does, each classification logged with them.
//!
//! The pose landmarker loads in the frame that first looks (or fails, as a story says), is reset
//! by a frame time gone back, and finds the story's bodies (`mpBodies`) as standing figures,
//! swaying with the camera's clock and jittered as the fake jitters them.

use latch_core::net::{AudioCategory, MpLandmark, MpTimestamps, PoseResult, Ticket};
use latch_value::Value;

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
    let mut x = n.wrapping_mul(0x9e37_79b1) ^ (i + 1).wrapping_mul(0x85eb_ca77);
    if x == 0 {
        x = 1;
    }
    let mut next = move || {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        f64::from(x) / 4_294_967_296.0
    };
    let triangle = |u: f64| 1.0 - 2.0 * (u - u.floor() - 0.5).abs();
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
