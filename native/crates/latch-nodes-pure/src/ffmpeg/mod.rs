//! registry/ffmpeg: the FFmpeg nodes, on the engine of services/media/ffmpeg.ts and the runner of
//! registry/ffmpeg/shared.ts, both here in one shared module ([`Ffmpeg`]).
//!
//! The engine runs one job at a time, in the order asked (`queue`), on one FFmpeg loaded on first
//! use (`loadEngine`). A reset (a cancelled job that was running, a crash, the last FFmpeg node
//! gone) stops that FFmpeg and moves the generation on, so a load still out when it lands is
//! stale and stopped. A job reads its source, waits for the engine, writes its file, runs, reads
//! what it wrote and deletes every file.
//!
//! The runner gives each node a job when Run fires, or when the source changes with Auto on; a
//! new job supersedes the node's last (cancelled, its result dropped). The last result is kept
//! across Stop by the node's place, so Play again with the same source and settings reuses it.
//!
//! What the page does in promise continuations between frames happens at the start of the node's
//! next run ([`Ffmpeg::pump`]), and what a run set going happens as it ends, until it waits on the
//! host (a fetch, the load, the run): the recorders settle the FFmpeg nodes the same way.

use indexmap::IndexMap;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Outputs};
use latch_value::number::{js_max, js_min, js_round, js_trim, number_to_string};
use latch_value::regexp::RegExp;
use latch_value::{Map, Value, strict_eq};
use std::collections::VecDeque;

pub mod convert;
pub mod probe;
pub mod trim;

/// This category's nodes.
pub const NODES: &[&[Ported]] = &[convert::NODES, probe::NODES, trim::NODES];

const CANCELLED: &str = "cancelled";
/// `MAX_INPUT_BYTES`.
const MAX_INPUT_BYTES: usize = 512 * 1024 * 1024;
/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;

/// `MIME`, in its order (a type names the first extension listed with it).
const MIME: &[(&str, &str)] = &[
    ("mp4", "video/mp4"),
    ("webm", "video/webm"),
    ("mov", "video/quicktime"),
    ("mkv", "video/x-matroska"),
    ("gif", "image/gif"),
    ("mp3", "audio/mpeg"),
    ("wav", "audio/wav"),
    ("ogg", "audio/ogg"),
    ("m4a", "audio/mp4"),
    ("aac", "audio/aac"),
    ("flac", "audio/flac"),
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
];

/// `mimeFor(ext)`.
pub(crate) fn mime_for(ext: &str) -> &'static str {
    MIME.iter().find(|(e, _)| *e == ext).map_or("application/octet-stream", |(_, m)| m)
}

/// `/\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(s)?.[1]?.toLowerCase()`.
fn url_ext(s: &str) -> Option<String> {
    let re = RegExp::new(r"\.([a-z0-9]{2,4})(?:[?#]|$)", "i").expect("a fixed pattern");
    let u = latch_value::jsstr::units(s);
    re.exec(&u).and_then(|m| m.group(&u, 1)).map(|e| e.to_lowercase())
}

/// `extOf(src)`: an extension FFmpeg can write, from a Blob's type or a URL's name; else `bin`.
pub(crate) fn ext_of(src: &Value) -> &'static str {
    let known = |e: &str| MIME.iter().find(|(x, _)| *x == e).map(|(x, _)| *x);
    if let Value::Blob(b) = src {
        let ty = b.mime.split(';').next().unwrap_or("");
        if let Some((e, _)) = MIME.iter().find(|(_, m)| *m == ty) {
            return e;
        }
    }
    if let Value::Str(s) = src
        && let Some(e) = url_ext(s).as_deref().and_then(known)
    {
        return e;
    }
    "bin"
}

/// `sameSource(a, b)`: the same file or URL, or two lists of the same items.
fn same_source(a: &Value, b: &Value) -> bool {
    if strict_eq(a, b) {
        return true;
    }
    match (a, b) {
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y.iter()).all(|(p, q)| strict_eq(p, q))
        }
        _ => false,
    }
}

/// `isSource(v)`: a URL, a Blob, or bytes.
pub(crate) fn is_source(v: &Value) -> bool {
    match v {
        Value::Str(s) => !s.is_empty(),
        Value::Blob(_) | Value::Bytes(_) | Value::F32(_) => true,
        _ => false,
    }
}

