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
use latch_core::TimeZone;
use latch_core::net::{Fetched, Made, Media, Net, Request, Ticket, page_file};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Outputs};
use latch_value::number::{js_max, js_min, js_round, js_trim, number_to_string};
use latch_value::regexp::RegExp;
use latch_value::{Map, Value, strict_eq};
use std::collections::VecDeque;

pub mod convert;
pub mod extract_frames;
pub mod probe;
pub mod trim;

/// This category's nodes.
pub const NODES: &[&[Ported]] = &[convert::NODES, extract_frames::NODES, probe::NODES, trim::NODES];

const CANCELLED: &str = "cancelled";
/// `MAX_INPUT_BYTES`.
pub const MAX_INPUT_BYTES: usize = 512 * 1024 * 1024;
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
pub fn mime_for(ext: &str) -> &'static str {
    MIME.iter().find(|(e, _)| *e == ext).map_or("application/octet-stream", |(_, m)| m)
}

/// `/\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(s)?.[1]?.toLowerCase()`.
fn url_ext(s: &str) -> Option<String> {
    let re = RegExp::new(r"\.([a-z0-9]{2,4})(?:[?#]|$)", "i").expect("a fixed pattern");
    let u = latch_value::jsstr::units(s);
    re.exec(&u).and_then(|m| m.group(&u, 1)).map(|e| e.to_lowercase())
}

