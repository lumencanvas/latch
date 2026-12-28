//! The AI service for a native host (docs/agents/plans/HOSTS_2026-12-23.md §3.4): the browser's
//! AI worker (services/ai/ai.worker.ts) on ONNX Runtime, the engine transformers.js runs, with
//! the same ONNX files from the same hub.
//!
//! Each model loads on a thread of its own, walking the CPU rungs of the app's ladder
//! (`native/defs/ai-models.json`), and then runs what's asked of it in order: one run a model
//! at a time, as the browser's worker does, different models side by side. What finishes lands
//! when a frame starts ([`AiHost::frame_start`]), as the worker's messages do between frames.
//! What each task does around the model (preprocessing, the post-processing, the answer's
//! shape) is transformers.js's, ported in the task's module.

mod chat;
mod depth;
mod generate;
mod hub;
mod image;
mod notes;
mod onnx;
// Every op transformers.js has, those no task here uses yet with the rest.
#[allow(dead_code)]
mod ops_graphs;
mod quantised;
mod runtime;
mod sam;
mod seq2seq;
mod stems;
mod table;
mod text;
mod vad;
mod vision;
mod vlm;
mod whisper;
mod yolo;

// What another host of models loads its own with (latch-host-voice).
pub use hub::{Fetch, Progress};
pub use onnx::{Graph, Tensorish};
pub use runtime::VERSION as ONNX_RUNTIME;

use latch_core::host::{AiHost, Frame};
use latch_core::net::{AiModel, DepthMap, Detector, Ticket};
use latch_value::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::sync::mpsc::{Receiver, Sender, channel};

/// A loaded model's place: its task and id.
type Key = (String, String);

/// What a model's thread is asked.
enum Job {
    Depth(Ticket, Frame),
    Infer {
        ticket: Ticket,
        method: String,
        args: Vec<Value>,
        image: Option<Frame>,
    },
    Detect {
        ticket: Ticket,
        frame: Frame,
        threshold: f64,
        iou: f64,
    },
    Transcribe {
        ticket: Ticket,
        audio: Vec<f32>,
    },
    Vad {
        ticket: Ticket,
        key: String,
        frames: Vec<f32>,
    },
    /// A stream's state dropped; nothing answers.
    VadRelease(String),
    Midi {
        ticket: Ticket,
        mono: Vec<f32>,
        opts: Value,
    },
    Segment {
        ticket: Ticket,
        frame: Frame,
        ask: sam::Ask,
        reuse: bool,
        key: String,
    },
    Stems {
        ticket: Ticket,
        left: Vec<f32>,
        right: Vec<f32>,
        quality: String,
        stopped: Arc<AtomicBool>,
    },
}

impl Job {
    fn ticket(&self) -> Ticket {
        match self {
            Job::Depth(t, _)
            | Job::Infer { ticket: t, .. }
            | Job::Detect { ticket: t, .. }
            | Job::Transcribe { ticket: t, .. }
            | Job::Vad { ticket: t, .. }
            | Job::Midi { ticket: t, .. }
            | Job::Stems { ticket: t, .. }
            | Job::Segment { ticket: t, .. } => *t,
            Job::VadRelease(_) => 0,
        }
    }
}

enum Answer {
    Depth(Result<DepthMap, String>),
    Value(Result<Value, String>),
}

impl Answer {
    /// `job`'s answer when it can't run: `e`.
    fn failed(job: &Job, e: String) -> Answer {
        match job {
            Job::Depth(..) => Answer::Depth(Err(e)),
            _ => Answer::Value(Err(e)),
        }
    }
}

/// What a model's thread tells the service.
enum Note {
    Progress(Key, f64),
    Loaded(Key),
    Failed(Key, String),
    Answer(Ticket, Answer),
    /// A job's own progress (`onProgress(percent)`).
    Work(Ticket, f64),
}

enum State {
    Loading(f64),
    Loaded,
    Failed(String),
}

struct Slot {
    state: State,
    jobs: Sender<Job>,
}