/// `lastError(lines)`: the last line naming a failure, without its `[component]` prefix.
pub(crate) fn last_error(lines: &[String]) -> String {
    let bad = RegExp::new("error|invalid|not found|unknown|failed|could not", "i").expect("a fixed pattern");
    let Some(line) = lines.iter().rev().find(|l| bad.test(l)) else {
        return String::new();
    };
    let prefix = RegExp::new(r"^\[[^\]]+\]\s*", "").expect("a fixed pattern");
    prefix.replace(js_trim(line), "")
}

/// What a job writes: a file of this name, or nothing.
pub(crate) enum Output {
    File(String),
    None,
}

/// A plan's `info`: what the job's log says, or why it failed.
pub(crate) type Info = fn(&[String]) -> Result<Map, String>;

/// `JobPlan`.
pub(crate) struct Plan {
    pub input: String,
    pub output: Output,
    pub ext: Option<&'static str>,
    pub args: Vec<String>,
    /// `info(log)`: what the job's log says (a probe's description), or why it failed.
    pub info: Option<Info>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum EngineState {
    Idle,
    Downloading,
    Ready,
    Error,
}

/// `EngineStatus`.
struct Status {
    state: EngineState,
    progress: f64,
    error: Option<String>,
}

/// A `loadEngine()` promise: the generation it began in, its FFmpeg, and what it came to.
struct Load {
    generation: u64,
    ff: u32,
    outcome: Option<Result<u32, String>>,
}

/// Where a job is: queued behind the running one, reading its source, waiting for the engine,
/// or running on an FFmpeg.
enum Stage {
    Queued,
    Fetching(Ticket),
    Loading(usize),
    Running(u32),
}

struct Job {
    id: u64,
    /// The node whose state hears it (that state's serial), and the state's `job` it began as.
    node: String,
    serial: u64,
    node_job: u64,
    source: Value,
    arg_key: String,
    place: Option<(String, String)>,
    plan: Plan,
    cancelled: bool,
    running: bool,
    stage: Stage,
    files: Vec<(String, Vec<u8>)>,
    written: Vec<String>,
}

/// `JobResult`.
struct JobResult {
    data: Option<Vec<u8>>,
    log: Vec<String>,
}

/// `FfmpegState`: a node's source, its job, and what it came to.
pub(crate) struct NodeState {
    serial: u64,
    source: Value,
    job: u64,
    current: Option<u64>,
    busy: bool,
    progress: f64,
    /// The result Blob and its URL.
    result: Option<(Value, String)>,
    pub(crate) info: Option<Map>,
    done: bool,
    error: Option<String>,
}

/// `lastRuns`' entry.
struct LastRun {
    source: Value,
    arg_key: String,
    blob: Option<Value>,
    info: Option<Map>,
}

/// What a node's run reads of its context before it runs (`runFfmpegNode`'s reads).
pub(crate) struct Ask {
    source: Value,
    manual: bool,
    auto: bool,
    place: Option<(String, String)>,
}

impl Ask {
    pub(crate) fn read(ctx: &mut Ctx<'_>) -> Ask {
        let source = ctx.input("source").clone();
        let manual = ctx.trig("run");
        let auto = ctx.bool("auto", true);
        let place = ctx.place().map(|(f, n)| (f.to_owned(), n.to_owned()));
        Ask { source, manual, auto, place }
    }
}

/// The engine, its jobs, and every FFmpeg node's state.
pub struct Ffmpeg {
    status: Status,
    engine: Option<usize>,
    loads: Vec<Load>,
    instance: Option<u32>,
    generation: u64,
    users: Vec<String>,
    log: Vec<String>,
    /// The running job, whose progress callback the progress events reach.
    on_progress: Option<u64>,
    jobs: VecDeque<Job>,
    next_job: u64,
    serials: u64,
    states: IndexMap<String, NodeState>,
    last_runs: IndexMap<(String, String), LastRun>,
}

impl Default for Ffmpeg {
    fn default() -> Self {
        Ffmpeg {
            status: Status { state: EngineState::Idle, progress: 0.0, error: None },
            engine: None,
            loads: Vec::new(),
            instance: None,
            generation: 0,
            users: Vec::new(),
            log: Vec::new(),
            on_progress: None,
            jobs: VecDeque::new(),
            next_job: 0,
            serials: 0,
            states: IndexMap::new(),
            last_runs: IndexMap::new(),
        }
    }
}

/// `fetch(url)`, as `toBytes` calls it: no init.
fn request(url: &str) -> Request {
    Request {
        url: url.to_owned(),
        method: Value::Undefined,
        headers: Value::Undefined,
        body: None,
        timeout: Value::Undefined,
    }
}

impl Ffmpeg {
    /// `useEngine(nodeId)`.
    fn use_engine(&mut self, id: &str) {
        if !self.users.iter().any(|u| u == id) {
            self.users.push(id.to_owned());
        }
    }

