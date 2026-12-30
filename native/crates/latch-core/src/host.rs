//! The services a host gives the nodes beyond its connections and devices: one trait per browser
//! service (docs/agents/plans/HOSTS_2026-12-23.md §2.1).
//!
//! The nodes keep calling [`Net`](crate::net::Net), whose methods mirror the browser services
//! they called, so the replay's fake and the vectors don't change. A host that has a service
//! hands it out through the `Net` accessor for it (`Net::mediapipe_host`), and `Net`'s own methods
//! for that service forward to it. Each service is written in a crate of its own
//! (`latch-host-*`), which depends on this crate and `latch-value` only: pictures reach it as
//! [`Frame`]s, never as the host's handles.

use crate::net::{
    AiModel, AudioCategory, Cloning, DepthMap, Detector, FaceResult, FfmpegAnswer, GestureResult, HandResult,
    Live2DDrive, Live2DInfo, ModelFiles, MpDetection, PoseResult, SegmentAsk, Ticket, VoiceManner,
};
use crate::three::Three;
use latch_value::{Map, Value};
use std::sync::Arc;

/// A picture handed to a service: RGBA, 8 bits a channel, rows top first, no padding.
#[derive(Clone, PartialEq)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub rgba: Arc<[u8]>,
}

impl std::fmt::Debug for Frame {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Frame({}×{})", self.width, self.height)
    }
}

impl Frame {
    /// A frame of `width × height` from its RGBA bytes, `None` if they aren't that many.
    pub fn new(width: u32, height: u32, rgba: impl Into<Arc<[u8]>>) -> Option<Frame> {
        let rgba = rgba.into();
        (rgba.len() == width as usize * height as usize * 4).then_some(Frame { width, height, rgba })
    }
}

/// A file the host's own readers make a 3D object of: what 3D Model, Gaussian Splat and Avatar open.
#[derive(Debug)]
pub struct SceneFile<'a> {
    /// `model`, `splat` or `avatar`.
    pub kind: &'static str,
    /// Loaded when there is no `file`; as it's on the wire.
    pub url: &'a Value,
    /// A library file's id, or a sample's (an avatar's may be a URL).
    pub file: &'a str,
    /// The Format control's.
    pub format: &'a str,
}

/// A motion on the normalized skeleton every avatar has (`NamedMotion`).
#[derive(Debug, Clone, PartialEq)]
pub struct MotionClip {
    pub name: String,
    pub times: Vec<f64>,
    /// Per keyed humanoid bone: its name and `x y z w` per frame.
    pub rotations: Vec<(String, Vec<f64>)>,
    /// The hips' offsets, `x y z` per frame, in hip heights.
    pub hips: Option<Vec<f64>>,
    pub duration: f64,
}

/// How a load stands ([`SceneHost::loaded`]).
#[derive(Debug)]
pub enum SceneLoad {
    /// On its way: how much of it is here, 0 to 1.
    Waiting(f64),
    /// One of the flow's 3D objects now, which the host frees once the flow lets go of it, and what
    /// the host says of it (an avatar's licence, its parts). Told once.
    Here { root: u32, about: Map },
    /// Told once.
    Failed(String),
}