/// A loaded model, as its task runs it.
trait Task {
    fn depth(&mut self, _frame: &Frame) -> Result<DepthMap, String> {
        Err("This model doesn't estimate depth".into())
    }
    fn infer(&mut self, method: &str, _args: &[Value], _image: Option<&Frame>) -> Result<Value, String> {
        Err(format!("{method} isn't in the native AI service yet"))
    }
    fn detect(&mut self, _frame: &Frame, _threshold: f64, _iou: f64) -> Result<Value, String> {
        Err("This model doesn't detect objects".into())
    }
    fn transcribe(&mut self, _audio: &[f32]) -> Result<Value, String> {
        Err("This model doesn't recognise speech".into())
    }
    fn vad_probs(&mut self, _key: &str, _frames: &[f32]) -> Result<Value, String> {
        Err("This model doesn't detect voices".into())
    }
    fn vad_release(&mut self, _key: &str) {}
    fn audio_to_midi(&mut self, _mono: &[f32], _opts: &Value, _report: &mut dyn FnMut(f64)) -> Result<Value, String> {
        Err("This model doesn't hear notes".into())
    }
    fn separate_stems(
        &mut self,
        _left: &[f32],
        _right: &[f32],
        _quality: &str,
        _stopped: &AtomicBool,
        _report: &mut dyn FnMut(f64),
    ) -> Result<Value, String> {
        Err("This model doesn't split songs".into())
    }
    fn segment(&mut self, _frame: &Frame, _ask: &sam::Ask, _reuse: bool, _key: &str) -> Result<Value, String> {
        Err("This model doesn't segment pictures".into())
    }
}

impl Task for sam::Sam {
    fn segment(&mut self, frame: &Frame, ask: &sam::Ask, reuse: bool, key: &str) -> Result<Value, String> {
        sam::Sam::segment(self, frame, ask, reuse, key)
    }
}

impl Task for stems::Stems {
    fn separate_stems(
        &mut self,
        left: &[f32],
        right: &[f32],
        quality: &str,
        stopped: &AtomicBool,
        report: &mut dyn FnMut(f64),
    ) -> Result<Value, String> {
        self.split(left, right, quality, stopped, report)
    }
}

impl Task for notes::AudioToMidi {
    fn audio_to_midi(&mut self, mono: &[f32], opts: &Value, report: &mut dyn FnMut(f64)) -> Result<Value, String> {
        self.convert(mono, opts, report)
    }
}

impl Task for vad::Vad {
    fn vad_probs(&mut self, key: &str, frames: &[f32]) -> Result<Value, String> {
        let probs = self.probs(key, frames)?;
        Ok(Value::Array(std::sync::Arc::new(probs.into_iter().map(Value::Num).collect())))
    }
    fn vad_release(&mut self, key: &str) {
        self.release(key);
    }
}

impl Task for text::Embed {
    fn infer(&mut self, method: &str, args: &[Value], _image: Option<&Frame>) -> Result<Value, String> {
        match method {
            "extractFeatures" => self.embed(&string_arg(args)),
            _ => Err(format!("{method} isn't a feature extractor's")),
        }
    }
}

impl Task for vision::ImageClassifier {
    fn infer(&mut self, method: &str, args: &[Value], image: Option<&Frame>) -> Result<Value, String> {
        match method {
            // `classifyImage(imageData, topK)`: `{ top_k: topK ?? 5 }`.
            "classifyImage" => {
                let top_k = match args.get(1) {
                    None | Some(Value::Undefined | Value::Null) => Value::Num(5.0),
                    Some(v) => v.clone(),
                };
                self.classify(image.ok_or(NO_PICTURE)?, &top_k)
            }
            _ => Err(format!("{method} isn't an image classifier's")),
        }
    }
}

impl Task for vision::ObjectDetector {
    fn detect(&mut self, frame: &Frame, threshold: f64, _iou: f64) -> Result<Value, String> {
        vision::ObjectDetector::detect(self, frame, threshold)
    }
}

impl Task for seq2seq::Text2Text {
    fn infer(&mut self, method: &str, args: &[Value], _image: Option<&Frame>) -> Result<Value, String> {
        match method {
            // `text2text(input, options)`: `options?.maxLength`.
            "text2text" => {
                let max = match args.get(1) {
                    Some(Value::Object(o)) => o.get("maxLength").cloned().unwrap_or(Value::Undefined),
                    _ => Value::Undefined,
                };
                self.generate(&string_arg(args), &max).map(Value::Str)
            }
            _ => Err(format!("{method} isn't a text-to-text model's")),
        }
    }
}