    /// `resetEngine()`.
    fn reset_engine(&mut self, net: &mut dyn Net) {
        self.generation += 1;
        if let Some(ff) = self.instance.take() {
            net.ffmpeg_terminate(ff);
        }
        self.engine = None;
        if self.status.state != EngineState::Error {
            self.status.state = EngineState::Idle;
        }
    }

    /// `loadEngine()`: the load a job awaits, begun if there's none.
    fn load_engine(&mut self, net: &mut dyn Net) -> usize {
        if let Some(l) = self.engine {
            return l;
        }
        self.status = Status { state: EngineState::Downloading, progress: 0.0, error: None };
        let ff = net.ffmpeg_load();
        self.loads.push(Load { generation: self.generation, ff, outcome: None });
        let l = self.loads.len() - 1;
        self.engine = Some(l);
        l
    }

    /// A load's answer: the FFmpeg ready, or stopped (stale, or failed), and `loading.catch`.
    fn land_load(&mut self, l: usize, answer: Result<(), String>, net: &mut dyn Net) {
        let (generation, ff) = (self.loads[l].generation, self.loads[l].ff);
        let stale = |me: &Ffmpeg| generation != me.generation;
        let outcome = match answer {
            Ok(()) if stale(self) => {
                net.ffmpeg_terminate(ff);
                Err(CANCELLED.to_owned())
            }
            Ok(()) => {
                self.instance = Some(ff);
                self.status.state = EngineState::Ready;
                self.status.progress = 1.0;
                // Every FFmpeg node went while it loaded.
                if self.users.is_empty() {
                    self.reset_engine(net);
                }
                Ok(ff)
            }
            Err(e) => {
                net.ffmpeg_terminate(ff);
                Err(if stale(self) { CANCELLED.to_owned() } else { e })
            }
        };
        if let Err(e) = &outcome {
            if self.engine == Some(l) {
                self.engine = None;
            }
            if !stale(self) {
                self.status.state = EngineState::Error;
                self.status.error = Some(e.clone());
            }
        }
        self.loads[l].outcome = Some(outcome);
    }

    /// `job.cancel()`.
    fn cancel(&mut self, job: u64, net: &mut dyn Net) {
        let Some(j) = self.jobs.iter_mut().find(|j| j.id == job) else { return };
        if j.cancelled {
            return;
        }
        j.cancelled = true;
        if j.running {
            self.reset_engine(net);
        }
    }

    /// Everything that can happen with what has arrived, in the page's order: what FFmpeg's
    /// answers set going as the frame began, then the progress it reported, then what a fetch's
    /// answer set going (the recorders settle the answers first, then the frame's events, then
    /// what those led to).
    pub(crate) fn pump(&mut self, net: &mut dyn Net) {
        self.settle(net, false);
        for p in net.ffmpeg_progress() {
            if let Some(j) = self.on_progress {
                self.progress_of(j, js_max(0.0, js_min(1.0, p)));
            }
        }
        self.settle(net, true);
    }

    /// Loads landing and jobs moving on (each finished one handing its result to its node) until
    /// all wait on the host; on a fetch too unless `fetches` says its answer may be taken.
    fn settle(&mut self, net: &mut dyn Net, fetches: bool) {
        loop {
            let mut moved = false;
            for l in 0..self.loads.len() {
                if self.loads[l].outcome.is_none()
                    && let Some(a) = net.ffmpeg_answer(self.loads[l].ff)
                {
                    self.land_load(l, a.map(|_| ()), net);
                    moved = true;
                }
            }
            if self.step(net, fetches) {
                moved = true;
            }
            if !moved {
                break;
            }
        }
    }

    /// The running job's progress callback: `(v) => { if (s.job === id) s.progress = v }`.
    fn progress_of(&mut self, job: u64, v: f64) {
        let Some(j) = self.jobs.iter().find(|j| j.id == job) else { return };
        if let Some(s) = self.states.get_mut(&j.node)
            && s.serial == j.serial
            && s.job == j.node_job
        {
            s.progress = v;
        }
    }

