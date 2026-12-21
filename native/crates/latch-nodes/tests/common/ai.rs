//! The AI service as tests/helpers/fakeAi.ts is: no model loaded unless the recording says
//! (`aiModel`), each depth estimate the luma of noise made as the fake makes it, logged with the
//! answer's hash (or the story's error), the answers landing when the recording says
//! (`aiLanded`, with the clock read as they did), or as each frame starts in a flow.

use latch_core::net::{AiModel, DepthMap, Ticket};
use latch_value::Value;
use latch_value::number::js_round;
use std::collections::{HashMap, VecDeque};

/// `getDefaultModel(task)` with nothing picked, for the tasks the ported nodes use.
const DEFAULTS: &[(&str, &str)] = &[("depth-estimation", "onnx-community/depth-anything-v2-small")];

fn key(task: &str, model: &str) -> String {
    let model = if model.is_empty() { DEFAULTS.iter().find(|(t, _)| *t == task).map_or("", |(_, m)| m) } else { model };
    format!("{task}:{model}")
}

/// fakeAi.ts's `fakeDepth`: each pixel's Rec. 601 luma of the noise, rounded.
pub fn fake_depth(source: &str, width: u32, height: u32, n: Ticket) -> Vec<f64> {
    let noise = super::net::read_noise(&format!("{source}@{width}x{height}#depth{n}"), (width * height * 4) as usize);
    noise
        .chunks_exact(4)
        .map(|p| js_round(0.299 * f64::from(p[0]) + 0.587 * f64::from(p[1]) + 0.114 * f64::from(p[2])))
        .collect()
}

pub struct ReplayAi {
    models: HashMap<String, AiModel>,
    /// A story's: estimates fail with this.
    pub depth_fail: Option<String>,
    requests: Ticket,
    /// A story's: how many frames on an answer lands.
    pub land_frames: u32,
    /// Waiting to land, in order, each with the frames left.
    queued: Vec<(u32, Ticket, Result<DepthMap, String>)>,
    landed: HashMap<Ticket, Result<DepthMap, String>>,
    /// The clock read as answers landed, not yet taken.
    pub perf: VecDeque<f64>,
}

impl Default for ReplayAi {
    fn default() -> Self {
        ReplayAi {
            models: HashMap::new(),
            depth_fail: None,
            requests: 0,
            land_frames: 1,
            queued: Vec::new(),
            landed: HashMap::new(),
            perf: VecDeque::new(),
        }
    }
}

impl ReplayAi {
    /// A story's `aiModel`: loaded, loading, or neither (`null`).
    pub fn set_model(&mut self, task: &str, model: &str, state: Option<&str>) {
        let k = key(task, model);
        match state {
            Some("loaded") => self.models.insert(k, AiModel::Loaded),
            Some("loading") => self.models.insert(k, AiModel::Loading),
            Some(other) => panic!("recording: a model {other}"),
            None => self.models.remove(&k),
        };
    }

    pub fn model(&self, task: &str, model: &str) -> AiModel {
        self.models.get(&key(task, model)).copied().unwrap_or(AiModel::Absent)
    }

    /// A frame begins: what's due lands, in the order asked: how many.
    pub fn land(&mut self) -> usize {
        let mut n = 0;
        for (frames, t, answer) in std::mem::take(&mut self.queued) {
            let frames = frames.saturating_sub(1);
            if frames == 0 {
                self.landed.insert(t, answer);
                n += 1;
            } else {
                self.queued.push((frames, t, answer));
            }
        }
        n
    }

    pub fn answer(&mut self, ticket: Ticket) -> Option<Result<DepthMap, String>> {
        self.landed.remove(&ticket)
    }

    /// An estimate of `source` (`texture#…`, `image-data#…`) asked: its ticket and the call as the
    /// fake logs it.
    pub fn estimate(&mut self, source: &str, width: u32, height: u32, model: &str) -> (Ticket, Value) {
        assert_eq!(
            self.model("depth-estimation", model),
            AiModel::Loaded,
            "an estimate of a model not loaded (the fake refuses one)"
        );
        self.requests += 1;
        let n = self.requests;
        let (answer, logged) = match &self.depth_fail {
            Some(message) => {
                let mut m = latch_value::Map::new();
                m.insert("error".into(), Value::from(message.as_str()));
                (Err(message.clone()), Value::object(m))
            }
            None => {
                let data = fake_depth(source, width, height, n);
                let bytes: Vec<u8> = data.iter().map(|v| *v as u8).collect();
                let hash = latch_gfx::presets::bytes_hash(&bytes);
                (Ok(DepthMap { width, height, channels: 1, data }), Value::from(hash))
            }
        };
        self.queued.push((self.land_frames.max(1), n, answer));
        let call = Value::array(vec![
            "aiDepth".into(),
            Value::Num(n as f64),
            Value::from(model),
            Value::from(source),
            Value::Num(f64::from(width)),
            Value::Num(f64::from(height)),
            logged,
        ]);
        (n, call)
    }
}