/// A host with three.js objects of its own: a page, whose TypeScript nodes and scripts take and
/// give them, and whose renderer draws them. Each of the flow's 3D objects ([`Three`]) has one there,
/// and an object the page made is one of the flow's once it's on a wire of the core's.
pub trait SceneHost: Send {
    /// The host's objects as the flow's are now: made, changed and let go of. For a value about to
    /// be read there, or a draw.
    fn show(&mut self, three: &Three);
    /// `values` go to code of the host's, which may change the objects in them. Whenever its code has
    /// run, [`SceneHost::back`] follows.
    fn lend(&mut self, three: &Three, values: &Map);
    /// The flow's objects as that code left them, with those it gave.
    fn back(&mut self, three: &mut Three);
    /// The host's own objects in the flow that nothing there has any more are let go of. `held`: those
    /// on a wire.
    fn sweep(&mut self, three: &mut Three, held: Vec<u32>);
    /// Stop: the host's own objects are its code's again.
    fn stop(&mut self, three: &mut Three);
    /// Read a file, answered through [`SceneHost::loaded`].
    fn load(&mut self, file: &SceneFile<'_>) -> Ticket;
    fn loaded(&mut self, ticket: Ticket, three: &mut Three) -> SceneLoad;
    /// A load nobody wants any more.
    fn unload(&mut self, ticket: Ticket);
    /// The frame is over: the avatars the host runs take what was said to them and move
    /// (`updateAvatars`), unless a draw had them do it, and what moved is the flow's too.
    fn settle(&mut self, three: &mut Three);
    /// Read a motion file (BVH, VMD, VRMA, FBX, glTF), told its format by `name` where its first bytes
    /// don't say.
    fn read_motions(&mut self, url: &str, name: Option<&str>) -> Ticket;
    /// The answer to `ticket` once it has one, told once.
    fn motions(&mut self, ticket: Ticket) -> Option<Result<Vec<MotionClip>, String>>;
}

/// What an Agent's run thinks with.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AgentBrain<'a> {
    /// Chrome's built-in model.
    BuiltIn,
    /// An AI Endpoint connection, by its id.
    Endpoint(&'a str),
    /// None, and why: the run says so once a goal it had to ask about is allowed.
    Missing(&'a str),
}

/// A run of an Agent node (`AgentAsk`, services/agent/agentRun.ts).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AgentAsk<'a> {
    /// The node's id: whose questions these are.
    pub owner: &'a str,
    pub goal: &'a str,
    /// The goal came in on a wire: the person is shown it, and allows it or not, before anything reads
    /// it.
    pub confirm: bool,
    /// It may change the flow, asking the person before each change. Else it only looks.
    pub may_edit: bool,
    /// Model calls, at most.
    pub calls: f64,
    pub brain: AgentBrain<'a>,
}

/// What comes of an Agent's run, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum AgentNews {
    Status(String),
    /// All it has said so far.
    Said(String),
    /// A tool it used: `{ tool, args, ok, text }`.
    Step(Value),
    /// The run is over: how, and when (`performance.now()`). The last.
    Ended {
        how: String,
        at: f64,
    },
}

/// Runs Agent nodes' goals on the flow (services/agent/agentRun.ts): the model, the tools that read and
/// change the flow, and the person asked before a change. The host holds to `confirm` and `may_edit`.
pub trait AgentHost: Send {
    fn start(&mut self, ask: &AgentAsk<'_>) -> Ticket;
    /// What came of `run` since it was last asked.
    fn news(&mut self, run: Ticket) -> Vec<AgentNews>;
    /// The run stops, a question still waiting for the person with it.
    fn stop(&mut self, run: Ticket);
}

/// What a character remembers for a message (`Recalled`, services/ai/characterMemory.ts).
#[derive(Debug, Clone, PartialEq)]
pub struct Recalled {
    /// Up to three earlier notes, none from the conversation in view.
    pub lines: Vec<String>,
    /// The message as sent: the notes under it.
    pub sent: String,
    /// What the system prompt says about those notes.
    pub note: String,
}

/// The table Store's values are kept in, so they outlive a run (IndexedDB's `store`,
/// services/data/store.ts). A row's id is its scope, a flow's id or `*` for all flows, and its
/// name, with U+001F between.
pub trait StoreHost: Send {
    fn get(&mut self, id: &str) -> Option<Value>;
    fn put(&mut self, id: &str, value: &Value);
    fn delete(&mut self, id: &str);
}

/// Values that last as long as the host does.
impl StoreHost for std::collections::HashMap<String, Value> {
    fn get(&mut self, id: &str) -> Option<Value> {
        std::collections::HashMap::get(self, id).cloned()
    }

    fn put(&mut self, id: &str, value: &Value) {
        self.insert(id.to_owned(), value.clone());
    }