    /// The first job, moved on a step if it can be.
    fn step(&mut self, net: &mut dyn Net, fetches: bool) -> bool {
        let Some(job) = self.jobs.front_mut() else { return false };
        match job.stage {
            Stage::Queued => {
                if job.cancelled {
                    self.finish(Err(CANCELLED.into()), net);
                    return true;
                }
                job.running = true;
                // `inputs()`: the source's bytes (`toBytes`), always a fresh copy.
                let bytes = match &job.source {
                    Value::Str(url) => {
                        job.stage = Stage::Fetching(net.fetch(request(url)));
                        return true;
                    }
                    Value::Blob(b) => b.bytes.clone(),
                    Value::Bytes(b) => b.as_ref().clone(),
                    Value::F32(f) => f.iter().flat_map(|x| x.to_le_bytes()).collect(),
                    _ => Vec::new(),
                };
                self.read(Ok(bytes), net);
                true
            }
            Stage::Fetching(_) if !fetches => false,
            Stage::Fetching(t) => {
                let Some(f) = net.fetched(t) else { return false };
                let bytes = match f {
                    Fetched::Response { status, body, .. } if (200.0..=299.0).contains(&status) => Ok(body),
                    Fetched::Response { status, .. } => {
                        Err(format!("couldn't read the source ({})", number_to_string(status)))
                    }
                    Fetched::Failed(m) => Err(m),
                    Fetched::TimedOut => Err("This operation was aborted".into()),
                };
                self.read(bytes, net);
                true
            }
            Stage::Loading(l) => match self.loads[l].outcome.clone() {
                None => false,
                Some(Err(e)) => {
                    self.finish(Err(e), net);
                    true
                }
                Some(Ok(_)) if job.cancelled => {
                    self.finish(Err(CANCELLED.into()), net);
                    true
                }
                Some(Ok(ff)) => {
                    self.start(ff, net);
                    true
                }
            },
            Stage::Running(ff) => {
                let Some(answer) = net.ffmpeg_answer(ff) else { return false };
                self.ran(ff, answer, net);
                true
            }
        }
    }

    /// The source read: written as the plan's input, once the engine is there.
    fn read(&mut self, bytes: Result<Vec<u8>, String>, net: &mut dyn Net) {
        let bytes = match bytes {
            Ok(b) if b.len() > MAX_INPUT_BYTES => {
                Err(format!("files over {} MB are too big for FFmpeg here", MAX_INPUT_BYTES / 1024 / 1024))
            }
            other => other,
        };
        let job = self.jobs.front_mut().expect("the first job");
        match bytes {
            Err(e) => self.finish(Err(e), net),
            Ok(_) if job.cancelled => self.finish(Err(CANCELLED.into()), net),
            Ok(b) => {
                job.files = vec![(job.plan.input.clone(), b)];
                let l = self.load_engine(net);
                self.jobs.front_mut().expect("the first job").stage = Stage::Loading(l);
            }
        }
    }

    /// The files written and the run begun.
    fn start(&mut self, ff: u32, net: &mut dyn Net) {
        self.log.clear();
        let job = self.jobs.front_mut().expect("the first job");
        self.on_progress = Some(job.id);
        for (name, data) in &job.files {
            if let Err(e) = net.ffmpeg_write(ff, name, data) {
                self.after_run(ff, net);
                self.finish(Err(e), net);
                return;
            }
            job.written.push(name.clone());
        }
        match net.ffmpeg_exec(ff, &job.plan.args) {
            Ok(()) => job.stage = Stage::Running(ff),
            Err(e) => {
                let cancelled = job.cancelled;
                // It crashed: start clean next time.
                self.reset_engine(net);
                self.after_run(ff, net);
                self.finish(Err(if cancelled { CANCELLED.into() } else { e }), net);
            }
        }
    }

    /// The run's answer: what it wrote read, or why it failed.
    fn ran(&mut self, ff: u32, answer: latch_core::net::FfmpegAnswer, net: &mut dyn Net) {
        let (code, lines) = match answer {
            Err(e) => {
                let cancelled = self.jobs.front().is_some_and(|j| j.cancelled);
                self.reset_engine(net);
                self.after_run(ff, net);
                self.finish(Err(if cancelled { CANCELLED.into() } else { e }), net);
                return;
            }
            Ok(a) => a.unwrap_or((0.0, Vec::new())),
        };
        // The log listener: each line as FFmpeg wrote it, the oldest dropped past 400.
        for line in lines {
            self.log.push(line);
            if self.log.len() > 400 {
                self.log.drain(..self.log.len() - 200);
            }
        }
        let made_none = |log: &[String]| {
            let e = last_error(log);
            if e.is_empty() { format!("FFmpeg made no output (exit {})", number_to_string(code)) } else { e }
        };
        let job = self.jobs.front_mut().expect("the first job");
        let result = match &job.plan.output {
            Output::None => Ok(JobResult { data: None, log: self.log.clone() }),
            Output::File(name) => match net.ffmpeg_read(ff, name) {
                Ok(d) => {
                    job.written.push(name.clone());
                    Ok(JobResult { data: Some(d), log: self.log.clone() })
                }
                Err(_) => Err(made_none(&self.log)),
            },
        };
        self.after_run(ff, net);
        self.finish(result, net);
    }

