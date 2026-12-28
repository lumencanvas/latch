//! The AI service as tests/helpers/fakeAi.ts is: no model loaded unless the recording says
//! (`aiModel`), each depth estimate the luma of noise made as the fake makes it, logged with the
//! answer's hash (or the story's error), each detection boxes made of noise as the fake makes
//! them (or the story's boxes, or its error), the answers landing when the recording says
//! (`aiLanded`, with the clock read as they did), or as each frame starts in a flow.

use latch_core::net::{AiModel, DepthMap, DetectAsk, Detector, Ticket};
use latch_value::number::js_round;
use latch_value::{Map, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};

/// `getDefaultModel(task)` with nothing picked, for the tasks the ported nodes use.
const DEFAULTS: &[(&str, &str)] = &[
    ("depth-estimation", "onnx-community/depth-anything-v2-small"),
    ("object-detection", "Xenova/detr-resnet-50"),
    ("sentiment-analysis", "Xenova/distilbert-base-uncased-finetuned-sst-2-english"),
    ("text-generation", "Xenova/TinyLlama-1.1B-Chat-v1.0"),
    ("feature-extraction", "Xenova/all-MiniLM-L6-v2"),
    ("text2text-generation", "Xenova/flan-t5-small"),
    ("image-classification", "Xenova/vit-base-patch16-224"),
    ("image-text-to-text", "HuggingFaceTB/SmolVLM-256M-Instruct"),
    ("image-to-text", "HuggingFaceTB/SmolVLM-256M-Instruct"),
    ("automatic-speech-recognition", "Xenova/whisper-tiny.en"),
    ("text-to-image", "onnx-community/Janus-Pro-1B-ONNX"),
    ("mask-generation", "Xenova/slimsam-77-uniform"),
];

/// fakeAi.ts's `NOISE_LABELS`.
const NOISE_LABELS: [&str; 6] = ["person", "cup", "person", "cat", "bottle", "not-coco"];

/// fakeAi.ts's `fakeDetections`: up to three boxes read from the noise.
pub fn fake_detections(source: &str, width: u32, height: u32, n: Ticket) -> Value {
    let b = super::net::read_noise(&format!("{source}@{width}x{height}#detect{n}"), 32);
    let (w, h) = (f64::from(width), f64::from(height));
    let boxes = (0..usize::from(b[0] % 4))
        .map(|i| {
            let at = |k: usize| f64::from(b[1 + i * 6 + k]);
            let xmin = (at(2) / 255.0) * w * 0.8;
            let ymin = (at(3) / 255.0) * h * 0.8;
            let mut bx = Map::new();
            bx.insert("xmin".into(), Value::Num(xmin));
            bx.insert("ymin".into(), Value::Num(ymin));
            bx.insert("xmax".into(), Value::Num(xmin + (0.05 + (at(4) / 255.0) * 0.5) * w));
            bx.insert("ymax".into(), Value::Num(ymin + (0.05 + (at(5) / 255.0) * 0.5) * h));
            let mut d = Map::new();
            d.insert("label".into(), Value::from(NOISE_LABELS[usize::from(b[1 + i * 6]) % NOISE_LABELS.len()]));
            d.insert("score".into(), Value::Num(js_round((0.3 + (at(1) / 255.0) * 0.7) * 1e4) / 1e4));
            d.insert("box".into(), Value::object(bx));
            Value::object(d)
        })
        .collect();
    Value::array(boxes)
}