impl Task for vlm::Vlm {
    fn infer(&mut self, method: &str, args: &[Value], image: Option<&Frame>) -> Result<Value, String> {
        let frame = image.ok_or(NO_PICTURE)?;
        match method {
            "captionImage" => self.generate(frame, "Describe this image in one short sentence.", 48).map(Value::Str),
            // `instruction || 'What action should be taken?'`, and
            // `Math.max(1, Math.min(512, Math.floor(maxNewTokens || 64)))`.
            "visionAction" => {
                let instruction = match args.get(1) {
                    Some(v) if v.truthy() => latch_value::number::to_js_string(v),
                    _ => "What action should be taken?".into(),
                };
                let max = match args.get(2) {
                    Some(v) if v.truthy() => latch_value::number::to_number(v).floor(),
                    _ => 64.0,
                };
                let max = latch_value::number::js_max(1.0, latch_value::number::js_min(512.0, max));
                self.generate(frame, &instruction, max as usize).map(Value::Str)
            }
            _ => Err(format!("{method} isn't a vision-language model's")),
        }
    }
}

impl Task for seq2seq::Moonshine {
    fn transcribe(&mut self, audio: &[f32]) -> Result<Value, String> {
        seq2seq::Moonshine::transcribe(self, audio).map(Value::Str)
    }
}

impl Task for seq2seq::Caption {
    fn infer(&mut self, method: &str, _args: &[Value], image: Option<&Frame>) -> Result<Value, String> {
        match method {
            "captionImage" => self.caption(image.ok_or(NO_PICTURE)?).map(Value::Str),
            // The worker hands a plain pipeline to `vlmGenerate`, which needs a processor.
            "visionAction" => Err("This model captions pictures; it doesn't follow instructions".into()),
            _ => Err(format!("{method} isn't a captioning model's")),
        }
    }
}

impl Task for whisper::Whisper {
    fn transcribe(&mut self, audio: &[f32]) -> Result<Value, String> {
        whisper::Whisper::transcribe(self, audio).map(Value::Str)
    }
}

impl Task for yolo::Yolo {
    fn detect(&mut self, frame: &Frame, threshold: f64, iou: f64) -> Result<Value, String> {
        yolo::Yolo::detect(self, frame, threshold, iou)
    }
}

impl Task for depth::Depth {
    fn depth(&mut self, frame: &Frame) -> Result<DepthMap, String> {
        self.estimate(frame)
    }
}

impl Task for text::Classify {
    fn infer(&mut self, method: &str, args: &[Value], _image: Option<&Frame>) -> Result<Value, String> {
        match method {
            "analyzeSentiment" => self.classify(&string_arg(args)),
            _ => Err(format!("{method} isn't a text classifier's")),
        }
    }
}

/// The first argument as the worker reads a string (`String(x)` of what isn't one).
fn string_arg(args: &[Value]) -> String {
    args.first().map(latch_value::number::to_js_string).unwrap_or_else(|| "undefined".into())
}

impl Task for generate::Generator {
    fn infer(&mut self, method: &str, args: &[Value], _image: Option<&Frame>) -> Result<Value, String> {
        match method {
            "generateText" => {
                let options = args.get(1);
                let number = |k: &str| match options {
                    Some(Value::Object(o)) => match o.get(k) {
                        Some(Value::Undefined | Value::Null) | None => None,
                        Some(v) => Some(latch_value::number::to_number(v)),
                    },
                    _ => None,
                };
                let text = self.generate_text(&string_arg(args), number("maxLength"), number("temperature"))?;
                Ok(Value::Str(text))
            }
            _ => Err(format!("{method} isn't a text generator's")),
        }
    }
}