    /// `finally`: no progress callback, and the job's files deleted if its FFmpeg is the one.
    fn after_run(&mut self, ff: u32, net: &mut dyn Net) {
        self.on_progress = None;
        if self.instance == Some(ff) {
            let job = self.jobs.front().expect("the first job");
            for name in &job.written {
                let _ = net.ffmpeg_delete(ff, name);
            }
        }
    }

    /// The first job done: its result to its node (`job.result.then … .catch … .finally`).
    fn finish(&mut self, result: Result<JobResult, String>, net: &mut dyn Net) {
        let job = self.jobs.pop_front().expect("the first job");
        let Some(s) = self.states.get_mut(&job.node) else { return };
        if s.serial != job.serial || s.job != job.node_job {
            return;
        }
        match result.and_then(|r| match job.plan.info {
            Some(info) => info(&r.log).map(|i| (r, Some(i))),
            None => Ok((r, None)),
        }) {
            Ok((r, info)) => {
                let blob = match (r.data, job.plan.ext) {
                    (Some(d), Some(ext)) => Some(Value::blob(mime_for(ext), d)),
                    _ => None,
                };
                if let Some(b) = &blob {
                    if let Some((_, url)) = s.result.take() {
                        net.object_url_revoke(&url);
                    }
                    let url = net.object_url(b);
                    s.result = Some((b.clone(), url));
                }
                if let Some(i) = &info {
                    s.info = Some(i.clone());
                }
                if let Some(place) = job.place {
                    self.last_runs.shift_remove(&place);
                    self.last_runs.insert(place, LastRun { source: job.source, arg_key: job.arg_key, blob, info });
                }
                let s = self.states.get_mut(&job.node).expect("checked above");
                s.done = true;
                s.progress = 1.0;
            }
            Err(e) => {
                if e != CANCELLED {
                    s.error = Some(e);
                }
            }
        }
        let s = self.states.get_mut(&job.node).expect("checked above");
        s.busy = false;
        s.current = None;
    }

    /// `runFfmpegNode(ctx, argsKey, plan, usable, needs)`: a job when Run fires, or when the source
    /// changes with Auto on; the last result reused for the same source and settings.
    pub(crate) fn run_node(
        &mut self,
        id: &str,
        ask: Ask,
        arg_key: String,
        plan: impl FnOnce(&Value) -> Plan,
        net: &mut dyn Net,
    ) {
        self.use_engine(id);
        if !self.states.contains_key(id) {
            self.serials += 1;
            let s = NodeState {
                serial: self.serials,
                source: Value::Undefined,
                job: 0,
                current: None,
                busy: false,
                progress: 0.0,
                result: None,
                info: None,
                done: false,
                error: None,
            };
            self.states.insert(id.to_owned(), s);
        }
        let s = self.states.get_mut(id).expect("made above");
        let src = ask.source;
        let changed = !same_source(&src, &s.source);
        if changed {
            s.source = src.clone();
        }
        let go = ask.manual || (changed && ask.auto && is_source(&src));
        if !go {
            return;
        }
        if !is_source(&src) {
            s.error = Some("connect a file, a recording or a URL to Source".into());
            return;
        }
        let last = ask.place.as_ref().and_then(|p| self.last_runs.get(p));
        if !ask.manual
            && let Some(last) = last
            && same_source(&last.source, &src)
            && last.arg_key == arg_key
        {
            // Same source and settings as last time (Play again): the result reused.
            if let Some(b) = &last.blob
                && s.result.is_none()
            {
                s.result = Some((b.clone(), net.object_url(b)));
            }
            s.info = last.info.clone();
            return;
        }
        if let Some(c) = s.current {
            self.cancel(c, net);
        }
        let s = self.states.get_mut(id).expect("made above");
        s.job += 1;
        s.busy = true;
        s.progress = 0.0;
        s.error = None;
        self.next_job += 1;
        let job = Job {
            id: self.next_job,
            node: id.to_owned(),
            serial: s.serial,
            node_job: s.job,
            plan: plan(&src),
            source: src,
            arg_key,
            place: ask.place,
            cancelled: false,
            running: false,
            stage: Stage::Queued,
            files: Vec::new(),
            written: Vec::new(),
        };
        s.current = Some(job.id);
        self.jobs.push_back(job);
    }