/// An answer waiting or landed.
enum Answer {
    Depth(Result<DepthMap, String>),
    Detect(Result<Value, String>),
    Infer(Result<Value, String>),
}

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
    /// A story's: what detections answer (`None`: noise).
    pub detections: Option<Value>,
    /// A story's: detections fail with this.
    pub detect_fail: Option<String>,
    /// A story's: what inferences answer (`aiAnswer`), and their failure (`aiInferFail`).
    pub infer_answer: Option<Value>,
    pub infer_fail: Option<String>,
    /// A story's: Silero fails with this (`vadFail`).
    pub vad_fail: Option<String>,
    /// Voice detection streams by key, in the order first heard of in the case.
    streams: Vec<String>,
    /// The newest call with a progress callback, which a story's `aiProgress` reports to: a YOLO
    /// detection (`true`), a picture (`generateImage`) or a recording (`audioToMidi`,
    /// `separateStems`, `cloneVoice`).
    last_progress: Option<(Ticket, bool)>,
    /// The YOLO downloads' progress reported, not yet taken.
    pub progress: Vec<(Ticket, f64)>,
    /// The pictures' progress reported, the newest of each, not yet taken.
    pub infer_progress: BTreeMap<Ticket, f64>,
    /// A story's: how many frames on an answer lands.
    pub land_frames: u32,
    /// Waiting to land, in order, each with the frames left.
    queued: Vec<(u32, Ticket, Answer)>,
    landed: HashMap<Ticket, Answer>,
    /// The clock read as answers landed, not yet taken.
    pub perf: VecDeque<f64>,
    /// `Date.now()` read as answers landed (a .mid named), not yet taken.
    pub dates: VecDeque<f64>,
}

impl Default for ReplayAi {
    fn default() -> Self {
        ReplayAi {
            models: HashMap::new(),
            depth_fail: None,
            detections: None,
            detect_fail: None,
            infer_answer: None,
            infer_fail: None,
            vad_fail: None,
            streams: Vec::new(),
            last_progress: None,
            infer_progress: BTreeMap::new(),
            progress: Vec::new(),
            requests: 0,
            land_frames: 1,
            queued: Vec::new(),
            landed: HashMap::new(),
            perf: VecDeque::new(),
            dates: VecDeque::new(),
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
        match self.landed.remove(&ticket)? {
            Answer::Depth(a) => Some(a),
            _ => panic!("another answer taken as an estimate's"),
        }
    }

    pub fn detect_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        match self.landed.remove(&ticket)? {
            Answer::Detect(a) => Some(a),
            _ => panic!("another answer taken as a detection's"),
        }
    }

