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
mod onnx;
// Every op transformers.js has, those no task here uses yet with the rest.
#[allow(dead_code)]
mod ops_graphs;
mod runtime;
mod table;
mod text;

pub use runtime::VERSION as ONNX_RUNTIME;

use latch_core::host::{AiHost, Frame};
use latch_core::net::{AiModel, DepthMap, Ticket};
use latch_value::Value;
use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{Receiver, Sender, channel};

/// A loaded model's place: its task and id.
type Key = (String, String);

/// What a model's thread is asked.
enum Job {
    Depth(Ticket, Frame),
    Infer { ticket: Ticket, method: String, args: Vec<Value>, image: Option<Frame> },
}

impl Job {
    fn ticket(&self) -> Ticket {
        match self {
            Job::Depth(t, _) | Job::Infer { ticket: t, .. } => *t,
        }
    }
}

enum Answer {
    Depth(Result<DepthMap, String>),
    Value(Result<Value, String>),
}

/// What a model's thread tells the service.
enum Note {
    Progress(Key, f64),
    Loaded(Key),
    Failed(Key, String),
    Answer(Ticket, Answer),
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
fn load_task(
    task: &str,
    fetch: &mut hub::Fetch<'_>,
    dtype: &table::Dtype,
    entry: &table::Model,
) -> Result<Box<dyn Task>, String> {
    match task {
        "text-generation" => Ok(Box::new(generate::Generator::load(fetch, dtype, entry)?)),
        "depth-estimation" => Ok(Box::new(depth::Depth::load(fetch, dtype)?)),
        "sentiment-analysis" | "text-classification" => Ok(Box::new(text::Classify::load(fetch, dtype)?)),
        _ => Err(format!("The native AI service doesn't run {task} models yet")),
    }
}

/// A model's thread: it loads the model, walking its CPU rungs, then answers its jobs in order.
fn model_thread(key: Key, jobs: Receiver<Job>, notes: Sender<Note>) {
    let (task, id) = (&key.0, &key.1);
    let entry = table::model(id);
    let mut report = |p: f64| {
        let _ = notes.send(Note::Progress(key.clone(), p));
    };
    let mut failure = format!("{id} has no precision that runs on the CPU");
    let mut loaded = None;
    for dtype in &entry.cpu {
        let mut fetch = hub::Fetch { model: id, progress: hub::Progress::default(), report: &mut report };
        match load_task(task, &mut fetch, dtype, &entry) {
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
            let answer = match job {
                Job::Depth(..) => Answer::Depth(Err(failure.clone())),
                Job::Infer { .. } => Answer::Value(Err(failure.clone())),
            };
            let _ = notes.send(Note::Answer(job.ticket(), answer));
        }
        return;
    };
    let _ = notes.send(Note::Loaded(key.clone()));
    for job in jobs {
        let (ticket, answer) = match job {
            Job::Depth(t, frame) => (t, Answer::Depth(model.depth(&frame))),
            Job::Infer { ticket, method, args, image } => {
                (ticket, Answer::Value(model.infer(&method, &args, image.as_ref())))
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
            let answer = match job {
                Job::Depth(..) => Answer::Depth(Err(e)),
                Job::Infer { .. } => Answer::Value(Err(e)),
            };
            let _ = self.notes_out.send(Note::Answer(ticket, answer));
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

impl AiHost for AiService {
    fn model(&mut self, task: &str, model: &str) -> AiModel {
        let key = (task.to_owned(), table::resolve(task, model));
        match self.slots.get(&key).map(|s| &s.state) {
            Some(State::Loaded) => AiModel::Loaded,
            Some(State::Loading(_)) => AiModel::Loading,
            _ => AiModel::Absent,
        }
    }

    fn model_need(&mut self, _node: &str, need: Option<(&str, &str)>) {
        if let (true, Some((task, model))) = (self.load_on_need, need) {
            let key = (task.to_owned(), table::resolve(task, model));
            self.slot(&key);
        }
    }

    fn model_progress(&mut self, task: &str, model: &str) -> f64 {
        let key = (task.to_owned(), table::resolve(task, model));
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
            }
        }
    }

    fn estimate_depth(&mut self, image: Option<&Frame>, model: &str) -> Ticket {
        let key = ("depth-estimation".to_owned(), table::resolve("depth-estimation", model));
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

    fn infer(&mut self, task: &str, model: &str, method: &str, args: &[Value], image: Option<&Frame>) -> Ticket {
        let key = (task.to_owned(), table::resolve(task, model));
        let ticket = self.ticket();
        let job = Job::Infer { ticket, method: method.to_owned(), args: args.to_vec(), image: image.cloned() };
        self.send(key, job)
    }

    fn infer_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        match self.landed.remove(&ticket)? {
            Answer::Value(r) => Some(r),
            Answer::Depth(_) => Some(Err("The worker answered a depth map".into())),
        }
    }
}