    fn delete(&mut self, id: &str) {
        self.remove(id);
    }
}

/// Characters' memories (services/ai/characterMemory.ts), one per node and card, kept by the host.
/// `node`: the node that runs; `place`: the flow it's kept in and its id there ([`crate::Ctx::place`]).
pub trait MemoryHost: Send {
    /// A frame starts. `ai` is what a host with an embedding model recalls by meaning with; one with
    /// its own (the page's) needs none.
    fn frame_start(&mut self, _ai: Option<&mut dyn AiHost>) {}
    /// `node` has `character`'s memory open from now on. Said each frame, since a memory can close under
    /// it (another node's Forget).
    fn hold(&mut self, node: &str, place: (&str, &str), character: &str);
    fn let_go(&mut self, node: &str);
    /// Whether another tab or player has the memory `node` holds, so this one keeps and recalls nothing.
    fn busy(&mut self, node: &str) -> bool;
    fn forget(&mut self, node: &str, place: (&str, &str), character: &str);
    /// What there is for the last of `said`, what the person said in this conversation, answered through
    /// [`MemoryHost::recalled`]. A memory another had is tried again first. `None`: none is held.
    fn recall(&mut self, node: &str, said: &[String]) -> Option<Ticket>;
    /// The answer to `ticket` once it has one, told once: `None` in it when recalling failed.
    fn recalled(&mut self, ticket: Ticket) -> Option<Option<Recalled>>;
    fn unrecall(&mut self, ticket: Ticket);
    /// What the person said and the reply to it, remembered.
    fn keep(&mut self, node: &str, said: &str, reply: &str);
}

/// What a host without MediaPipe answers.
pub const NO_MEDIAPIPE: &str = "MediaPipe isn't in this build";

/// What a vision task is asked to look at.
#[derive(Debug, Clone, PartialEq)]
pub struct Sight {
    /// The `<video>`'s number, and its clock: a new picture has a new time.
    pub video: u32,
    pub time: Option<f64>,
    /// The frame's time.
    pub at_ms: f64,
    /// How many people a pose landmarker looks for.
    pub people: u32,
}

/// What a vision task saw.
#[derive(Debug, Clone, PartialEq)]
pub enum Saw {
    /// Up to [`Sight::people`] bodies.
    Pose(PoseResult),
    /// One face, its blendshapes and its matrix.
    Face(FaceResult),
    /// Two hands.
    Hands(HandResult),
    /// Two hands and their canned gestures.
    Gestures(GestureResult),
    /// At most 10 things, each at least 0.5 sure.
    Objects(Vec<MpDetection>),
}

/// The MediaPipe service (services/ai/MediaPipeService.ts) on a picture rather than a `<video>`:
/// each task loads on first use, once a session; times are the video's, in milliseconds, and the
/// service keeps them rising (`checkTimestampReset`). The defaults are a host without MediaPipe.
pub trait MediaPipeHost: Send {
    /// `isLoading(kind)`.
    fn loading(&mut self, _kind: &str) -> bool {
        false
    }
    /// `classifyAudio(samples, rate)`, answered through [`MediaPipeHost::audio_answer`].
    fn classify_audio(&mut self, _samples: &[f32], _rate: f64) -> Ticket {
        0
    }
    /// The answer to `ticket` once it has one, told once (as `Net::mp_audio_answer`).
    fn audio_answer(&mut self, _ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
        Some(Err(NO_MEDIAPIPE.into()))
    }
    /// A frame starts: loads and answers that finished since land now.
    fn frame_start(&mut self) {}
    /// Vision task `kind`'s load, begun if it isn't loaded: as `Net::mp_ready`.
    fn ready(&mut self, _kind: &str, _max_people: u32) -> Result<bool, String> {
        Ok(true)
    }
    /// Whether vision task `kind` looks beside the frame, at a pace of its own (as `Net::mp_paces_itself`).
    fn paces_itself(&mut self, _kind: &str) -> bool {
        false
    }
    /// Whether [`MediaPipeHost::look`] would have `kind` look at `sight`'s picture now: it's copied
    /// only then.
    fn wants(&mut self, _kind: &str, _sight: &Sight) -> bool {
        true
    }
    /// `detect…`: what `kind` sees in the picture, or what it saw last in that video where it looks beside
    /// the frame. `None`: nothing yet.
    fn look(&mut self, _kind: &str, _sight: &Sight, _picture: Option<&Frame>) -> Result<Option<Saw>, String> {
        Err(NO_MEDIAPIPE.into())
    }
}

/// A file open in the app, as File Open gives it out.
#[derive(Clone, Debug, PartialEq)]
pub struct OpenFile {
    pub name: String,
    pub size: f64,
    pub text: String,
    pub json: Value,
    pub bytes: Value,
    /// A `blob:` URL.
    pub url: String,
}

/// The app's file access (services/files/fileAccess.ts), for a host with the app around the flow:
/// its buttons pick files whether the flow plays or not, and it keeps each node's, reads them and
/// writes them.
pub trait FileService: Send {
    /// The file `node` has open: which reading of it (a new number each), and what went wrong since.
    fn opened(&mut self, node: &str) -> Option<(u64, Option<String>)>;
    /// That file.
    fn file(&mut self, node: &str) -> Option<OpenFile>;
    /// Read it again, unless that's going on already.
    fn reload(&mut self, node: &str);
    /// What Save File would write now: for its button, and for [`FileService::save`]. `data`
    /// `None`: as it was.
    fn remember(&mut self, node: &str, data: Option<&Value>, file_name: &str, format: &str);
    /// The name of the file `node` saves to, once one is chosen; else whether one must be (the
    /// browser saves in place) or each save downloads.
    fn target(&mut self, node: &str) -> Result<String, bool>;
    /// Write what [`FileService::remember`] last had by then (`file_name` with nothing
    /// remembered), once the write before it has ended.
    fn save(&mut self, node: &str, file_name: &str) -> Ticket;
    /// How a save ended, once it has.
    fn saved(&mut self, ticket: Ticket) -> Option<Result<(), String>>;
}

/// How [`ScriptHost::order`] compares text (`Intl.Collator`'s options).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Collation {
    /// None: `new Intl.Collator()`.
    Plain,
    /// `{ numeric: true, sensitivity: 'base' }`: `item2` before `item10`, case and accents ignored.
    Natural,
    /// `{ numeric: true }`.
    Numeric,
}