/// `task`'s model loaded at precision `dtype`.
fn load_task(task: &str, fetch: &mut hub::Fetch<'_>, dtype: &table::Dtype) -> Result<Box<dyn Task>, String> {
    match task {
        YOLO => {
            let url = fetch.model;
            Ok(Box::new(yolo::Yolo::new(onnx::Graph::file(&fetch.whole(url)?)?)))
        }
        // The pipeline's `model.config.model_type`.
        "automatic-speech-recognition" => match fetch.json("config.json")?["model_type"].as_str() {
            Some("moonshine") => Ok(Box::new(seq2seq::Moonshine::load(fetch, dtype)?)),
            _ => Ok(Box::new(whisper::Whisper::load(fetch, dtype)?)),
        },
        "image-to-text" => Ok(Box::new(seq2seq::Caption::load(fetch, dtype)?)),
        "text-generation" => Ok(Box::new(generate::Generator::load(fetch, dtype)?)),
        "depth-estimation" => Ok(Box::new(depth::Depth::load(fetch, dtype)?)),
        "sentiment-analysis" | "text-classification" => Ok(Box::new(text::Classify::load(fetch, dtype)?)),
        "feature-extraction" => Ok(Box::new(text::Embed::load(fetch, dtype)?)),
        "vlm" => Ok(Box::new(vlm::Vlm::load(fetch, dtype)?)),
        VAD => Ok(Box::new(vad::Vad::new(onnx::Graph::file(&fetch.pinned(vad::URL, vad::SHA256)?)?))),
        MIDI => Ok(Box::new(notes::AudioToMidi::new(onnx::Graph::file(&fetch.pinned(notes::URL, notes::SHA256)?)?))),
        STEMS => {
            let (url, sha) = stems::pin(fetch.model.strip_prefix("htdemucs-").unwrap_or_default());
            Ok(Box::new(stems::Stems::new(onnx::Graph::file(&fetch.pinned(&url, sha)?)?)?))
        }
        "text2text-generation" => Ok(Box::new(seq2seq::Text2Text::load(fetch, dtype)?)),
        "janus" => Err("Janus-Pro isn't in the native AI service yet".into()),
        "image-classification" => Ok(Box::new(vision::ImageClassifier::load(fetch, dtype)?)),
        "object-detection" => Ok(Box::new(vision::ObjectDetector::load(fetch, dtype)?)),
        "mask-generation" => Ok(Box::new(sam::Sam::load(fetch, dtype)?)),
        _ => Err(format!("The native AI service doesn't run {task} models yet")),
    }
}

/// The slot of the raw YOLO sessions (`detectYolo`), keyed by the weights' URL.
const YOLO: &str = "yolo";
/// The slot of Silero VAD (`vadProbs`), the worker's task name for it.
const VAD: &str = "vad";
/// Basic Pitch's (`audioToMidi`).
const MIDI: &str = "audio-to-midi";
/// htdemucs' (`separateStems`), one a quality.
const STEMS: &str = "stems";