    /// `ffmpegOutputs(s, engineState, engineProgress)`, Done read once.
    pub(crate) fn outputs(&mut self, id: &str) -> Outputs {
        let (state, progress) = (self.status.state, self.status.progress);
        let s = self.states.get_mut(id).expect("run_node made it");
        let done = std::mem::take(&mut s.done);
        let loading = s.busy && state == EngineState::Downloading;
        let pct = |p: f64| number_to_string(js_round(p * 100.0));
        let failed = s.error.as_deref().is_some_and(|e| !e.is_empty());
        let status = if loading {
            if progress < 1.0 {
                format!("downloading FFmpeg (first use only) {}%", pct(progress))
            } else {
                "starting FFmpeg".into()
            }
        } else if s.busy {
            format!("working {}%", pct(s.progress))
        } else if failed {
            "failed".into()
        } else if s.result.is_some() || s.info.is_some() {
            "done".into()
        } else {
            "waiting for a source".into()
        };
        let mut out = Outputs::new();
        out.insert("file".into(), s.result.as_ref().map_or(Value::Null, |(b, _)| b.clone()));
        out.insert("url".into(), Value::from(s.result.as_ref().map_or("", |(_, u)| u.as_str())));
        out.insert("progress".into(), Value::Num(if loading { 0.0 } else { s.progress }));
        out.insert("busy".into(), Value::Bool(s.busy));
        out.insert("done".into(), Value::Num(if done { TRIGGER } else { 0.0 }));
        out.insert("status".into(), Value::Str(status));
        out.insert("error".into(), Value::from(s.error.as_deref().unwrap_or("")));
        out
    }

    /// The node's state (after [`Ffmpeg::run_node`]).
    pub(crate) fn state(&self, id: &str) -> &NodeState {
        &self.states[id]
    }

    /// `ffmpegState`'s `dispose`: the result's URL freed, the job stopped.
    fn dispose_state(&mut self, id: &str, net: &mut dyn Net) {
        let Some(mut s) = self.states.shift_remove(id) else { return };
        if let Some((_, url)) = s.result.take() {
            net.object_url_revoke(&url);
        }
        if let Some(c) = s.current.take() {
            self.cancel(c, net);
        }
    }
}

impl Shared for Ffmpeg {
    /// Stop: every node's state disposed (the engine stays, and the results kept by place).
    fn dispose_all(&mut self, net: &mut dyn Net) {
        for id in self.states.keys().cloned().collect::<Vec<_>>() {
            self.dispose_state(&id, net);
        }
    }

    /// The engine's users first (it stops with the last), then the states of nodes gone.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        self.users.retain(|u| valid(u));
        if self.users.is_empty() && self.instance.is_some() {
            self.reset_engine(net);
        }
        for id in self.states.keys().filter(|id| !valid(id)).cloned().collect::<Vec<_>>() {
            self.dispose_state(&id, net);
        }
    }

    /// `ffmpeg-results`: a kept result goes with its flow's node.
    fn gc_places(&mut self, alive: &dyn Fn(&str, &str) -> bool, _net: &mut dyn Net) {
        self.last_runs.retain(|(f, n), _| alive(f, n));
    }
}

/// A node's run on the engine: what landed first, the runner, the outputs, then what the run set
/// going. `plan` makes the job for a source.
pub(crate) fn run(
    ctx: &mut Ctx<'_>,
    arg_key: String,
    plan: impl FnOnce(&Value) -> Plan,
) -> Result<(Outputs, Option<Map>), latch_core::NodeError> {
    let id = ctx.node_id.to_owned();
    let ask = Ask::read(ctx);
    let (ff, net, _) = ctx.shared_net::<Ffmpeg>();
    let Some(net) = net else {
        return Err(latch_core::NodeError::new("the FFmpeg nodes run with a host"));
    };
    ff.pump(net);
    ff.run_node(&id, ask, arg_key, plan, net);
    let out = ff.outputs(&id);
    let info = ff.state(&id).info.clone();
    ff.settle(net, true);
    Ok((out, info))
}