/// The JavaScript engine of a host that has one of its own: a page. A node whose work is
/// JavaScript's (the user's code, the format libraries, croner, an LLM's shape) or a browser
/// service's (`Intl`, `DOMParser`) asks it, where a native build brings QuickJS (latch-code), ICU4X
/// (latch-intl) and html5ever (latch-html) along.
pub trait ScriptHost: Send {
    /// Whether a format's library (`csv`, `xml`, `yaml`) is loaded (asking starts it), or why it
    /// couldn't be.
    fn format_ready(&mut self, kind: &str) -> Result<bool, String>;
    /// One of `services/data/formats.ts`'s functions, its library given: a `{ value, error }`.
    fn format(&mut self, name: &str, args: &[Value]) -> Result<Value, String>;
    /// `cronNext(pattern, new Date(from))`.
    fn cron_next(&mut self, pattern: &str, from: f64) -> Result<Option<f64>, String>;
    /// `toSchema(input)`, kept as `node`'s until its next: the schema.
    fn shape(&mut self, node: &str, input: &Value) -> Result<Value, String>;
    /// The JSON in a reply (`None` without any), and what in it doesn't fit `node`'s shape.
    fn read_shaped(&mut self, node: &str, text: &str) -> Result<Option<(Value, Vec<String>)>, String>;
    /// `node`'s Function code run once: its outputs. `time` is the frame's total time, delta and count.
    fn function(&mut self, node: &str, code: &str, inputs: &Map, controls: &Map, time: [f64; 3]) -> Map;
    /// `node`'s Expression run once: its outputs.
    fn expression(&mut self, node: &str, expression: &str, inputs: &Map, time: [f64; 3]) -> Map;
    /// `new Intl.NumberFormat(locale, …).format(value)`, or why it couldn't be made. `style`:
    /// `decimal`, `percent` or `currency`; `locale` '' is the page's.
    fn format_number(
        &mut self,
        value: f64,
        style: &str,
        currency: &str,
        decimals: f64,
        locale: &str,
    ) -> Result<String, String>;
    /// `texts` in order (a stable sort): their indices.
    fn order(&mut self, texts: &[&str], by: Collation, descending: bool) -> Vec<usize>;
    /// `selectHtml(html, selector, attribute)`.
    fn select_html(&mut self, html: &str, selector: &str, attribute: &str) -> Result<Vec<String>, String>;
}

/// What a host without a JavaScript engine of its own answers, where the build brings none.
pub const NO_SCRIPTS: &str = "This host runs no JavaScript";

/// What a host without the AI service answers.
pub const NO_AI: &str = "The AI service isn't in this build";