/// `extOf(src)`: an extension FFmpeg can write, from a Blob's type or a URL's name; else `bin`.
pub fn ext_of(src: &Value) -> &'static str {
    let known = |e: &str| MIME.iter().find(|(x, _)| *x == e).map(|(x, _)| *x);
    if let Value::Blob(b) = src {
        let ty = b.mime.split(';').next().unwrap_or("");
        if let Some((e, _)) = MIME.iter().find(|(_, m)| *m == ty) {
            return e;
        }
    }
    if let Some((mime, name_ext)) = page_file(src)
        && let Some(e) = MIME.iter().find(|(_, m)| *m == mime).map(|(e, _)| *e).or_else(|| known(name_ext))
    {
        return e;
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
pub fn is_source(v: &Value) -> bool {
    match v {
        Value::Str(s) => !s.is_empty(),
        Value::Blob(_) | Value::Bytes(_) | Value::F32(_) => true,
        _ => page_file(v).is_some(),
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

/// What a job writes: a file of this name, frames (`f00001.<ext>` on), or nothing.
pub enum Output {
    File(String),
    Frames(&'static str),
    None,
}

impl Output {
    fn made(&self) -> Made {
        match self {
            Output::File(name) => Made::File(name.clone()),
            Output::Frames(ext) => Made::Matching(format!(r"^f\d{{5}}\.{ext}$")),
            Output::None => Made::Nothing,
        }
    }
}

/// `new RegExp(`^f\\d{5}\\.${format}$`)`: a frame's name.
fn is_frame(name: &str, ext: &str) -> bool {
    let b = name.as_bytes();
    b.len() == 7 + ext.len()
        && b[0] == b'f'
        && b[1..6].iter().all(u8::is_ascii_digit)
        && b[6] == b'.'
        && &name[7..] == ext
}

/// A plan's `info`: what the job's log says, or why it failed.
pub type Info = fn(&[String]) -> Result<Map, String>;

/// `JobPlan`.
pub struct Plan {
    pub input: String,
    pub output: Output,
    pub ext: Option<&'static str>,
    pub args: Vec<String>,
    /// `args(files)`, where the files decide the arguments (a sequence's format).
    pub args_of: Option<ArgsOf>,
    /// `info(log)`: what the job's log says (a probe's description), or why it failed.
    pub info: Option<Info>,
    /// `files(src)`: the files to give FFmpeg when the source isn't one file to write as `input`
    /// (a sequence), from what was read of it.
    pub sequence: Option<Assemble>,
}

impl Plan {
    /// A job on one input file.
    pub fn new(input: String, output: Output, ext: Option<&'static str>, args: Vec<String>) -> Plan {
        Plan { input, output, ext, args, args_of: None, info: None, sequence: None }
    }
}

/// A plan's `args(files)`.
pub type ArgsOf = Box<dyn Fn(&[(String, Media)]) -> Vec<String> + Send>;

/// What was read of a sequence's source: each item of a list in turn, or the one source.
pub enum Read {
    List(Vec<Media>),
    One(Vec<u8>),
}

/// A sequence's files, named for FFmpeg, from what was read of it, in the frame clock's locale.
pub type Assemble = fn(Read, &mut dyn Net, &str) -> Result<Vec<(String, Media)>, String>;

/// What a node can run on, and what Run says when it's given something else.
pub struct Accept {
    pub usable: fn(&Value) -> bool,
    pub needs: &'static str,
}

/// A file, a recording or a URL (`isSource`).
pub const SOURCE: Accept = Accept { usable: is_source, needs: "connect a file, a recording or a URL to Source" };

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
    Reading(Reading),
    /// A sequence's list, read an item at a time: the next item, what was read, and the fetch of
    /// the item being read, if the host reads it.
    Listing {
        at: usize,
        images: Vec<Media>,
        total: usize,
        reading: Option<Reading>,
    },
    Loading(usize),
    Running(u32),
}

/// A source being read by the host: a URL fetched, or anything by the page (`toBytes`).
#[derive(Clone, Copy)]
enum Reading {
    Fetched(Ticket),
    Opened(Ticket),
}

impl Reading {
    /// `source` asked for, or its bytes when they're here. `whole`: the node reads them itself.
    fn start(source: &Value, whole: bool, net: &mut dyn Net) -> Result<Reading, Media> {
        if let Some(t) = net.media_open(source, whole) {
            return Ok(Reading::Opened(t));
        }
        match source {
            Value::Str(url) => Ok(Reading::Fetched(net.fetch(request(url)))),
            _ => Err(Media::Bytes(bytes_of(source).unwrap_or_default())),
        }
    }

    fn answer(self, net: &mut dyn Net) -> Option<Result<Media, String>> {
        match self {
            Reading::Fetched(t) => net.fetched(t).map(|f| fetched_bytes(f).map(Media::Bytes)),
            Reading::Opened(t) => net.media_opened(t),
        }
    }
}

/// A source's bytes when they're here (`toBytes` of a Blob or bytes); `None` for a URL.
fn bytes_of(v: &Value) -> Option<Vec<u8>> {
    match v {
        Value::Str(_) => None,
        Value::Blob(b) => Some(b.bytes.clone()),
        Value::Bytes(b) => Some(b.as_ref().clone()),
        Value::F32(f) => Some(f.iter().flat_map(|x| x.to_le_bytes()).collect()),
        _ => Some(Vec::new()),
    }
}

/// A fetch's answer as `toBytes` takes it.
fn fetched_bytes(f: Fetched) -> Result<Vec<u8>, String> {
    match f {
        Fetched::Response { status, body, .. } if (200.0..=299.0).contains(&status) => Ok(body),
        Fetched::Response { status, .. } => Err(format!("couldn't read the source ({})", number_to_string(status))),
        Fetched::Failed(m) => Err(m),
        Fetched::TimedOut => Err("This operation was aborted".into()),
    }
}

/// `toBytes`' limit on what it read.
fn checked(file: Media) -> Result<Media, String> {
    if file.size() > MAX_INPUT_BYTES {
        return Err(format!("files over {} MB are too big for FFmpeg here", MAX_INPUT_BYTES / 1024 / 1024));
    }
    Ok(file)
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
    files: Vec<(String, Media)>,
    written: Vec<String>,
}

/// `JobResult`.
struct JobResult {
    /// The file it wrote, as a Blob.
    data: Option<Value>,
    /// Every frame it wrote, in name order.
    files: Option<Vec<(String, Value)>>,
    log: Vec<String>,
}

/// `FrameSet`: the frames' URLs (each keeps its Blob, as the page's do) and the list of them the
/// node outputs (one list, so a kept run hands on the same one).
#[derive(Clone)]
pub(crate) struct FrameSet {
    urls: Vec<String>,
    list: Value,
}

/// `revokeFrames(f)`.
fn revoke_frames(f: Option<&FrameSet>, net: &mut dyn Net) {
    for u in f.map(|f| f.urls.as_slice()).unwrap_or_default() {
        net.object_url_revoke(u);
    }
}

/// `dropFrames(s)`.
fn drop_frames(s: &mut NodeState, net: &mut dyn Net) {
    if !s.frames_kept {
        revoke_frames(s.frames.as_ref(), net);
    }
    s.frames = None;
    s.frames_kept = false;
}

/// `setFrames(s, frames, kept)`.
fn set_frames(s: &mut NodeState, frames: FrameSet, kept: bool, net: &mut dyn Net) {
    drop_frames(s, net);
    s.frames = Some(frames);
    s.frames_kept = kept;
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
    /// Jobs that write several files (frames): each one, with a URL for image nodes.
    pub(crate) frames: Option<FrameSet>,
    /// The frames belong to the kept last run, which frees their URLs: not this state.
    frames_kept: bool,
    pub(crate) info: Option<Map>,
    done: bool,
    error: Option<String>,
}

impl NodeState {
    /// The frames' URLs (`s.frames?.urls ?? []`) and how many.
    pub(crate) fn frame_list(&self) -> (Value, usize) {
        self.frames.as_ref().map_or_else(|| (Value::array(Vec::new()), 0), |f| (f.list.clone(), f.urls.len()))
    }
}

/// `lastRuns`' entry.
struct LastRun {
    source: Value,
    arg_key: String,
    blob: Option<Value>,
    frames: Option<FrameSet>,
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
    /// The frame clock's zone, for a zip's times, and its locale, for a sequence's order.
    zone: TimeZone,
    locale: String,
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
            zone: TimeZone::utc(),
            locale: "en-US".into(),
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
        if self.status.state == EngineState::Downloading
            && let Some(l) = self.engine
        {
            self.status.progress = net.ffmpeg_downloaded(self.loads[l].ff);
        }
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
                // `inputs()`: a sequence's list read an item at a time, or the source's bytes
                // (`toBytes`, always a fresh copy).
                if job.plan.sequence.is_some() && matches!(job.source, Value::Array(_)) {
                    job.stage = Stage::Listing { at: 0, images: Vec::new(), total: 0, reading: None };
                    return true;
                }
                match Reading::start(&job.source, job.plan.sequence.is_some(), net) {
                    Ok(reading) => job.stage = Stage::Reading(reading),
                    Err(here) => self.read(Ok(here), net),
                }
                true
            }
            Stage::Reading(_) if !fetches => false,
            Stage::Reading(r) => {
                let Some(file) = r.answer(net) else { return false };
                self.read(file, net);
                true
            }
            Stage::Listing { reading: Some(_), .. } if !fetches => false,
            Stage::Listing { .. } => self.list(net),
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

    /// The source read: the plan's input (or the sequence made of it).
    fn read(&mut self, file: Result<Media, String>, net: &mut dyn Net) {
        let job = self.jobs.front().expect("the first job");
        let files = file.and_then(checked).and_then(|f| match (job.plan.sequence, f) {
            // Asked for whole.
            (Some(assemble), Media::Bytes(b)) => assemble(Read::One(b), net, &self.locale),
            (_, f) => Ok(vec![(job.plan.input.clone(), f)]),
        });
        self.inputs_ready(files, net);
    }

    /// `sequenceFiles` of a list: each item read in turn (a URL fetched), every one a source, the
    /// whole kept under FFmpeg's limit. Whether it moved.
    fn list(&mut self, net: &mut dyn Net) -> bool {
        const TOO_BIG: &str = "the frames come to over 512 MB, too big for FFmpeg here";
        let job = self.jobs.front_mut().expect("the first job");
        let Value::Array(items) = job.source.clone() else { unreachable!("a list's stage") };
        let assemble = job.plan.sequence.expect("a sequence");
        let Stage::Listing { mut at, mut images, mut total, mut reading } =
            std::mem::replace(&mut job.stage, Stage::Queued)
        else {
            unreachable!("listing")
        };
        let mut moved = false;
        let files = loop {
            let Some(item) = items.get(at) else { break assemble(Read::List(images), net, &self.locale) };
            if !is_source(item) {
                break Err("every item in the list must be an image (a URL or a file)".into());
            }
            let read = match reading.take() {
                None => match Reading::start(item, false, net) {
                    Err(here) => Ok(here),
                    Ok(r) => {
                        self.jobs.front_mut().expect("the first job").stage =
                            Stage::Listing { at, images, total, reading: Some(r) };
                        return true;
                    }
                },
                Some(r) => match r.answer(net) {
                    Some(file) => file,
                    None => {
                        self.jobs.front_mut().expect("the first job").stage =
                            Stage::Listing { at, images, total, reading: Some(r) };
                        return moved;
                    }
                },
            };
            match read.and_then(checked) {
                Err(e) => break Err(e),
                Ok(b) => {
                    total += b.size();
                    if total > MAX_INPUT_BYTES {
                        break Err(TOO_BIG.into());
                    }
                    images.push(b);
                    at += 1;
                    moved = true;
                }
            }
        };
        self.inputs_ready(files, net);
        true
    }

    /// `await inputs()` came to these files: on to the engine, unless the job was cancelled.
    fn inputs_ready(&mut self, files: Result<Vec<(String, Media)>, String>, net: &mut dyn Net) {
        let job = self.jobs.front_mut().expect("the first job");
        match files {
            Err(e) => self.finish(Err(e), net),
            Ok(_) if job.cancelled => self.finish(Err(CANCELLED.into()), net),
            Ok(files) => {
                job.files = files;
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
        let args = match &job.plan.args_of {
            Some(of) => of(&job.files),
            None => job.plan.args.clone(),
        };
        match net.ffmpeg_exec(ff, &args, &job.plan.output.made()) {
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
        let mime = job.plan.ext.map_or("", mime_for);
        let result = match &job.plan.output {
            Output::None => Ok(JobResult { data: None, files: None, log: self.log.clone() }),
            Output::File(name) => match net.ffmpeg_read(ff, name, mime) {
                Ok(d) => {
                    job.written.push(name.clone());
                    Ok(JobResult { data: Some(d), files: None, log: self.log.clone() })
                }
                Err(_) => Err(made_none(&self.log)),
            },
            Output::Frames(ext) => (|| {
                let mut names: Vec<String> = net
                    .ffmpeg_list(ff, "/")?
                    .into_iter()
                    .filter(|(n, dir)| !dir && is_frame(n, ext))
                    .map(|(n, _)| n)
                    .collect();
                names.sort();
                job.written.extend(names.iter().cloned());
                let mut files = Vec::new();
                for name in names {
                    let data = net.ffmpeg_read(ff, &name, mime)?;
                    files.push((name, data));
                }
                if files.is_empty() {
                    return Err(made_none(&self.log));
                }
                Ok(JobResult { data: None, files: Some(files), log: self.log.clone() })
            })(),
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
                let mut frames = None;
                let blob = match (r.files, r.data, job.plan.ext) {
                    (Some(files), _, Some(_)) => {
                        let urls: Vec<String> = files.iter().map(|(_, b)| net.object_url(b)).collect();
                        let list = Value::array(urls.iter().map(|u| Value::from(u.as_str())).collect());
                        let set = FrameSet { urls, list };
                        set_frames(s, set.clone(), job.place.is_some(), net);
                        frames = Some(set);
                        Some(net.ffmpeg_zip(&files).unwrap_or_else(|| {
                            let bytes: Vec<(&str, &[u8])> = files.iter().map(|(n, b)| (n.as_str(), blob(b))).collect();
                            let mut now = || net.ffmpeg_date_between_frames();
                            Value::blob("application/zip", stored_zip(&bytes, &mut now, &self.zone))
                        }))
                    }
                    (None, Some(d), Some(_)) => Some(d),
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
                    // Its frames' URLs: the new run's replace them.
                    self.forget_run(&place, net);
                    self.last_runs
                        .insert(place, LastRun { source: job.source, arg_key: job.arg_key, blob, frames, info });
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
        accept: &Accept,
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
                frames: None,
                frames_kept: false,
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
        let go = ask.manual || (changed && ask.auto && (accept.usable)(&src));
        if !go {
            return;
        }
        if !(accept.usable)(&src) {
            s.error = Some(accept.needs.into());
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
            if let Some(f) = &last.frames
                && s.frames.is_none()
            {
                set_frames(s, f.clone(), true, net);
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
        drop_frames(&mut s, net);
        if let Some(c) = s.current.take() {
            self.cancel(c, net);
        }
    }

    /// `forgetRun(key)`: the kept run gone, its frames' URLs freed.
    fn forget_run(&mut self, place: &(String, String), net: &mut dyn Net) {
        if let Some(last) = self.last_runs.shift_remove(place) {
            revoke_frames(last.frames.as_ref(), net);
        }
    }
}

impl Shared for Ffmpeg {
    fn frame_start(&mut self, net: &mut dyn Net, _now_ms: f64) {
        net.ffmpeg_frame_start();
    }

    /// What arrived is taken up as it comes: a job goes on between frames, as the page's does.
    fn between_frames(&mut self, net: &mut dyn Net, _now_ms: f64) {
        self.pump(net);
    }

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
    fn gc_places(&mut self, alive: &dyn Fn(&str, &str) -> bool, net: &mut dyn Net) {
        for place in self.last_runs.keys().filter(|(f, n)| !alive(f, n)).cloned().collect::<Vec<_>>() {
            self.forget_run(&place, net);
        }
    }
}

/// What a node's run came to, as the executor reads it right after `runFfmpegNode`: the common
/// outputs, the info, and the frames' URLs and how many.
pub struct Ran {
    pub out: Outputs,
    pub info: Option<Map>,
    pub frames: (Value, usize),
}

/// A node's run on the engine: what landed first, the runner, the outputs, then what the run set
/// going. `plan` makes the job for a source.
pub fn run(
    ctx: &mut Ctx<'_>,
    arg_key: String,
    plan: impl FnOnce(&Value) -> Plan,
    accept: &Accept,
) -> Result<Ran, latch_core::NodeError> {
    let id = ctx.node_id.to_owned();
    let ask = Ask::read(ctx);
    let (ff, net, clock) = ctx.shared_net::<Ffmpeg>();
    if let Some(c) = clock {
        ff.zone = c.time_zone().clone();
        c.locale().clone_into(&mut ff.locale);
    }
    let Some(net) = net else {
        return Err(latch_core::NodeError::new("the FFmpeg nodes run with a host"));
    };
    ff.pump(net);
    ff.run_node(&id, ask, arg_key, plan, accept, net);
    let out = ff.outputs(&id);
    let st = ff.state(&id);
    let (info, frames) = (st.info.clone(), st.frame_list());
    ff.settle(net, true);
    Ok(Ran { out, info, frames })
}

/// A Blob's bytes.
fn blob(v: &Value) -> &[u8] {
    if let Value::Blob(b) = v { &b.bytes } else { &[] }
}

/// `storedZip(files)`: the files as they are (they're PNG or JPEG already), as fflate's `Zip` of
/// `ZipPassThrough`s writes them: each local header (with a data descriptor after the data), then
/// the central directory. Each header's time is `Date.now()` as fflate reads it, in local time.
pub fn stored_zip<N: AsRef<str>, D: AsRef<[u8]>>(
    files: &[(N, D)],
    now: &mut dyn FnMut() -> f64,
    zone: &TimeZone,
) -> Vec<u8> {
    let u32le = |o: &mut Vec<u8>, v: u32| o.extend_from_slice(&v.to_le_bytes());
    let u16le = |o: &mut Vec<u8>, v: usize| o.extend_from_slice(&(v as u16).to_le_bytes());
    // `fl != filename.length`: a name with more UTF-8 bytes than UTF-16 units isn't ASCII.
    let utf8 = |name: &str| name.len() != name.encode_utf16().count();
    let mut dos = || {
        let f = latch_value::date::local_fields(now(), zone);
        let (y, m, d) = (f.year as i64 - 1980, f.month as i64 + 1, f.date as i64);
        let v = (y << 25)
            | (m << 21)
            | (d << 16)
            | ((f.hours as i64) << 11)
            | ((f.minutes as i64) << 5)
            | ((f.seconds as i64) >> 1);
        v as u32
    };
    let mut out = Vec::new();
    let mut entries = Vec::new();
    for (name, data) in files {
        let (name, data) = (name.as_ref(), data.as_ref());
        let offset = out.len();
        u32le(&mut out, 0x0403_4B50);
        out.extend_from_slice(&[20, 0, 8, if utf8(name) { 8 } else { 0 }, 0, 0]);
        u32le(&mut out, dos());
        out.extend_from_slice(&[0; 12]);
        u16le(&mut out, name.len());
        u16le(&mut out, 0);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);
        let crc = crc32(data);
        u32le(&mut out, 0x0807_4B50);
        u32le(&mut out, crc);
        u32le(&mut out, data.len() as u32);
        u32le(&mut out, data.len() as u32);
        entries.push((name, crc, data.len(), offset));
    }
    let start = out.len();
    for (name, crc, size, offset) in &entries {
        u32le(&mut out, 0x0201_4B50);
        out.extend_from_slice(&[20, 0, 20, 0, 8, if utf8(name) { 8 } else { 0 }, 0, 0]);
        u32le(&mut out, dos());
        u32le(&mut out, *crc);
        u32le(&mut out, *size as u32);
        u32le(&mut out, *size as u32);
        u16le(&mut out, name.len());
        out.extend_from_slice(&[0; 12]);
        u32le(&mut out, *offset as u32);
        out.extend_from_slice(name.as_bytes());
    }
    let central = out.len() - start;
    u32le(&mut out, 0x0605_4B50);
    out.extend_from_slice(&[0; 4]);
    u16le(&mut out, entries.len());
    u16le(&mut out, entries.len());
    u32le(&mut out, central as u32);
    u32le(&mut out, start as u32);
    out.extend_from_slice(&[0; 2]);
    out
}

/// CRC-32 (IEEE), as zip writes it.
fn crc32(data: &[u8]) -> u32 {
    static TABLE: std::sync::LazyLock<[u32; 256]> = std::sync::LazyLock::new(|| {
        std::array::from_fn(|n| (0..8).fold(n as u32, |c, _| if c & 1 == 1 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 }))
    });
    !data.iter().fold(!0u32, |c, b| TABLE[((c ^ u32::from(*b)) & 0xff) as usize] ^ (c >> 8))
}