/// A model's thread: it loads the model, walking its CPU rungs, then answers its jobs in order.
fn model_thread(key: Key, jobs: Receiver<Job>, notes: Sender<Note>) {
    let (task, id) = (&key.0, &key.1);
    let mut entry = table::model(id);
    if [YOLO, VAD, MIDI, STEMS].contains(&task.as_str()) {
        // One file at its URL: no precisions to walk.
        entry.cpu.truncate(1);
    }
    let mut report = |p: f64| {
        let _ = notes.send(Note::Progress(key.clone(), p));
    };
    let mut failure = format!("{id} has no precision that runs on the CPU");
    let mut loaded = None;
    for dtype in &entry.cpu {
        let mut fetch = hub::Fetch { model: id, progress: hub::Progress::default(), report: &mut report };
        match load_task(task, &mut fetch, dtype) {
            Ok(t) => {
                loaded = Some(t);
                break;
            }
            Err(e) => failure = e,
        }
    }
    let Some(mut model) = loaded else {
        let _ = notes.send(Note::Failed(key.clone(), failure.clone()));
        for job in jobs {
            if !matches!(job, Job::VadRelease(_)) {
                let _ = notes.send(Note::Answer(job.ticket(), Answer::failed(&job, failure.clone())));
            }
        }
        return;
    };
    let _ = notes.send(Note::Loaded(key.clone()));
    for job in jobs {
        let ticket = job.ticket();
        let failed = Answer::failed(&job, String::new());
        // A model's bug answers its job with what went wrong, not with silence.
        let run = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match job {
            Job::Depth(_, frame) => Some(Answer::Depth(model.depth(&frame))),
            Job::Infer { method, args, image, .. } => Some(Answer::Value(model.infer(&method, &args, image.as_ref()))),
            Job::Detect { frame, threshold, iou, .. } => Some(Answer::Value(model.detect(&frame, threshold, iou))),
            Job::Transcribe { audio, .. } => Some(Answer::Value(model.transcribe(&audio))),
            Job::Vad { key, frames, .. } => Some(Answer::Value(model.vad_probs(&key, &frames))),
            Job::VadRelease(key) => {
                model.vad_release(&key);
                None
            }
            Job::Midi { mono, opts, .. } => {
                let mut report = |p: f64| {
                    let _ = notes.send(Note::Work(ticket, p));
                };
                Some(Answer::Value(model.audio_to_midi(&mono, &opts, &mut report)))
            }
            Job::Segment { frame, ask, reuse, key, .. } => {
                Some(Answer::Value(model.segment(&frame, &ask, reuse, &key)))
            }
            Job::Stems { left, right, quality, stopped, .. } => {
                let mut report = |p: f64| {
                    let _ = notes.send(Note::Work(ticket, p));
                };
                Some(Answer::Value(model.separate_stems(&left, &right, &quality, &stopped, &mut report)))
            }
        }));
        let answer = match run {
            Ok(Some(answer)) => answer,
            Ok(None) => continue,
            Err(e) => {
                let why =
                    e.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| e.downcast_ref::<String>().cloned());
                let why = format!("{id} failed: {}", why.unwrap_or_else(|| "it panicked".into()));
                match failed {
                    Answer::Depth(_) => Answer::Depth(Err(why)),
                    Answer::Value(_) => Answer::Value(Err(why)),
                }
            }
        };
        if notes.send(Note::Answer(ticket, answer)).is_err() {
            return;
        }
    }
}

/// The service. `load_on_need`: a model a node needs loads then (a host with no editor to load
/// it from, `latch run`); otherwise only when it's first used.
pub struct AiService {
    slots: HashMap<Key, Slot>,
    notes_out: Sender<Note>,
    notes: Receiver<Note>,
    landed: HashMap<Ticket, Answer>,
    next: Ticket,
    load_on_need: bool,
    said: HashSet<Key>,
    /// The call that started each YOLO or htdemucs load, which its download reports to (the
    /// browser's `onProgress` is the first call's: later calls wait on the same load).
    load_first: HashMap<Key, Ticket>,
    /// YOLO's download reports since last asked, each with its detection.
    yolo_progress: Vec<(Ticket, f64)>,
    /// Each job's newest progress since last asked.
    work: HashMap<Ticket, f64>,
    /// The separations that can be cancelled, by ticket.
    stops: HashMap<Ticket, Arc<AtomicBool>>,
}

impl AiService {
    pub fn new(load_on_need: bool) -> AiService {
        let (notes_out, notes) = channel();
        AiService {
            slots: HashMap::new(),
            notes_out,
            notes,
            landed: HashMap::new(),
            next: 0,
            load_on_need,
            said: HashSet::new(),
            load_first: HashMap::new(),
            yolo_progress: Vec::new(),
            work: HashMap::new(),
            stops: HashMap::new(),
        }
    }

    /// `key`'s slot, its thread started the first time.
    fn slot(&mut self, key: &Key) -> &mut Slot {
        let notes = self.notes_out.clone();
        self.slots.entry(key.clone()).or_insert_with(|| {
            let (jobs, asks) = channel();
            let k = key.clone();
            let name = format!("ai {}", key.1);
            let spawned = std::thread::Builder::new().name(name).spawn(move || model_thread(k, asks, notes));
            let state = match spawned {
                Ok(_) => State::Loading(0.0),
                Err(e) => State::Failed(format!("Couldn't start the model's thread: {e}")),
            };
            Slot { state, jobs }
        })
    }

    fn ticket(&mut self) -> Ticket {
        self.next += 1;
        self.next
    }