/// The AI service (services/ai/AIInference.ts and its worker): models load once a session, runs
/// happen off the frame and land when a frame starts ([`AiHost::frame_start`]), each told once.
/// `model` '' is the task's default. Pictures arrive read ([`Frame`]); `None` where the node's
/// picture couldn't be read. The defaults are a host without the service, answering as `Net`'s
/// own defaults do.
pub trait AiHost: Send {
    /// Where `task`'s `model` stands.
    fn model(&mut self, _task: &str, _model: &str) -> AiModel {
        AiModel::Absent
    }
    /// What `node` needs loaded (`Some((task, model))`), or that it needs nothing now.
    fn model_need(&mut self, _node: &str, _need: Option<(&str, &str)>) {}
    /// How far `model`'s download is, in percent.
    fn model_progress(&mut self, _task: &str, _model: &str) -> f64 {
        0.0
    }
    /// A frame starts: loads and runs that finished since land now.
    fn frame_start(&mut self) {}
    /// `estimateDepth(image, model)`.
    fn estimate_depth(&mut self, _image: Option<&Frame>, _model: &str) -> Ticket {
        0
    }
    fn depth_answer(&mut self, _ticket: Ticket) -> Option<Result<DepthMap, String>> {
        Some(Err(NO_AI.into()))
    }
    /// `detectYolo` or `detectObjects` on `image` (`model`, `threshold`, `iou` as the node gave them).
    fn detect(
        &mut self,
        _detector: Detector,
        _image: Option<&Frame>,
        _model: &Value,
        _threshold: &Value,
        _iou: &Value,
    ) -> Ticket {
        0
    }
    fn detect_answer(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        Some(Err(NO_AI.into()))
    }
    /// What the YOLO downloads reported since last asked, each with its detection.
    fn detect_progress(&mut self) -> Vec<(Ticket, f64)> {
        Vec::new()
    }
    /// A loaded model's worker `method` on `args`; `image` the picture an `{ image, width, height }`
    /// argument names, read.
    fn infer(&mut self, _task: &str, _model: &str, _method: &str, _args: &[Value], _image: Option<&Frame>) -> Ticket {
        0
    }
    /// The answer to an `infer`, `segment`, `transcribe`, `vad_probs`, `audio_to_midi` or
    /// `separate_stems` ticket.
    fn infer_answer(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        Some(Err(NO_AI.into()))
    }
    fn infer_progress(&mut self, _ticket: Ticket) -> Option<f64> {
        None
    }
    fn infer_cancel(&mut self, _ticket: Ticket) {}
    fn segment(&mut self, _ask: &SegmentAsk<'_>) -> Ticket {
        0
    }
    fn transcribe(&mut self, _model: &str, _audio: &[f32]) -> Ticket {
        0
    }
    fn audio_to_midi(&mut self, _mono: &[f32], _opts: &Value) -> Ticket {
        0
    }
    fn separate_stems(&mut self, _left: &[f32], _right: &[f32], _quality: &str) -> Ticket {
        0
    }
    fn vad_probs(&mut self, _key: &str, _frames: &[f32]) -> Ticket {
        0
    }
    fn vad_release(&mut self, _key: &str) {}
}

/// A text for a voice to say.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VoiceSay<'a> {
    pub text: &'a str,
    pub manner: VoiceManner<'a>,
}

/// What comes of a text being said, in order.
#[derive(Debug, Clone, PartialEq)]
pub enum VoiceEvent {
    /// The voice is loading, this far in percent once it's known.
    Loading(Option<f64>),
    Ready,
    /// The next part of the text, from `start` to `end` (UTF-16 units): where each of its words is,
    /// and when it's said, as a share of the part's length. Its samples follow.
    Segment {
        start: usize,
        end: usize,
        words: Vec<(usize, f64)>,
    },
    /// One channel, `rate` a second.
    Samples {
        samples: Arc<[f32]>,
        rate: u32,
    },
    SegmentEnd,
    /// It stopped there: why.
    Failed(String),
    /// Nothing more comes.
    Done,
}