    pub fn infer_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        match self.landed.remove(&ticket)? {
            Answer::Infer(a) => Some(a),
            _ => panic!("another answer taken as an inference's"),
        }
    }

    /// fakeAi.ts's `infer`: a loaded model's worker method, answered as the story says.
    pub fn infer(&mut self, task: &str, model: &str, method: &str, args: &[Value]) -> (Ticket, Value) {
        // Audio to MIDI's, Split Stems' and Clone Voice's workers load their models themselves.
        if !matches!(method, "audioToMidi" | "separateStems" | "cloneVoice") {
            assert_eq!(
                self.model(task, model),
                AiModel::Loaded,
                "{method} of a model not loaded (the fake refuses one)"
            );
        }
        let resolved = key(task, model)[task.len() + 1..].to_owned();
        self.requests += 1;
        let n = self.requests;
        let (answer, logged) = match &self.infer_fail {
            Some(message) => {
                let mut m = Map::new();
                m.insert("error".into(), Value::from(message.as_str()));
                (Err(message.clone()), Value::object(m))
            }
            None => {
                let a = self.infer_answer.clone().unwrap_or_else(|| panic!("story: {method} asked with no aiAnswer"));
                (Ok(a.clone()), a)
            }
        };
        self.queued.push((self.land_frames.max(1), n, Answer::Infer(answer)));
        if matches!(method, "generateImage" | "audioToMidi" | "separateStems" | "cloneVoice") {
            self.last_progress = Some((n, false));
        }
        let call = Value::array(vec![
            "aiInfer".into(),
            Value::Num(n as f64),
            Value::from(task),
            Value::Str(resolved),
            Value::from(method),
            Value::array(args.to_vec()),
            logged,
        ]);
        (n, call)
    }

    /// Stream `key`'s number: the order it was first heard of in the case.
    fn stream(&mut self, key: &str) -> f64 {
        let i = self.streams.iter().position(|k| k == key).unwrap_or_else(|| {
            self.streams.push(key.to_owned());
            self.streams.len() - 1
        });
        i as f64
    }

    /// fakeAi.ts `vadProbs(key, frames)`: each 512-sample frame's `fakeSileroProb`, or the story's
    /// failure; the call logged as `['aiVad', n, stream, {samples, hash}, probs]`.
    pub fn vad(&mut self, key: &str, frames: &[f32]) -> (Ticket, Value) {
        self.requests += 1;
        let n = self.requests;
        let stream = self.stream(key);
        let (answer, logged) = match &self.vad_fail {
            Some(message) => {
                let mut m = Map::new();
                m.insert("error".into(), Value::from(message.as_str()));
                (Err(message.clone()), Value::object(m))
            }
            None => {
                let probs = Value::array(frames.chunks(512).map(|f| Value::Num(silero_prob(f))).collect());
                (Ok(probs.clone()), probs)
            }
        };
        self.queued.push((self.land_frames.max(1), n, Answer::Infer(answer)));
        let call =
            Value::array(vec!["aiVad".into(), Value::Num(n as f64), Value::Num(stream), sound_arg(frames), logged]);
        (n, call)
    }

    /// `releaseVad(key)`, logged by its stream.
    pub fn vad_release(&mut self, key: &str) -> Value {
        Value::array(vec!["aiVadRelease".into(), Value::Num(self.stream(key))])
    }

    /// A story's `aiProgress`: told to the newest callback (a YOLO detection's, or a picture's).
    pub fn report_progress(&mut self, percent: f64) {
        match self.last_progress.expect("story: aiProgress with no YOLO detection or picture asked") {
            (ticket, true) => self.progress.push((ticket, percent)),
            (ticket, false) => {
                self.infer_progress.insert(ticket, percent);
            }
        }
    }

    /// A detection of `source` asked: its ticket and the call as the fake logs it.
    pub fn detect(&mut self, ask: &DetectAsk<'_>, source: &str) -> (Ticket, Value) {
        let kind = match ask.detector {
            Detector::Yolo => "yolo",
            Detector::Objects => {
                assert_eq!(
                    self.model("object-detection", &latch_value::number::to_js_string(ask.model)),
                    AiModel::Loaded,
                    "a detection of a model not loaded (the fake refuses one)"
                );
                "objects"
            }
        };
        self.requests += 1;
        let n = self.requests;
        if ask.detector == Detector::Yolo {
            self.last_progress = Some((n, true));
        }
        let (answer, logged) = match &self.detect_fail {
            Some(message) => {
                let mut m = Map::new();
                m.insert("error".into(), Value::from(message.as_str()));
                (Err(message.clone()), Value::object(m))
            }
            None => {
                let boxes =
                    self.detections.clone().unwrap_or_else(|| fake_detections(source, ask.width, ask.height, n));
                (Ok(boxes.clone()), boxes)
            }
        };
        self.queued.push((self.land_frames.max(1), n, Answer::Detect(answer)));
        let iou = if ask.detector == Detector::Yolo { ask.iou.clone() } else { Value::Null };
        let call = Value::array(vec![
            "aiDetect".into(),
            Value::Num(n as f64),
            kind.into(),
            ask.model.clone(),
            ask.threshold.clone(),
            iou,
            Value::from(source),
            Value::Num(f64::from(ask.width)),
            Value::Num(f64::from(ask.height)),
            logged,
        ]);
        (n, call)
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
                let mut m = Map::new();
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
        self.queued.push((self.land_frames.max(1), n, Answer::Depth(answer)));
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

/// fakeAi.ts `soundArg`: samples as a call logs them, their count and their bytes' hash.
pub fn sound_arg(audio: &[f32]) -> Value {
    let bytes: Vec<u8> = audio.iter().flat_map(|s| s.to_le_bytes()).collect();
    let mut m = Map::new();
    m.insert("samples".into(), Value::Num(audio.len() as f64));
    m.insert("hash".into(), Value::from(latch_gfx::presets::bytes_hash(&bytes).as_str()));
    Value::object(m)
}

/// fakeAi.ts `fakeSileroProb`: a frame's RMS (summed in doubles, in order) times 4, at most 1.
fn silero_prob(frame: &[f32]) -> f64 {
    let s = frame.iter().fold(0.0, |s, &v| s + f64::from(v) * f64::from(v));
    ((s / frame.len() as f64).sqrt() * 4.0).min(1.0)
}