    /// `job` sent to `key`'s model; a model that couldn't load answers with why.
    fn send(&mut self, key: Key, job: Job) -> Ticket {
        let ticket = job.ticket();
        let failed = match &self.slot(&key).state {
            State::Failed(e) => Some(e.clone()),
            _ => None,
        };
        let job = match failed {
            Some(e) => Err((job, e)),
            None => self.slot(&key).jobs.send(job).map_err(|j| (j.0, "The model's thread stopped".to_owned())),
        };
        if let Err((job, e)) = job {
            let _ = self.notes_out.send(Note::Answer(ticket, Answer::failed(&job, e)));
        }
        ticket
    }
}

impl Default for AiService {
    fn default() -> Self {
        AiService::new(false)
    }
}

const NO_PICTURE: &str = "The picture couldn't be read";

/// A task's model slot, as the worker's `cacheKey(task, model)` (modelCache.ts) shares them: a
/// vision-language model is one slot for every task that asks it (`vlm`, Janus `janus`).
fn key_of(task: &str, model: &str) -> Key {
    let model = table::resolve(task, model);
    let id = model.to_lowercase();
    let janus = matches!(task, "text-to-image" | "image-text-to-text" | "image-to-text") && id.contains("janus");
    let vlm = task == "image-text-to-text"
        || (task == "image-to-text"
            && ["smolvlm", "lfm2-vl", "qwen3.5", "gemma-4", "janus"].iter().any(|m| id.contains(m)));
    let slot = if janus {
        "janus"
    } else if vlm {
        "vlm"
    } else {
        task
    };
    (slot.to_owned(), model)
}

impl AiHost for AiService {
    fn model(&mut self, task: &str, model: &str) -> AiModel {
        let key = key_of(task, model);
        match self.slots.get(&key).map(|s| &s.state) {
            Some(State::Loaded) => AiModel::Loaded,
            Some(State::Loading(_)) => AiModel::Loading,
            _ => AiModel::Absent,
        }
    }

    fn model_need(&mut self, _node: &str, need: Option<(&str, &str)>) {
        if let (true, Some((task, model))) = (self.load_on_need, need) {
            let key = key_of(task, model);
            self.slot(&key);
        }
    }

    fn model_progress(&mut self, task: &str, model: &str) -> f64 {
        let key = key_of(task, model);
        match self.slots.get(&key).map(|s| &s.state) {
            Some(State::Loading(p)) => *p,
            Some(State::Loaded) => 100.0,
            _ => 0.0,
        }
    }

    fn frame_start(&mut self) {
        while let Ok(note) = self.notes.try_recv() {
            match note {
                Note::Progress(key, p) => {
                    if let Some(Slot { state: State::Loading(at), .. }) = self.slots.get_mut(&key) {
                        if key.0 == YOLO
                            && *at != p
                            && let Some(&t) = self.load_first.get(&key)
                        {
                            self.yolo_progress.push((t, p));
                        }
                        // The worker's `progress: Math.round(f * 50)` while htdemucs downloads.
                        if key.0 == STEMS
                            && let Some(&t) = self.load_first.get(&key)
                        {
                            self.work.insert(t, latch_value::number::js_round(p / 2.0));
                        }
                        *at = p;
                    }
                }
                Note::Loaded(key) => {
                    if let Some(s) = self.slots.get_mut(&key) {
                        s.state = State::Loaded;
                    }
                }
                Note::Failed(key, e) => {
                    if self.said.insert(key.clone()) {
                        eprintln!("latch: {} ({}) didn't load: {e}", key.1, key.0);
                    }
                    if let Some(s) = self.slots.get_mut(&key) {
                        s.state = State::Failed(e);
                    }
                }
                Note::Answer(ticket, answer) => {
                    self.landed.insert(ticket, answer);
                }
                Note::Work(ticket, p) => {
                    self.work.insert(ticket, p);
                }
            }
        }
    }

    fn estimate_depth(&mut self, image: Option<&Frame>, model: &str) -> Ticket {
        let key = key_of("depth-estimation", model);
        let ticket = self.ticket();
        match image {
            Some(frame) => self.send(key, Job::Depth(ticket, frame.clone())),
            None => {
                let _ = self.notes_out.send(Note::Answer(ticket, Answer::Depth(Err(NO_PICTURE.into()))));
                ticket
            }
        }
    }