/// Voices made as samples off the frame (Text to Speech's Kokoro and Zonos3 mini), which the host plays through its
/// audio graph. The defaults are a host with none.
pub trait VoiceHost: Send {
    /// Whether the person agreed to what Kokoro loads.
    fn kokoro_agreed(&mut self) -> bool {
        false
    }
    /// Starts on a text, after what's asked already.
    fn say(&mut self, _say: &VoiceSay<'_>) -> Ticket {
        0
    }
    /// Who says the parts not made yet, and how (its engine stays).
    fn tune(&mut self, _ticket: Ticket, _manner: &VoiceManner<'_>) {}
    /// Makes no more of it, and forgets it.
    fn stop(&mut self, _ticket: Ticket) {}
    /// What has come of it since last asked.
    fn events(&mut self, _ticket: Ticket) -> Vec<VoiceEvent> {
        vec![VoiceEvent::Done]
    }
    /// [`Net::voice_clone`](crate::net::Net::voice_clone) and what comes of it.
    fn clone_voice(&mut self, _mono: &[f32]) -> Ticket {
        0
    }
    fn cloned(&mut self, _ticket: Ticket) -> Cloning {
        Cloning { progress: None, ended: Some(Err("this build has no voices of its own".into())) }
    }
}

/// What a host without Live2D answers.
pub const NO_LIVE2D: &str = crate::net::NO_LIVE2D;

/// The Live2D node's renderer (registry/characters/live2d/runtime.ts): views, each a model drawn
/// at its size. A load answers after the frame it's asked in at the soonest, and becomes the
/// view's model only when the node still wants it ([`Live2dHost::use_load`]). A frame is the
/// view's picture, transparent where nothing is drawn, which `Net` puts into the node's canvas
/// (the host only hands the canvas back).
pub trait Live2dHost: Send {
    /// `new Live2DView(width, height)` drawing into `canvas`: the view, or the message it threw.
    fn view(&mut self, canvas: Option<crate::canvas::CanvasId>, width: u32, height: u32) -> Result<u32, String>;
    /// `view.load(files)`.
    fn load(&mut self, view: u32, files: ModelFiles) -> Ticket;
    /// The answer to load `ticket` once it has landed: what the model has, or why it failed.
    fn loaded(&mut self, ticket: Ticket) -> Option<Result<Live2DInfo, String>>;
    /// The model load `ticket` set up becomes the view's (the one before let go of).
    fn use_load(&mut self, view: u32, ticket: Ticket);
    /// `view.play(group, index)`.
    fn play(&mut self, view: u32, group: &str, index: Option<u32>) -> bool;
    /// `view.setExpression(name)`.
    fn expression(&mut self, view: u32, name: Option<&str>);
    /// `view.frame(dt, drive, place)`: the model moved on by `dt` seconds and drawn, rows top
    /// first, with the canvas it's for; `None` for a view that doesn't exist or has no canvas.
    fn frame(&mut self, view: u32, dt: f64, drive: &Live2DDrive<'_>) -> Option<(crate::canvas::CanvasId, Frame)>;
    /// `view.unload()`.
    fn unload(&mut self, view: u32);
    /// `view.dispose()`.
    fn dispose(&mut self, view: u32);
    /// A frame starts: the loads finished since the last land now.
    fn frame_start(&mut self);
}

/// FFmpeg as services/media/ffmpeg.ts drives ffmpeg.wasm: instances numbered from 1, each with
/// its own files, one load or run waited on at a time. The browser runs FFmpeg's command line
/// compiled to wasm; a native host runs the same command line as a process, so a node's
/// arguments, files and log read the same.
pub trait FfmpegHost: Send {
    /// `new FFmpeg()`, then `load()`: the instance, its load answered by [`FfmpegHost::answer`].
    fn load(&mut self) -> u32;
    /// `ff.terminate()`: what it was answering fails with `called FFmpeg.terminate()`, and its
    /// files go.
    fn terminate(&mut self, ff: u32);
    /// `ff.writeFile(name, data)`.
    fn write(&mut self, ff: u32, name: &str, data: &[u8]) -> Result<(), String>;
    /// `ff.exec(args)`, answered by [`FfmpegHost::answer`].
    fn exec(&mut self, ff: u32, args: &[String]) -> Result<(), String>;
    /// `ff.listDir(path)`: each entry's name and whether it is a directory.
    fn list(&mut self, ff: u32, path: &str) -> Result<Vec<(String, bool)>, String>;
    /// `ff.readFile(name)`.
    fn read(&mut self, ff: u32, name: &str) -> Result<Vec<u8>, String>;
    /// `ff.deleteFile(name)`.
    fn delete(&mut self, ff: u32, name: &str) -> Result<(), String>;
    /// What the instance's load or run came to, once it has, told once (see
    /// [`crate::net::FfmpegAnswer`]).
    fn answer(&mut self, ff: u32) -> Option<FfmpegAnswer>;
    /// The progress reported since the last call, in order.
    fn progress(&mut self) -> Vec<f64>;
    /// A frame starts: what finished since the last lands now.
    fn frame_start(&mut self);
}

/// Recording as services/capture/recorder.ts does it with MediaRecorder: takes of a canvas a node
/// draws on, each made into a file once stopped, and `toBlob` PNGs of a canvas. `Net` reads each
/// take's canvas as a frame starts ([`RecorderHost::canvases`]) and hands the picture over, so a
/// host never sees the renderer.
/// A take's sound ([`Net::audio_feed`](crate::net::Net::audio_feed)): a `MediaStreamDestination`'s
/// track, as stereo blocks (left and right interleaved) at the audio context's rate, from when it
/// was asked for until it's dropped.
pub struct AudioFeed {
    pub sample_rate: f64,
    pub blocks: std::sync::mpsc::Receiver<Vec<f32>>,
}

pub trait RecorderHost: Send {
    /// `MediaRecorder.isTypeSupported(mime)`.
    fn supports(&mut self, mime: &str) -> bool;
    /// `new MediaRecorder(stream, { mimeType, videoBitsPerSecond })`, then `start(1000)`: the
    /// take, and the type it records in (`mime`, or the host's own for ''), or what it threw.
    fn start(
        &mut self,
        mime: &str,
        ask: &crate::net::RecordAsk<'_>,
        audio: Option<AudioFeed>,
    ) -> Result<(Ticket, String), String>;
    /// The live takes that want a picture of the frame starting at `now_ms` (each once a frame):
    /// the take, its canvas and the size it records at.
    fn canvases(&mut self, now_ms: f64) -> Vec<(Ticket, crate::canvas::CanvasId, u32, u32)>;
    /// A take's canvas, as it stood when the frame starting at `now_ms` began.
    fn video(&mut self, take: Ticket, frame: Frame, now_ms: f64);
    /// `recorder.stop()`: a ticket for the take's file, there at once when `now`.
    fn stop(&mut self, take: Ticket, now: bool) -> Ticket;
    /// `canvas.toBlob(cb, 'image/png')` of a canvas read (`None`: it had a side of 0): a ticket.
    fn png(&mut self, picture: Option<Frame>) -> Ticket;
    /// What a ticket gave, once it's here, told once.
    fn answer(&mut self, ticket: Ticket) -> Option<Option<Arc<latch_value::Blob>>>;
    /// A frame starts: what finished since the last lands now.
    fn frame_start(&mut self, now_ms: f64);
}

/// Where a video file is read from ([`VideoHost::open`]): a URL the host can read itself
/// (HTTP(S)), the bytes of one `Net` read (a `blob:` or `data:` URL), or a file on disk (a
/// camera played from a file).
#[derive(Debug, Clone)]
pub enum VideoSource {
    Url(String),
    Bytes(Arc<Vec<u8>>),
    File(std::path::PathBuf),
}

/// A video's sound for the audio graph (`createMediaElementSource`, [`VideoHost::sound`]):
/// stereo blocks (left and right interleaved) at the rate asked for, each from a run of the
/// decoder. A seek starts a new run. The graph plays the blocks of the latest run while the
/// video plays, at its level, and holds them while it's paused.
pub struct VideoSound {
    pub blocks: std::sync::mpsc::Receiver<(u64, Vec<f32>)>,
    pub state: Arc<VideoSoundState>,
}

/// How a video's sound is playing, shared with the audio graph's render thread.
#[derive(Debug, Default)]
pub struct VideoSoundState {
    pub playing: std::sync::atomic::AtomicBool,
    /// The decoder's latest run: blocks of an earlier one are dropped.
    pub run: std::sync::atomic::AtomicU64,
    /// The latest run whose first block is queued (or that has none to give): until then the
    /// video waits for it, as a `<video>` waits for data before its clock moves.
    pub ready: std::sync::atomic::AtomicU64,
    /// The element's volume, 0 when it's muted (an f32's bits).
    pub level: std::sync::atomic::AtomicU32,
}

/// Video Player's `<video>`s, numbered by `Net` with its cameras. A video's clock moves with the
/// frames ([`VideoHost::frame_start`]), whose new pictures `Net` hands to the renderer as a
/// camera's.
pub trait VideoHost: Send {
    /// `video.src = …`: video `n` loading, given what was written to it first.
    fn open(&mut self, n: u32, source: VideoSource, props: &crate::net::VideoProps);
    /// Its `src` emptied.
    fn close(&mut self, n: u32);
    /// How it's playing now.
    fn state(&mut self, n: u32) -> crate::net::VideoFile;
    /// `play()`.
    fn play(&mut self, n: u32);
    /// `pause()`.
    fn pause(&mut self, n: u32);
    /// A property written (see `Net::video_set`).
    fn set(&mut self, n: u32, what: &str, value: &Value);
    /// A frame starts at `now_ms`: the clocks move on, and each video with a new picture hands it
    /// to `fresh`.
    fn frame_start(&mut self, now_ms: f64, fresh: &mut dyn FnMut(u32, &Frame));
    /// Video `n`'s picture now, for a service to look at.
    fn frame(&mut self, n: u32) -> Option<Frame>;
    /// Waits up to `timeout` for video `n`'s first picture (a camera's `play()`, which gives it
    /// its size).
    fn first_picture(&mut self, n: u32, timeout: std::time::Duration) -> Option<Frame>;
    /// Video `n`'s sound from now on, at `sample_rate`, for the audio graph
    /// (`createMediaElementSource`). None for a video it doesn't have.
    fn sound(&mut self, n: u32, sample_rate: f64) -> Option<VideoSound>;
}

/// One of the system's cameras.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CameraDevice {
    /// What the system knows it by.
    pub id: String,
    /// What a person knows it by.
    pub name: String,
}

/// Takes each picture a camera films: its size, and its pixels (RGBA, rows top first).
pub type Filmed = Box<dyn FnMut(u32, u32, Vec<u8>) + Send>;

/// The system's cameras. Which of them a flow means is `Net`'s to say ([`crate::net::pick_device`]),
/// and it calls these off the frame's thread, since a camera can take seconds to answer.
pub trait CameraHost: Send + Sync {
    /// Those there are, the one it uses unless told otherwise first.
    fn cameras(&self) -> Vec<CameraDevice>;
    /// Films with `camera`, at `size` or the nearest it has, until what this gives is dropped. Else
    /// why it can't, as `getUserMedia` words it: `(name, message)`.
    fn open(&self, camera: &CameraDevice, size: (u32, u32), filmed: Filmed) -> Result<Box<dyn Send>, (String, String)>;
}

/// A picture another program shares, as it's now ([`ShareHost::receive`]).
#[derive(Debug, Clone, Default)]
pub struct Shared {
    /// Its program is there, sharing it.
    pub here: bool,
    /// The newest picture, if one came since the last ask.
    pub fresh: Option<Frame>,
}

/// Pictures shared with the other programs on this computer: Syphon on a Mac, Spout on Windows.
/// Each belongs to a node, by its id, and none of these calls waits for another program.
pub trait ShareHost: Send {
    /// The pictures there are, as a person tells them apart and a node saves them.
    fn sources(&mut self) -> Vec<String>;
    /// `node` shares a picture as `name`; what went wrong with it, if something did. True when
    /// someone is looking, so there's a use in giving one ([`ShareHost::picture`]).
    fn share(&mut self, node: &str, name: &str) -> Result<bool, String>;
    /// Its newest picture, upside down if `flip`. One still being handed on drops this one.
    fn picture(&mut self, node: &str, picture: Frame, flip: bool);
    /// The picture `source` names (empty: the first that isn't this program's own), for `node`.
    fn receive(&mut self, node: &str, source: &str, flip: bool) -> Result<Shared, String>;
    /// `node` shares and receives nothing any more.
    fn let_go(&mut self, node: &str);
    /// Hears what other programs announced, where no window's event loop does. On the main thread.
    fn pump(&mut self);
}

/// What an Emulator node's surface plays, from the node's saved controls: the system's key
/// (`nes`, `snes`… as `coreMap.ts` has them, `auto` resolved by the ROM's name) and the ROM.
#[derive(Debug, Clone)]
pub struct EmulatorSurface {
    pub core: String,
    /// The ROM's name (its extension picks the system for `auto`) and bytes; None before one is
    /// picked, as the surface's "Pick a ROM first".
    pub rom: Option<(String, Arc<Vec<u8>>)>,
    pub volume: f64,
}

/// Emulator nodes' surfaces (in the app, the node's component with its EmulatorJS loader). Natively
/// a libretro frontend. A surface is registered by its node's id, as the component registers on
/// mount; the calls mirror `Net`'s `emulator_*`.
pub trait EmulatorHost: Send {
    /// The surface for `node`, made or replaced (its ROM or system changed).
    fn register(&mut self, node: &str, surface: EmulatorSurface);
    /// Its system's key and whether a game runs (`loader.isReady()`). None if not registered.
    fn state(&mut self, node: &str) -> Option<crate::net::Emulator>;
    /// The surface's Load (`"start"`), Stop or Reset.
    fn call(&mut self, node: &str, what: &str);
    /// `simulateInput(seat, index, value)`: EmulatorJS's indices, the RetroPad's (0–15 buttons,
    /// 16–23 the sticks' half-axes at up to `0x7fff`).
    fn input(&mut self, node: &str, seat: u32, index: u32, value: f64);
    /// The game's newest picture, when one came since the last call.
    fn picture(&mut self, node: &str) -> Option<Frame>;
    /// The size of its last picture (0 × 0 before one).
    fn size(&mut self, node: &str) -> (u32, u32);
    /// Its sound from now on, at `sample_rate`, for the audio graph, once a game runs.
    fn sound(&mut self, node: &str, sample_rate: f64) -> Option<VideoSound>;
    /// The game torn down; with `remove`, the surface too.
    fn teardown(&mut self, node: &str, remove: bool);
}
