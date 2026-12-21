//! The MediaPipe service as tests/helpers/fakeMediaPipe.ts is: the audio classifier loaded on first
//! use, landing when the recording says (`mpLanded`), or as each frame starts in a flow; a caller
//! who asks while it loads answered with nothing; YAMNet's stand-in scores worked out as the fake
//! does, each classification logged with them.

use latch_core::net::{AudioCategory, Ticket};
use latch_value::Value;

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