    fn depth_answer(&mut self, ticket: Ticket) -> Option<Result<DepthMap, String>> {
        match self.landed.remove(&ticket)? {
            Answer::Depth(r) => Some(r),
            Answer::Value(_) => Some(Err("The worker answered something other than a depth map".into())),
        }
    }

    fn detect(
        &mut self,
        detector: Detector,
        image: Option<&Frame>,
        model: &Value,
        threshold: &Value,
        iou: &Value,
    ) -> Ticket {
        let ticket = self.ticket();
        let Some(frame) = image else {
            let _ = self.notes_out.send(Note::Answer(ticket, Answer::Value(Err(NO_PICTURE.into()))));
            return ticket;
        };
        let or = |v: &Value, d: f64| match v {
            Value::Undefined | Value::Null => d,
            v => latch_value::number::to_number(v),
        };
        match detector {
            Detector::Yolo => {
                // `options?.threshold ?? 0.25`, `options?.iou ?? 0.45`.
                let job =
                    Job::Detect { ticket, frame: frame.clone(), threshold: or(threshold, 0.25), iou: or(iou, 0.45) };
                let key = (YOLO.to_owned(), latch_value::number::to_js_string(model));
                // A failed load isn't kept: the next detection loads again (`yoloSessions.delete`).
                if matches!(self.slots.get(&key), Some(Slot { state: State::Failed(_), .. })) {
                    self.slots.remove(&key);
                }
                if !self.slots.contains_key(&key) {
                    self.load_first.insert(key.clone(), ticket);
                }
                self.send(key, job)
            }
            Detector::Objects => {
                // `detectObjects(image, threshold = 0.5, modelId)`, the worker's `threshold ?? 0.5`.
                let task = "object-detection";
                let key = key_of(task, &latch_value::number::to_js_string(model));
                self.send(key, Job::Detect { ticket, frame: frame.clone(), threshold: or(threshold, 0.5), iou: 0.0 })
            }
        }
    }

    fn detect_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.infer_answer(ticket)
    }

    fn detect_progress(&mut self) -> Vec<(Ticket, f64)> {
        std::mem::take(&mut self.yolo_progress)
    }

    fn transcribe(&mut self, model: &str, audio: &[f32]) -> Ticket {
        const TASK: &str = "automatic-speech-recognition";
        let key = key_of(TASK, model);
        let ticket = self.ticket();
        self.send(key, Job::Transcribe { ticket, audio: audio.to_vec() })
    }

    fn vad_probs(&mut self, key: &str, frames: &[f32]) -> Ticket {
        let ticket = self.ticket();
        let job = Job::Vad { ticket, key: key.to_owned(), frames: frames.to_vec() };
        self.send((VAD.to_owned(), "silero-vad-v5".to_owned()), job)
    }

    fn vad_release(&mut self, key: &str) {
        // Only a model that is or will be there has a stream to drop.
        let slot = (VAD.to_owned(), "silero-vad-v5".to_owned());
        if let Some(Slot { state: State::Loading(_) | State::Loaded, jobs }) = self.slots.get(&slot) {
            let _ = jobs.send(Job::VadRelease(key.to_owned()));
        }
    }

    fn infer(&mut self, task: &str, model: &str, method: &str, args: &[Value], image: Option<&Frame>) -> Ticket {
        let key = key_of(task, model);
        let ticket = self.ticket();
        let job = Job::Infer { ticket, method: method.to_owned(), args: args.to_vec(), image: image.cloned() };
        self.send(key, job)
    }

    fn infer_progress(&mut self, ticket: Ticket) -> Option<f64> {
        self.work.remove(&ticket)
    }

    fn audio_to_midi(&mut self, mono: &[f32], opts: &Value) -> Ticket {
        let ticket = self.ticket();
        let job = Job::Midi { ticket, mono: mono.to_vec(), opts: opts.clone() };
        self.send((MIDI.to_owned(), "basic-pitch".to_owned()), job)
    }

    fn segment(&mut self, ask: &latch_core::net::SegmentAsk<'_>) -> Ticket {
        let ticket = self.ticket();
        let key = key_of("mask-generation", ask.model);
        let image = ask.image;
        let frame = Frame { width: image.width, height: image.height, rgba: image.rgba.clone() };
        let what = match &ask.what {
            latch_core::net::SegmentWhat::Points(p) => sam::Ask::Points(p.to_vec()),
            &latch_core::net::SegmentWhat::Everything { per_side, min_score, min_area, max_segments } => {
                sam::Ask::Everything { per_side, min_score, min_area, max_segments }
            }
        };
        self.send(key, Job::Segment { ticket, frame, ask: what, reuse: ask.reuse, key: ask.key.to_owned() })
    }

    fn separate_stems(&mut self, left: &[f32], right: &[f32], quality: &str) -> Ticket {
        let ticket = self.ticket();
        let key = (STEMS.to_owned(), stems::model_of(quality).to_owned());
        // A failed load isn't kept: the next separation loads again (`stemSessions.delete`).
        if matches!(self.slots.get(&key), Some(Slot { state: State::Failed(_), .. })) {
            self.slots.remove(&key);
        }
        if !self.slots.contains_key(&key) {
            self.load_first.insert(key.clone(), ticket);
        }
        let stopped = Arc::new(AtomicBool::new(false));
        self.stops.insert(ticket, stopped.clone());
        let job =
            Job::Stems { ticket, left: left.to_vec(), right: right.to_vec(), quality: quality.to_owned(), stopped };
        self.send(key, job)
    }

    fn infer_cancel(&mut self, ticket: Ticket) {
        if let Some(stopped) = self.stops.get(&ticket) {
            stopped.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }

    fn infer_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        let answer = self.landed.remove(&ticket)?;
        self.work.remove(&ticket);
        self.stops.remove(&ticket);
        match answer {
            Answer::Value(r) => Some(r),
            Answer::Depth(_) => Some(Err("The worker answered a depth map".into())),
        }
    }
}

#[cfg(test)]
mod look {
    use super::*;

    /// One task at one precision, for setting beside Chrome's on the same rung (ignored: it
    /// fetches the model). LATCH_AI_TASK, LATCH_AI_MODEL ('' the default), LATCH_AI_DTYPE, and
    /// LATCH_AI_PICTURE or LATCH_AI_TEXT; LATCH_AI_OUT gets a depth map as `depth.png`.
    #[test]
    #[ignore]
    fn task_at_a_precision() {
        let env = |k: &str| std::env::var(k).unwrap_or_default();
        let (task, dtype) = (env("LATCH_AI_TASK"), table::Dtype::One(env("LATCH_AI_DTYPE")));
        let (slot, model) = key_of(&task, &env("LATCH_AI_MODEL"));
        let frame = std::env::var("LATCH_AI_PICTURE").ok().map(|p| {
            let img = ::image::open(p).unwrap().to_rgba8();
            Frame::new(img.width(), img.height(), img.into_raw()).unwrap()
        });
        let text = Value::Str(env("LATCH_AI_TEXT"));
        let mut report = |_: f64| {};
        let mut fetch = hub::Fetch { model: &model, progress: hub::Progress::default(), report: &mut report };
        let mut t = load_task(&slot, &mut fetch, &dtype).unwrap();
        let answer = match task.as_str() {
            "depth-estimation" => {
                let map = t.depth(frame.as_ref().unwrap()).unwrap();
                let bytes: Vec<u8> = map.data.iter().map(|&v| v as u8).collect();
                let out = std::path::Path::new(&env("LATCH_AI_OUT")).join("depth.png");
                ::image::GrayImage::from_raw(map.width, map.height, bytes).unwrap().save(out).unwrap();
                Value::Str("depth.png".into())
            }
            "object-detection" => t.detect(frame.as_ref().unwrap(), 0.5, 0.0).unwrap(),
            "image-classification" => {
                t.infer("classifyImage", &[Value::Null, Value::Num(5.0)], frame.as_ref()).unwrap()
            }
            "feature-extraction" => t.infer("extractFeatures", &[text], None).unwrap(),
            "sentiment-analysis" => t.infer("analyzeSentiment", &[text], None).unwrap(),
            "image-to-text" => t.infer("captionImage", &[Value::Null], frame.as_ref()).unwrap(),
            "text2text-generation" => t.infer("text2text", &[text], None).unwrap(),
            _ => panic!("no look at {task} yet"),
        };
        println!("{}", latch_value::json::stringify(&answer).unwrap_or_default());
    }
}
