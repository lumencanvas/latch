//! The connections a host gives nodes: src/renderer/engine/connection.ts, and the handles of
//! services/connections/ConnectionHandle.ts.
//!
//! In the TypeScript a node asks `ctx.connection()` for a handle onto an adapter the connections
//! store holds, and the adapter pushes: it calls the node's listener when a message arrives, and
//! settles a publish's promise later. Here the host is a [`Net`] and the node pulls: each frame
//! it takes what its listener kept and asks which of its publishes settled, before it does
//! anything else, so it sees what the TypeScript listener had received by then. A recorded host
//! (the replay) delivers what arrived between two frames before the second; a live one, whatever
//! arrived since the node last took.
//!
//! The capability gate of `resolveConnectionHandle` is left out: it gates community nodes, and
//! only built-in nodes run natively.

use std::collections::HashMap;
use std::sync::Arc;

use latch_value::{Map, Value};

use crate::canvas::CanvasId;
use crate::host::{Saw, Sight};
use crate::model_file::{ModelFile, ModelFormat};
use crate::shared::Shared;

/// The audio a file decodes to (`decodeAudioData`'s `AudioBuffer`): one array a channel, at
/// `sample_rate`.
#[derive(Clone, Debug, PartialEq)]
pub struct DecodedAudio {
    pub sample_rate: f64,
    pub channels: Vec<Vec<f32>>,
}

/// `ConnectionStatus`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
    Error,
}

/// The host's connections: the connections store, and what nodes hold onto through it.
///
/// Listeners and publishes are numbered by the host, across all its connections. A TypeScript
/// listener or publish is a closure over the handle it was made with, so it outlives its
/// connection: [`Net::listener_connection`] is that handle, even after the host dropped or
/// replaced the connection.
/// How Text to Speech asks a system voice to speak (`SpeechSynthesisUtterance`'s settings).
#[derive(Clone, Debug, PartialEq)]
pub struct SpeechOptions {
    pub rate: f64,
    pub pitch: f64,
    pub volume: f64,
    /// Matched case-insensitively within the voices' names; empty for the default voice.
    pub voice: String,
}

/// What makes a voice as samples (`VoiceEngine`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VoiceEngine {
    Kokoro,
    /// ZONOS3 Mini.
    Zonos,
}

impl VoiceEngine {
    /// As the app's ask has it.
    pub fn id(self) -> &'static str {
        match self {
            VoiceEngine::Kokoro => "kokoro",
            VoiceEngine::Zonos => "zonos",
        }
    }
}

/// Who speaks, and how.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct VoiceManner<'a> {
    pub engine: VoiceEngine,
    /// One of the engine's own, or a cloned voice's numbers (`zonosVoices.ts`'s `zonosVoiceOf`).
    pub voice: &'a str,
    /// Zonos's alone, else empty.
    pub language: &'a str,
    pub mood: &'a str,
    /// 1 is its own pace.
    pub rate: f64,
}

/// What a node asks of its voice in a frame ([`Net::voice`]).
pub struct VoiceAsk<'a> {
    pub manner: VoiceManner<'a>,
    pub volume: f64,
    /// Be silent now.
    pub stop: bool,
    /// Say this, cutting off what's being said.
    pub say: Option<&'a str>,
}

/// How a node's voice is going.
pub struct VoiceNow {
    pub speaking: bool,
    pub level: f64,
    pub status: String,
    /// How many characters of the text have been said.
    pub spoken: f64,
    pub error: Option<String>,
}

/// How far cloning a voice is ([`Net::voice_cloned`]).
#[derive(Default)]
pub struct Cloning {
    /// Its model's download, in percent, when it was reported since last asked.
    pub progress: Option<f64>,
    /// The voice's numbers, or why there are none.
    pub ended: Option<Result<Vec<f64>, String>>,
}

/// What an utterance reports, as its `onstart`, `onboundary` (words only), `onend` and
/// `onerror` do.
#[derive(Clone, Debug, PartialEq)]
pub enum SpeechEvent {
    /// It began, at this `performance.now()`.
    Start(f64),
    /// It reached a word: the word's first character's index in the text (UTF-16).
    Boundary(usize),
    End,
    Error,
}

/// Why a host without Syphon or Spout shares nothing.
pub const NO_SHARING: &str = "Sharing pictures with other programs needs a Mac (Syphon) or Windows (Spout)";

pub trait Net: Send {
    /// Connection `id` (`store.getAdapter(id)`), if the host has one by that id now.
    fn connection(&mut self, id: &str) -> Option<&mut dyn Connection>;
    /// The connection `listener` was made on, as it was.
    fn listener_connection(&mut self, listener: Listener) -> Option<&mut dyn Connection>;
    /// What `listener` kept since it was last asked, in order of arrival. A connection the host
    /// dropped or replaced brings its listeners nothing more.
    fn take(&mut self, listener: Listener) -> Vec<Message>;
    /// The function `onMessage` returned: the listener keeps nothing more.
    fn unlisten(&mut self, listener: Listener);
    /// Whether publish `ticket` has settled. It says so once; then the host may forget the
    /// ticket.
    fn settled(&mut self, ticket: Ticket) -> Option<Settled>;

    /// `fetch(url, init)`, sent in the background; [`Net::fetched`] says later how it ended.
    /// Fetches are numbered apart from publishes.
    fn fetch(&mut self, request: Request) -> Ticket;
    /// How fetch `ticket` ended, once (then the host may forget it).
    fn fetched(&mut self, ticket: Ticket) -> Option<Fetched>;
    /// Abort fetch `ticket` (Stop, the node deleted): it ends unreported.
    fn cancel(&mut self, ticket: Ticket);
    /// How a request through an [`Http`] handle ended, once: the response's data, or the error's
    /// message. Numbered apart from fetches and publishes.
    fn answered(&mut self, ticket: Ticket) -> Option<Result<Value, String>>;

    /// A file three's loaders fetch (FileLoader, which makes a `Request` of it): a fetch like any
    /// other, but for a host that serves the site's own files to them.
    fn fetch_file(&mut self, request: Request) -> Ticket {
        self.fetch(request)
    }

    /// The page the app is served from, which a relative URL is resolved against (`new
    /// Request(url)`): a sample's `/samples/…` is the site's. A host that serves the app's
    /// files itself names its own.
    fn page_url(&mut self) -> String {
        "https://latch.design/".into()
    }

    // ── The asset library (services/assets/AssetStorage.ts) ─────────────────────────────────────
    //
    // A node names a file in the library by id (an asset picker's value); the app's library gives
    // a URL the node then fetches. How a native host finds the files is the asset contract
    // (docs/agents/plans/ASSETS_2026-12-16.md): until it's settled, a host has no library, and
    // every id answers that the file isn't there, as a browser without it does.

    /// `assetStorageManager.getAssetUrl(id)`, asked now; [`Net::asset_answer`] says once the
    /// library has looked, which the browser's does after the frame (IndexedDB).
    fn asset_ask(&mut self, _id: &str) -> Ticket {
        0
    }
    /// The answer to ask `ticket`, once it's there: a URL, or `None` for a file the library
    /// doesn't have.
    fn asset_answer(&mut self, _ticket: Ticket) -> Option<Option<String>> {
        Some(None)
    }
    /// `assetStorageManager.uploadAsset(file)`: a new file in the library, named `name`, of type
    /// `mime`, put there in the background; [`Net::asset_added`] says how it went.
    fn asset_add(&mut self, _name: &str, _mime: &str, _bytes: &[u8]) -> Ticket {
        0
    }
    /// What adding file `ticket` came to, once: its id, or the message it failed with. A host with
    /// no library has nowhere to put it.
    fn asset_added(&mut self, _ticket: Ticket) -> Option<Result<String, String>> {
        Some(Err(NO_LIBRARY.into()))
    }

    // ── Downloads (services/capture/recorder.ts `saveFile`) ─────────────────────────────────────

    /// `saveFile(blob, name)`: a file the browser downloads. A native host writes it into its
    /// downloads folder (`--out`); one without a folder writes nothing, as a browser with downloads
    /// blocked doesn't, and nothing tells the node.
    fn save_file(&mut self, _name: &str, _bytes: &[u8]) {}

    // ── Picked files (services/files/fileAccess.ts, through browser-fs-access) ─────────────────
    //
    // File Open's Open file… and Save File's Choose file… ask the person: only a file they pick is
    // ever read or written, and a picked file is found again by its name (the browser's handle).
    // Where the app is around the flow, its buttons and its service do all of this whether the flow
    // plays or not ([`Net::file_service`]); the calls here are for the nodes alone.
    // A native host stands for the click with `latch run --pick <node>=<path>`: that node's
    // picker answers with the path, at its first frame ([`Net::file_picked_up_front`]). A host
    // with no picks cancels every picker.

    /// The app's own file access, where the app is around the flow.
    fn file_service(&mut self) -> Option<&mut dyn crate::host::FileService> {
        None
    }
    /// The host's own three.js objects: a page's.
    fn scene_host(&mut self) -> Option<&mut dyn crate::host::SceneHost> {
        None
    }
    /// Runs for Agent nodes, where the host has the flow open in an editor and a person to ask.
    fn agent_host(&mut self) -> Option<&mut dyn crate::host::AgentHost> {
        None
    }
    /// What characters remember from one conversation to the next, where the host keeps it: a page.
    fn memory_host(&mut self) -> Option<&mut dyn crate::host::MemoryHost> {
        None
    }
    /// The host's own JavaScript engine: a page's.
    fn script_host(&mut self) -> Option<&mut dyn crate::host::ScriptHost> {
        None
    }
    /// Keep the engine running around `at` (ms since 1970; `None`: no longer), when `node` is due:
    /// a page that's hidden stops its frames (`ScheduleWake.arm`; `now` is the frame's clock). A
    /// host whose frames don't stop has nothing to hold.
    fn wake_for(&mut self, _node: &str, _at: Option<f64>, _now: f64) {}
    /// What [`Net::wake_for`] was for has happened (`ScheduleWake.fired`).
    fn woke(&mut self, _node: &str) {}
    /// `latch run --pick` named this node (its id in its flow): its picker answers as if clicked
    /// at its first frame. The browser never does.
    fn file_picked_up_front(&self, _node: &str) -> bool {
        false
    }
    /// Open file…'s picker (`fileOpen`), offering `extensions` (none: any file): the file read,
    /// `Ok(None)` when cancelled, or the message the picker failed with.
    fn file_open(&mut self, _node: &str, _extensions: &[String]) -> Result<Option<PickedFile>, String> {
        Ok(None)
    }
    /// The folder picked with `node`'s button, kept by the host while it runs. None on a host with
    /// no folder picker.
    fn folder_picked(&mut self, _node: &str) -> Option<PickedFolder> {
        None
    }
    /// The file at `path` in a picked folder, answered by [`Net::fetched`] as a request would be.
    /// None if the folder is gone or has no such file.
    fn folder_file(&mut self, _source: &str, _path: &str) -> Option<Ticket> {
        None
    }
    /// The file picked as `name` read again through its handle (`handle.getFile()`): Reload.
    fn file_read(&mut self, _node: &str, _name: &str) -> Result<PickedFile, String> {
        Err(FILE_GONE.into())
    }
    /// Whether the browser saves in place (`'showSaveFilePicker' in window`: Chrome, Edge, the
    /// desktop app). Elsewhere each Save downloads ([`Net::save_file`]).
    fn file_saves_in_place(&self, _node: &str) -> bool {
        false
    }
    /// The Save picker (`showSaveFilePicker`) suggesting `suggested`: the name picked (a new file
    /// is made empty; one there keeps what it has), `Ok(None)` when cancelled.
    fn file_save_pick(&mut self, _node: &str, _suggested: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    /// The file picked as `name` written in place (`createWritable`). `check` reads it first, as
    /// `fileSave` does with a handle picked earlier, and fails if it can't.
    fn file_write(&mut self, _node: &str, _name: &str, _bytes: &[u8], _check: bool) -> Result<(), String> {
        Err(FILE_GONE.into())
    }
    /// `URL.createObjectURL(blob)`: a URL a player or an image node can load it from, until
    /// revoked ([`Net::object_url_revoke`]). Empty on a host that can't serve one.
    fn object_url(&mut self, _blob: &Value) -> String {
        String::new()
    }
    /// `URL.revokeObjectURL(url)` of a picked file's URL ([`PickedFile::url`]), or of
    /// [`Net::object_url`]'s.
    fn object_url_revoke(&mut self, _url: &str) {}

    // ── FFmpeg (services/media/ffmpeg.ts: ffmpeg.wasm in a page, the bundled ffmpeg natively) ───
    //
    // Instances numbered by the host from 1, each with its own files. One call waits on an
    // instance at a time, a load or a run, answered by [`Net::ffmpeg_answer`].

    /// The FFmpeg service, where the host has one: the `ffmpeg_*` calls below go to it.
    fn ffmpeg_host(&mut self) -> Option<&mut dyn crate::host::FfmpegHost> {
        None
    }
    /// `new FFmpeg()`, its log and progress heard, then `load()`: the instance.
    fn ffmpeg_load(&mut self) -> u32 {
        self.ffmpeg_host().map_or(0, |h| h.load())
    }
    /// `ff.terminate()`: what it was still answering fails (`called FFmpeg.terminate()`).
    fn ffmpeg_terminate(&mut self, ff: u32) {
        if let Some(h) = self.ffmpeg_host() {
            h.terminate(ff);
        }
    }
    /// How much of FFmpeg itself has come, 0 to 1, where `ff`'s load downloads it.
    fn ffmpeg_downloaded(&mut self, _ff: u32) -> f64 {
        0.0
    }
    /// `ff.writeFile(name, data)`. A page's fails with the run it's written for.
    fn ffmpeg_write(&mut self, ff: u32, name: &str, data: &Media) -> Result<(), String> {
        let Media::Bytes(data) = data else { return Err(NO_FFMPEG.into()) };
        self.ffmpeg_host().map_or_else(|| Err(NO_FFMPEG.into()), |h| h.write(ff, name, data))
    }
    /// `ff.exec(args)`, answered by [`Net::ffmpeg_answer`]. `made`: what is read of it after, which
    /// a page, whose reads take time, has read by the answer.
    fn ffmpeg_exec(&mut self, ff: u32, args: &[String], _made: &Made) -> Result<(), String> {
        self.ffmpeg_host().map_or_else(|| Err(NO_FFMPEG.into()), |h| h.exec(ff, args))
    }
    /// `ff.listDir(path)`: each entry's name and whether it is a directory.
    fn ffmpeg_list(&mut self, ff: u32, path: &str) -> Result<Vec<(String, bool)>, String> {
        self.ffmpeg_host().map_or_else(|| Err(NO_FFMPEG.into()), |h| h.list(ff, path))
    }
    /// `ff.readFile(name)`, as a Blob of type `mime`.
    fn ffmpeg_read(&mut self, ff: u32, name: &str, mime: &str) -> Result<Value, String> {
        self.ffmpeg_host().map_or_else(|| Err(NO_FFMPEG.into()), |h| h.read(ff, name)).map(|b| Value::blob(mime, b))
    }
    /// `storedZip(files)` of the frames just read, where the page has their bytes. `None`: they're
    /// the node's, which zips them.
    fn ffmpeg_zip(&mut self, _files: &[(String, Value)]) -> Option<Value> {
        None
    }
    /// A job's source, read by the page: a Blob or bytes it has, or what a URL holds. It stays
    /// there, unless the node reads it itself (`whole`). `None`: no page, and the node reads it.
    fn media_open(&mut self, _source: &Value, _whole: bool) -> Option<Ticket> {
        None
    }
    /// What that came to, once.
    fn media_opened(&mut self, _ticket: Ticket) -> Option<Result<Media, String>> {
        None
    }
    /// `ff.deleteFile(name)`.
    fn ffmpeg_delete(&mut self, ff: u32, name: &str) -> Result<(), String> {
        self.ffmpeg_host().map_or_else(|| Err(NO_FFMPEG.into()), |h| h.delete(ff, name))
    }
    /// What the instance's load or run came to, once it has: a load `Ok(None)`, a run its exit
    /// code and the log lines it wrote, a failure its message.
    fn ffmpeg_answer(&mut self, ff: u32) -> Option<FfmpegAnswer> {
        match self.ffmpeg_host() {
            Some(h) => h.answer(ff),
            None => Some(Err(NO_FFMPEG.into())),
        }
    }
    /// The progress the instances reported since the last call (`progress` events), in order.
    fn ffmpeg_progress(&mut self) -> Vec<f64> {
        self.ffmpeg_host().map_or_else(Vec::new, |h| h.progress())
    }
    /// A frame begins (before any node runs): a host that answers as frames begin lands what's due.
    fn ffmpeg_frame_start(&mut self) {
        if let Some(h) = self.ffmpeg_host() {
            h.frame_start();
        }
    }
    /// `Date.now()` as what an answer set going reads it, between frames (a zip's times): the
    /// recording's readings in a replay, the wall clock live.
    fn ffmpeg_date_between_frames(&mut self) -> f64 {
        self.date_between_frames()
    }

    // ── Recording (services/capture/recorder.ts, pngSequence.ts; MediaRecorder in the app) ──────
    //
    // A take records a canvas the node draws on (Record Video's) and audio streams (each a
    // `MediaStreamDestination` of the graph, [`Net::audio_new`]); its file comes once it's stopped,
    // as a later frame begins (as the browser's `stop` event is a task), or at once for a button
    // that waits for it. A PNG of a canvas (`toBlob`) comes the same way.

    /// Whether the app is around the flow and holds the recorders' takes ([`Net::deck_held`] says
    /// why; services/capture/audioTakes.ts and videoTakes.ts). Without it the nodes record with the
    /// calls below.
    fn holds_takes(&self) -> bool {
        false
    }
    /// A frame of a recorder node's take, held by the app: what it shows, or what the frame threw.
    fn take_frame(&mut self, _node: &str, _frame: &TakeFrame<'_>) -> Result<TakeNow, String> {
        Err(NO_RECORDER.into())
    }
    /// The recorder, where the host has one: the `record_*` calls below go to it.
    fn recorder_host(&mut self) -> Option<&mut dyn crate::host::RecorderHost> {
        None
    }
    /// `new MediaRecorder(stream, { mimeType, videoBitsPerSecond })`, then `start(1000)`: the take
    /// and the type it records in (`pickMime`'s: the first of the host's that it takes, or ''
    /// for its own), or what it threw.
    fn record_start(&mut self, ask: &RecordAsk<'_>) -> Result<(Ticket, String), String> {
        if self.recorder_host().is_none() {
            return Err(NO_RECORDER.into());
        }
        // A MediaRecorder records its stream's first audio track.
        let audio = ask.audio.first().and_then(|d| self.audio_feed(d));
        let Some(h) = self.recorder_host() else { return Err(NO_RECORDER.into()) };
        let types = if ask.canvas.is_some() { RECORDER_TYPES } else { RECORDER_AUDIO_TYPES };
        let mime = types.iter().find(|t| h.supports(t)).copied().unwrap_or("");
        h.start(mime, ask, audio)
    }
    /// A `MediaStreamDestination`'s track read from now on, for a take's sound. None from a host
    /// without audio.
    fn audio_feed(&mut self, _destination: &str) -> Option<crate::host::AudioFeed> {
        None
    }
    /// `recorder.stop()`: a ticket for the take's file; `now` when a button's action waits for it.
    fn record_stop(&mut self, take: Ticket, now: bool) -> Ticket {
        self.recorder_host().map_or(take, |h| h.stop(take, now))
    }
    /// `canvas.toBlob(cb, 'image/png')` of a `width` × `height` canvas: a ticket for its PNG.
    fn record_png(&mut self, canvas: CanvasId, width: f64, height: f64) -> Ticket {
        if self.recorder_host().is_none() {
            return 0;
        }
        let (w, h) = (width as u32, height as u32);
        let picture = (w > 0 && h > 0).then(|| {
            let read = self.gfx().and_then(|g| g.canvas_read(canvas, Ok([0, 0, i64::from(w), i64::from(h)])));
            // A renderer that can't read gives a blank canvas, as the read does.
            read.and_then(|r| crate::host::Frame::new(r.width, r.height, r.rgba))
                .or_else(|| crate::host::Frame::new(w, h, vec![0; w as usize * h as usize * 4]))
        });
        self.recorder_host().map_or(0, |r| r.png(picture.flatten()))
    }
    /// What a ticket gave, once it's here: a take's file (the Blob `record()` makes of its parts,
    /// typed as the recorder was, else as `video/webm`), or a PNG (`None`: the canvas had a side of
    /// 0, which `toBlob` answers with null).
    fn record_answer(&mut self, ticket: Ticket) -> Option<Option<Arc<latch_value::Blob>>> {
        self.recorder_host().and_then(|h| h.answer(ticket))
    }
    /// A frame begins at `now_ms` (before any node runs): each take gets its canvas as the last
    /// frame left it, and what's due lands. Safe to call more than once a frame.
    fn record_frame_start(&mut self, now_ms: f64) {
        let Some(h) = self.recorder_host() else { return };
        for (take, canvas, w, h) in h.canvases(now_ms) {
            let read = self.gfx().and_then(|g| g.canvas_read(canvas, Ok([0, 0, i64::from(w), i64::from(h)])));
            if let Some(frame) = read.and_then(|r| crate::host::Frame::new(r.width, r.height, r.rgba))
                && let Some(r) = self.recorder_host()
            {
                r.video(take, frame, now_ms);
            }
        }
        if let Some(h) = self.recorder_host() {
            h.frame_start(now_ms);
        }
    }
    /// `Date.now()` as what a file that came set going reads it, between frames (its name, a
    /// zip's times): the recording's readings in a replay, the wall clock live.
    fn record_date_between_frames(&mut self) -> f64 {
        self.date_between_frames()
    }

    // ── Store's table (services/data/store.ts; IndexedDB's `store` table in the app) ────────────
    //
    // Rows by id (`<scope>\u{1f}<key>`), each a value as IndexedDB keeps it. A host with no table
    // fails every read, as a browser without IndexedDB does (private mode): values then last for
    // the session, in the Store nodes' cache.

    /// `db.store.get(id)`, asked now; [`Net::store_got`] says once the table has looked (after the
    /// frame, in the app).
    fn store_get(&mut self, _id: &str) -> Ticket {
        0
    }
    /// How read `ticket` went, once it has: what the row held when asked, or none, or a failure.
    fn store_got(&mut self, _ticket: Ticket) -> Option<StoreRead> {
        Some(StoreRead::Failed)
    }
    /// `db.store.put({ id, scope, key, value, updatedAt })`, sent now; a failure is only logged.
    fn store_put(&mut self, _id: &str, _value: &Value) {}
    /// `db.store.delete(id)`, sent now.
    fn store_delete(&mut self, _id: &str) {}
    /// The host's own cache of Store's values, where it has one that others write too (a page's,
    /// shared with TypeScript Store nodes). Store then keeps none and never calls the four above:
    /// the host holds writes back and saves them.
    fn store_shared(&mut self) -> Option<&mut dyn SharedStore> {
        None
    }
    /// What reply `reply` from an [`AiEndpoint`] brought since the node last asked, in order: its
    /// text, then its end or failure, said once.
    fn chat(&mut self, _reply: Ticket) -> Vec<ChatStep> {
        Vec::new()
    }
    /// Reply `reply`'s abort signal (a new reply on the node, Stop, the node deleted): nothing
    /// more comes from it.
    fn chat_abort(&mut self, _reply: Ticket) {}

    /// Whether the browser has a language model of its own (Chrome's Prompt API).
    fn has_built_in_model(&mut self) -> bool {
        false
    }
    /// A reply from that model, as an [`AiEndpoint::stream`]'s is.
    fn built_in_stream(&mut self, _messages: &Value, _opts: &Value) -> Ticket {
        0
    }
    /// `node`'s generation started on this GPU (WebLLM's `startGeneration`; an empty `model` is
    /// its first). False from a host without the service.
    fn gpu_llm_start(&mut self, _node: &str, _request: &Value) -> bool {
        false
    }
    /// How `node`'s generation on this GPU is going (`getState`). `None` from a host without the
    /// service.
    fn gpu_llm(&mut self, _node: &str) -> Option<GpuLlm> {
        None
    }
    /// `node`'s generation on this GPU let go of (`interrupt`). False from a host without the service.
    fn gpu_llm_interrupt(&mut self, _node: &str) -> bool {
        false
    }
    /// How many tokens `model` holds (an empty one is the service's first). `None` from a host without
    /// the service.
    fn gpu_llm_context(&mut self, _model: &str) -> Option<f64> {
        None
    }

    /// `new WebSocket(url, protocol)` (binary as bytes), a socket the node owns rather than a
    /// connection's: the node checked the URL. `protocol`: the subprotocol it asks for, if any
    /// (CLASP's `"clasp"`). Numbered apart from everything else.
    fn socket_open(&mut self, url: &str, protocol: Option<&str>) -> Ticket;
    /// What happened on `socket` since the node last asked, in order.
    fn socket_events(&mut self, socket: Ticket) -> Vec<SocketEvent>;
    /// [`Net::socket_events`], but waiting up to `timeout_ms` for something to happen: for a frame
    /// that awaits a handshake (CLASP's `connect()`). Nothing back means nothing came in time. A
    /// recording has no time to wait: it gives what it has.
    fn socket_wait(&mut self, socket: Ticket, timeout_ms: f64) -> Vec<SocketEvent> {
        let _ = timeout_ms;
        self.socket_events(socket)
    }
    /// A `Date.now()` the browser read while the network acted between frames (a CLASP client
    /// taking a WELCOME), which the node does at the start of its frame instead: the recording's
    /// readings, in order. A live host has none (the node reads its clock).
    fn clock_between_frames(&mut self) -> Option<f64> {
        None
    }
    /// `Date.now()` for what a node does between frames ([`crate::Node::between_frames`]), when it
    /// has no frame's clock.
    fn date_between_frames(&mut self) -> f64 {
        let system =
            || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
        self.clock_between_frames().unwrap_or_else(system)
    }
    /// `ws.send(bytes)` (a binary frame).
    fn socket_send(&mut self, socket: Ticket, bytes: &[u8]);
    /// `ws.close()` with its handlers removed first: nothing more is reported.
    fn socket_close(&mut self, socket: Ticket);

    /// Whether a node, since this was last asked, looked for an answer that isn't here yet and that
    /// its TypeScript executor awaits within its frame (a camera's prompt, a model's load).
    fn waiting(&mut self) -> bool {
        false
    }

    /// Whether a node may hold the frame for an answer its executor awaits. A page can't: Rust has
    /// its one thread, and the answer comes on it. It counts the node as [`Net::waiting`] then.
    fn can_hold_frame(&mut self) -> bool {
        true
    }

    /// What a call of the host's threw since this was last asked, where the TypeScript executor
    /// making the same call would have thrown it: the node that ran then fails with it.
    fn fault(&mut self) -> Option<String> {
        None
    }

    /// The engine is about to run the frame at `now_ms`, its `performance.now()` reading: what a
    /// MIDI send's `at` is measured against.
    fn frame(&mut self, _now_ms: f64) {}

    // ── Web MIDI (services/midi/midi.ts): the page's access and its ports ───────────────────
    // Each listener and sender a node holds subscribes to what happens to the ports, from the
    // ports as they are when it subscribes; it plays the events at the start of its node's frame,
    // as the browser's handlers ran between frames. A host without MIDI has none of it.

    /// Whether the page has Web MIDI at all (`midiSupported()`).
    fn midi_supported(&self) -> bool {
        false
    }
    /// `navigator.requestMIDIAccess()`: the answer comes later, as [`MidiEvent::Ready`] or
    /// [`MidiEvent::Refused`] to every subscriber.
    fn midi_request(&mut self) {}
    /// A new subscriber: its number, and the ports now (inputs then outputs, each in the order
    /// first plugged in). `device`: the input whose messages it listens to (`""`: every input's);
    /// `None` hears of the ports alone, so its host needn't open an input for it.
    fn midi_subscribe(&mut self, _device: Option<&str>) -> (Ticket, Vec<MidiPort>) {
        (0, Vec::new())
    }
    /// What happened since `sub` last asked, in order.
    fn midi_events(&mut self, _sub: Ticket) -> Vec<MidiEvent> {
        Vec::new()
    }
    fn midi_unsubscribe(&mut self, _sub: Ticket) {}
    /// `output.send(bytes, at)` on the plugged-in output `id`; `at` on the `performance.now()`
    /// clock.
    fn midi_send(&mut self, _id: &str, _bytes: &[u8], _at: Option<f64>) {}
    /// Whether a worklet node of `processor`, bellows' `kernel` (`bellows-kernel`) or its voice
    /// (`bellows-voice`) can be made yet, or why not. Asking loads its module, which a browser does
    /// off the frame; ask as the node wants it, then again after the frame ([`Node::after_frame`]).
    ///
    /// [`Node::after_frame`]: crate::Node::after_frame
    fn audio_module(&mut self, _processor: &str) -> Result<bool, String> {
        Ok(true)
    }
    /// Whether the singers' pronouncing dictionary (`latch_voice::cmudict`) is here: none while it
    /// loads, false when it can't. A page fetches it when first asked; a program has it built in.
    fn pronunciations(&mut self) -> Option<bool> {
        Some(true)
    }
    /// Audio (N6, docs/agents/plans/N6_AUDIO_2026-12-17.md): a node of LATCH's audio graph made,
    /// as tests/helpers/fakeAudio.ts logs it. `kind` is Tone's `Gain` (`arg` its gain) or
    /// `Signal` (its value), the context's `gain` or `analyser`, bellows' `kernel` (`arg` its
    /// worklet options), or a `worklet` of LATCH's own (`arg` `{ processor, ...processorOptions }`:
    /// an audio tap's, services/audio/tap.ts, or a Looper's, services/audio/looper.ts).
    /// Its name, which the host gives in the order nodes are made (`a1`, `a2`…; the master is
    /// `master`, the speakers `destination`). None without audio.
    fn audio_new(&mut self, _kind: &str, _arg: &Value) -> String {
        String::new()
    }
    /// `from.connect(to, output, input)`.
    fn audio_connect(&mut self, _from: &str, _to: &str, _output: u32, _input: u32) {}
    /// `from.disconnect(to)`, or from everything.
    fn audio_disconnect(&mut self, _from: &str, _to: Option<&str>) {}
    /// A param of a node written (a Gain's `gain`).
    fn audio_set(&mut self, _node: &str, _what: &str, _value: &Value) {}
    /// A source's method called (`start()`, `stop()`).
    fn audio_call(&mut self, _node: &str, _method: &str) {}
    /// A method called with arguments, as the fake logs them after the method (a Player's
    /// `start(undefined, offset)`, its offset or `null`). A host that takes no arguments has the
    /// plain call.
    fn audio_call_with(&mut self, node: &str, method: &str, _args: &[Value]) {
        self.audio_call(node, method);
    }
    /// A Tone node's `dispose()`.
    fn audio_dispose(&mut self, _node: &str) {}
    /// A message posted to bellows' kernel (a `KernelMessage`, as bellowsjs posts it).
    fn kernel_post(&mut self, _msg: &Value) {}
    /// `decodeAudioData(bytes)` on a context at `rate` (the running one's, or an
    /// `OfflineAudioContext` of the node's): asked now, answered after the frame, as a browser
    /// decodes off the main thread. [`Net::audio_decoded`] has the answer.
    fn audio_decode(&mut self, _bytes: &[u8], _rate: f64) -> Ticket {
        0
    }
    /// Decode `ticket`'s answer, once it's there (and once): the audio, or the message the
    /// decode failed with. A host with no decoder can't read any file.
    fn audio_decoded(&mut self, _ticket: Ticket) -> Option<Result<DecodedAudio, String>> {
        Some(Err(crate::wav::UNDECODABLE.into()))
    }
    /// The audio context's clock (`currentTime`), in seconds.
    fn audio_time(&mut self) -> f64 {
        0.0
    }
    /// The time on that clock of the sound coming out of the speakers now (`getOutputTimestamp`):
    /// a little behind it.
    fn audio_heard_time(&mut self) -> f64 {
        self.audio_time()
    }
    /// The mouth behind a bellows voice's output `audio` (an `ArticulatorFrame`), for a Lip Sync
    /// that runs outside the core.
    fn voice_mouth(&mut self, _audio: &str, _frame: &Value) {}
    /// What Workstation `node` plays (its `WorkstationConfig`), told as it changes: a page's
    /// Export WAV button renders it.
    fn workstation_plays(&mut self, _node: &str, _config: &Value) {}
    /// The audio context's sample rate, Hz.
    fn audio_sample_rate(&mut self) -> f64 {
        48000.0
    }
    /// An analysis node's reading (`getValue()`): an FFT's `n` bins or a meter's level (`n` 1), in
    /// dB, −∞ in silence; a waveform's `n` samples, −1 to 1. Silence without audio (−∞ throughout:
    /// a waveform caller reads none as 0).
    fn audio_read(&mut self, _node: &str, n: usize) -> Vec<f64> {
        vec![f64::NEG_INFINITY; n]
    }
    /// An analyser's `getByteFrequencyData`: `n` bins, 0–255; silence (all 0) without audio.
    fn audio_read_bytes(&mut self, _node: &str, n: usize) -> Vec<f64> {
        vec![0.0; n]
    }
    /// Whether the host has a system voice (`'speechSynthesis' in window`). None by default, as
    /// in the recorder; Text to Speech then says so.
    fn speech_supported(&mut self) -> bool {
        false
    }
    /// `speechSynthesis.speak(utterance)`: an id for the utterance, `None` when nothing speaks.
    fn speech_speak(&mut self, _text: &str, _opts: &SpeechOptions) -> Option<u64> {
        None
    }
    /// `speechSynthesis.cancel()`: all speech stops (it is the page's, not one node's).
    fn speech_cancel(&mut self) {}
    /// What utterance `id` reported since last asked, in order.
    fn speech_events(&mut self, _id: u64) -> Vec<SpeechEvent> {
        Vec::new()
    }
    /// Whether Kokoro was agreed to (`kokoroAgreed()`): natively, by `latch`'s `--allow-kokoro`.
    fn kokoro_agreed(&mut self) -> bool {
        false
    }
    /// `node`'s frame of a voice made as samples (`playVoice`). `None` from a host with nothing to
    /// play it through.
    fn voice(&mut self, _node: &str, _ask: &VoiceAsk<'_>) -> Option<VoiceNow> {
        None
    }
    /// `node` speaks with the system voice now, or is gone: its voice made as samples goes.
    fn voice_drop(&mut self, _node: &str) {}
    /// `cloneVoice(mono)`: the voice in a recording (44.1 kHz, a minute at most), as ZONOS3 Mini's
    /// numbers. [`Net::voice_cloned`] says how it goes.
    fn voice_clone(&mut self, _mono: &[f32]) -> Ticket {
        0
    }
    /// How `ticket` is going, once a frame until it has ended.
    fn voice_cloned(&mut self, _ticket: Ticket) -> Cloning {
        Cloning { progress: None, ended: Some(Err("nothing here can clone a voice".into())) }
    }
    /// What an audio tap (a `worklet` node) captured since last asked, in order: blocks of 1024
    /// frames, left and right, each from while something fed it. None without audio.
    fn audio_blocks(&mut self, _node: &str) -> Vec<(Vec<f32>, Vec<f32>)> {
        Vec::new()
    }
    /// A message posted to a `worklet` node's port (`node.port.postMessage(msg)`).
    fn audio_post(&mut self, _node: &str, _msg: &Value) {}
    /// What a `worklet` node's processor posted back since last asked, in order (a Looper's
    /// reports). None without audio.
    fn audio_received(&mut self, _node: &str) -> Vec<Value> {
        Vec::new()
    }
    /// `microphones.open(device)` (services/audio/microphones.ts). [`Net::mic_opened`] says how it went.
    fn mic_open(&mut self, _device: &str) -> Ticket {
        0
    }
    /// Ask `ticket`'s answer, once it's there: the microphone's node, or the error's name when it
    /// can't be (refused, none there, no audio).
    fn mic_opened(&mut self, _ticket: Ticket) -> Option<Result<String, String>> {
        Some(Err("NotSupportedError".into()))
    }
    /// `microphones.close(device)`: the one there, or being opened there, let go of.
    fn mic_close(&mut self, _device: &str) {}
    /// `output.clear()`, where the port has it (false where it hasn't: Chrome, the stories' fake).
    fn midi_clear(&mut self, _id: &str) -> bool {
        false
    }
    /// A `performance.now()` the browser read between frames (MIDI access refused, noting when):
    /// the recording's readings, in order, or the page's own. A native host has none (the node
    /// reads its clock).
    fn perf_between_frames(&mut self) -> Option<f64> {
        None
    }

    // ── Web Serial (registry/connectivity/serial) ───────────────────────────────────────────────

    /// Whether the page has Web Serial (`'serial' in navigator`).
    fn serial_supported(&self) -> bool {
        false
    }
    /// `requestPort()` then `port.open({ baudRate })`, `baud` as the node holds it: the port, or
    /// the message of the error either threw (the chooser cancelled: "No port selected by the
    /// user."), or that the person is still choosing.
    fn serial_open(&mut self, _baud: &Value) -> SerialOpen {
        SerialOpen::Done(Err("Web Serial API not supported".into()))
    }
    /// How a [`SerialOpen::Pending`] open ended, once it has. `awaited`: the node's TypeScript
    /// executor awaits it within its frame ([`Net::waiting`]).
    fn serial_opened(&mut self, _open: Ticket, _awaited: bool) -> Option<Result<Ticket, String>> {
        None
    }
    /// Its node left before it opened: a port chosen after all is closed.
    fn serial_open_drop(&mut self, _open: Ticket) {}
    /// `requestPort()` alone, for a port chosen once and opened many times (a CONDUYT board): the
    /// port chosen, or the message of the chooser's error.
    fn serial_request(&mut self) -> Result<u64, String> {
        Err("Web Serial API not supported".into())
    }
    /// `port.open({ baudRate })` on a port [`Net::serial_request`] gave: the open port, read and
    /// written as [`Net::serial_open`]'s, or the message of the error the open threw.
    fn serial_open_port(&mut self, _port: u64, _baud: &Value) -> SerialOpen {
        SerialOpen::Done(Err("Web Serial API not supported".into()))
    }
    /// Whether nodes' Choose buttons run in the page, which keeps what was chosen
    /// ([`Net::serial_chosen`]). Elsewhere a node asks for its port itself.
    fn has_choose_buttons(&self) -> bool {
        false
    }
    /// The port chosen for `node` with its Choose button, as things stand now.
    fn serial_chosen(&mut self, _node: &str) -> Option<u64> {
        None
    }
    /// What the port's read loop got since the last call, in order.
    fn serial_read(&mut self, _port: Ticket) -> Vec<SerialEvent> {
        Vec::new()
    }
    /// A writer's `write(bytes)`.
    fn serial_write(&mut self, _port: Ticket, _bytes: &[u8]) -> SerialIo {
        SerialIo::Done(Err("not open".into()))
    }
    /// How a [`SerialIo::Pending`] [`Net::serial_write`] ended, once it has; `awaited` as in
    /// [`Net::serial_opened`].
    fn serial_written(&mut self, _io: Ticket, _awaited: bool) -> Option<Result<(), String>> {
        None
    }
    /// Let go of the port (its reader cancelled, then closed).
    fn serial_close(&mut self, _port: Ticket) {}

    // ── Web Serial ports themselves (registry/outputs/dmx-out) ──────────────────────────────────
    //
    // A node that holds a port across Stop and Play, opens it with its own settings and writes it
    // through a writer it flushes, aborts and lets go of, as DMX Out does. A port is known by the
    // id [`Net::serial_request`] or [`Net::serial_ports`] gave.

    /// `getPorts()`: the ports the page may use without asking, in order.
    fn serial_ports(&mut self) -> SerialList {
        SerialList::Done(Vec::new())
    }
    /// The list a [`SerialList::Pending`] asked for, once it has come.
    fn serial_ports_listed(&mut self, _list: Ticket) -> Option<Vec<SerialPortInfo>> {
        None
    }
    /// `getInfo()`: the port's USB vendor and product ids, if it's a USB port.
    fn serial_port_usb(&self, _port: u64) -> Option<(u16, u16)> {
        None
    }
    /// `port.open(options)` with the options as the node holds them, then its writable's writer
    /// taken.
    fn serial_port_open(&mut self, _port: u64, _options: &Value) -> SerialIo {
        SerialIo::Done(Err("Web Serial API not supported".into()))
    }
    /// Whether the port has `setSignals` (a serial break needs it).
    fn serial_port_has_signals(&self, _port: u64) -> bool {
        false
    }
    /// `port.setSignals({ break })`: the message of its error, if it threw.
    fn serial_port_break(&mut self, _port: u64, _on: bool) -> Result<(), String> {
        Err("not open".into())
    }
    /// The line held in break for at least [`SERIAL_BREAK`], then the writer's `write(bytes)`.
    fn serial_port_write_after_break(&mut self, port: u64, bytes: &[u8]) -> SerialIo {
        if let Err(e) = self.serial_port_break(port, true) {
            return SerialIo::Done(Err(e));
        }
        // A spin on the real clock: a sleep could last far longer.
        let until = std::time::Instant::now() + SERIAL_BREAK;
        while std::time::Instant::now() < until {
            std::hint::spin_loop();
        }
        match self.serial_port_break(port, false) {
            Err(e) => SerialIo::Done(Err(e)),
            Ok(()) => self.serial_port_write(port, bytes),
        }
    }
    /// The writer's `write(bytes)`.
    fn serial_port_write(&mut self, _port: u64, _bytes: &[u8]) -> SerialIo {
        SerialIo::Done(Err("not open".into()))
    }
    /// The writer's `close()`, which waits until what was written has gone.
    fn serial_port_flush(&mut self, _port: u64) -> SerialIo {
        SerialIo::Done(Ok(()))
    }
    /// The writer's `abort()`: what it hadn't sent is dropped, each write or flush still going
    /// failing.
    fn serial_port_abort(&mut self, _port: u64) {}
    /// How a [`SerialIo::Pending`] open, write, flush or close ended, once it has.
    fn serial_port_settled(&mut self, _io: Ticket) -> Option<Result<(), String>> {
        None
    }
    /// The writer's lock released, then `port.close()`.
    fn serial_port_close(&mut self, _port: u64) -> SerialIo {
        SerialIo::Done(Ok(()))
    }
    /// Kiosk mode (`isKioskRunning()`): the desktop app running an installation, which may open
    /// a device remembered from an earlier chooser without a click.
    fn kiosk(&self) -> bool {
        false
    }
    /// A run given its serial port up front (`latch run --serial`): a node whose port the browser
    /// asks for only on a click (DMX Out's Choose interface…) asks at its first frame, as if
    /// clicked before Play. The browser never does.
    fn serial_chosen_up_front(&self) -> bool {
        false
    }

    // ── Web Bluetooth (registry/connectivity/ble*) ──────────────────────────────────────────────
    //
    // Each promise the page awaits is a call that returns how it settled: the value, or the
    // error's name and message (a `DOMException`'s, or the `TypeError` for a name Chrome doesn't
    // know). Names, aliases and UUIDs go in as the node holds them; the host resolves them as
    // `BluetoothUUID` does. Devices are known by their id.
    //
    // Each asynchronous call's [`Reply`] may come [`Reply::Later`], and its answer then from
    // [`Net::ble_answer`]. What the node does meanwhile is what its TypeScript does: an executor
    // that awaits the promise holds the frame until it settles ([`Net::ble_wait`]: the browser's
    // frame loop awaits each executor), or, on a host that can't ([`Net::can_hold_frame`]), looks
    // again when it next runs; a chain the executor set going (`.then`, an async call it doesn't
    // await) carries on once its answer has landed.

    /// Whether the page has Web Bluetooth (`'bluetooth' in navigator`).
    fn ble_supported(&self) -> bool {
        false
    }
    /// `navigator.bluetooth.requestDevice(options)`: the device chosen (the chooser cancelled is a
    /// NotFoundError).
    fn ble_request(&mut self, _options: &Value) -> Reply<BleDevice> {
        Reply::err(DomError::new("NotSupportedError", "Web Bluetooth API not supported"))
    }
    /// The device with this id among those the app was given, none or one: a host with an app of its
    /// own around the flow, whose pairing panel grants and forgets devices, says. `None`: the nodes
    /// keep what they were given, and ask [`Net::ble_get_devices`] for the rest.
    fn ble_granted(&mut self, _id: &str) -> Option<Reply<Vec<BleDevice>>> {
        None
    }
    /// `navigator.bluetooth.getDevices()`: the devices this origin was granted, this visit or an
    /// earlier one.
    fn ble_get_devices(&mut self) -> Reply<Vec<BleDevice>> {
        Reply::Now(Ok(Vec::new()))
    }
    /// `device.name`: what the host knows of a device a handle names (undefined when it
    /// advertises none, or the host never saw it).
    fn ble_device_name(&self, _device: &str) -> Option<String> {
        None
    }
    /// `device.gatt.connect()`.
    fn ble_connect(&mut self, _device: &str) -> Reply<()> {
        Reply::err(DomError::new("NetworkError", "Bluetooth adapter not available."))
    }
    /// `device.gatt.disconnect()`. Listeners hear the device drop, as `gattserverdisconnected`
    /// fires.
    fn ble_disconnect(&mut self, _device: &str) {}
    /// `server.getPrimaryService(name)`: the service's UUID.
    fn ble_service(&mut self, _device: &str, _name: &Value) -> Reply<String> {
        Reply::err(DomError::new("NetworkError", "GATT Server is disconnected."))
    }
    /// `server.getPrimaryServices()`: their UUIDs.
    fn ble_services(&mut self, _device: &str) -> Reply<Vec<String>> {
        Reply::err(DomError::new("NetworkError", "GATT Server is disconnected."))
    }
    /// `service.getCharacteristics()` on the service with this UUID: each one's UUID and the
    /// properties it has (`read`, `write`, `notify`, …).
    fn ble_characteristics(&mut self, _device: &str, _service: &str) -> Reply<Vec<(String, Vec<String>)>> {
        Reply::err(DomError::new("NetworkError", "GATT Server is disconnected."))
    }
    /// `service.getCharacteristic(name)` on the service with this UUID: the characteristic's UUID
    /// and its properties.
    fn ble_characteristic(&mut self, _device: &str, _service: &str, _name: &Value) -> Reply<(String, Vec<String>)> {
        Reply::err(DomError::new("NetworkError", "GATT Server is disconnected."))
    }
    /// `characteristic.startNotifications()` (`on`) or `stopNotifications()`.
    fn ble_notify(&mut self, _device: &str, _service: &str, _characteristic: &str, _on: bool) -> Reply<()> {
        Reply::err(DomError::new("NetworkError", "GATT Server is disconnected."))
    }
    /// `characteristic.writeValue…(bytes)`, the kind of write as the node chose it.
    fn ble_write(
        &mut self,
        _device: &str,
        _service: &str,
        _characteristic: &str,
        _bytes: &[u8],
        _kind: BleWrite,
    ) -> Reply<()> {
        Reply::err(DomError::new("NetworkError", "GATT Server is disconnected."))
    }
    /// `characteristic.readValue()`: the bytes.
    fn ble_read(&mut self, _device: &str, _service: &str, _characteristic: &str) -> Reply<Vec<u8>> {
        Reply::err(DomError::new("NetworkError", "GATT Server is disconnected."))
    }
    /// Start hearing a device: its notifications (from characteristics notifying) and its link
    /// dropping, as event listeners on it would.
    fn ble_listen(&mut self, _device: &str) -> Ticket {
        0
    }
    /// What a listener heard since the last call, in order.
    fn ble_heard(&mut self, _listener: Ticket) -> Vec<BleEvent> {
        Vec::new()
    }
    /// Stop hearing (the listeners removed).
    fn ble_unlisten(&mut self, _listener: Ticket) {}
    /// How the operation answered [`Reply::Later`] with `ticket` settled, once it has (then the
    /// host forgets the ticket).
    fn ble_answer(&mut self, _ticket: Ticket) -> Option<Result<BleValue, DomError>> {
        None
    }
    /// Nothing will ask how this one settled (notifications stopped as their node goes).
    fn ble_ignore(&mut self, _ticket: Ticket) {}
    /// The first of these operations to settle, waiting for it: the frame is held until then.
    /// The others' answers stay for [`Net::ble_answer`] or the next wait. `None`: none of them
    /// can settle.
    fn ble_wait(&mut self, _tickets: &[Ticket]) -> Option<(Ticket, Result<BleValue, DomError>)> {
        None
    }

    // ── Stream Decks (services/hardware/streamDeck.ts, through @elgato-stream-deck/webhid) ─────
    //
    // A deck is known by the handle the library gave out: each request or listing gives a new
    // one, which hears its deck's keys until it's closed. A call to a deck answers later, as a USB
    // write takes its time ([`Net::deck_done`]); an action awaiting one holds until it has
    // ([`Net::deck_wait`]).

    /// Whether the page has WebHID (`navigator.hid`).
    fn hid_supported(&self) -> bool {
        false
    }
    /// The deck `node` has, where the app is around the flow: its button chose it, and the app
    /// opens it again after a reload and closes it when its node goes, whether the flow plays or
    /// not. `None`: there's no such app, and the nodes do that themselves with the calls below.
    fn deck_held(&mut self, _node: &str) -> Option<Option<DeckInfo>> {
        None
    }
    /// `requestStreamDecks()`, the HID chooser a click opens: the deck picked, none when the
    /// chooser was cancelled.
    fn deck_request(&mut self) -> Option<DeckInfo> {
        None
    }
    /// `getStreamDecks()`: the decks this site may already open, answered later.
    fn deck_list(&mut self) -> Ticket {
        0
    }
    /// The listing's answer, once it has come (then the host forgets the ticket).
    fn deck_listed(&mut self, _ticket: Ticket) -> Option<Vec<DeckInfo>> {
        Some(Vec::new())
    }
    /// What a handle heard since the last call (its `down`, `up` and `error` events), in order.
    fn deck_events(&mut self, _deck: u64) -> Vec<DeckEvent> {
        Vec::new()
    }
    /// `fillKeyColor(key, r, g, b)`.
    fn deck_fill_key(&mut self, _deck: u64, _key: u32, _rgb: [f64; 3]) -> Ticket {
        0
    }
    /// `fillPanelBuffer(rgba, { format: 'rgba' })`: every key's screen at once, top row first.
    fn deck_fill_panel(&mut self, _deck: u64, _rgba: &[u8]) -> Ticket {
        0
    }
    /// `clearPanel()`.
    fn deck_clear(&mut self, _deck: u64) -> Ticket {
        0
    }
    /// `close()`: the handle hears nothing more, and calls on it fail.
    fn deck_close(&mut self, _deck: u64) -> Ticket {
        0
    }
    /// How a call ended, once it has (then the host forgets the ticket): its error's message if
    /// it failed.
    fn deck_done(&mut self, _ticket: Ticket) -> Option<Result<(), String>> {
        Some(Err(NO_DECK.into()))
    }
    /// How a call ended, waiting for it.
    fn deck_wait(&mut self, ticket: Ticket) -> Result<(), String> {
        self.deck_done(ticket).unwrap_or_else(|| Err(NO_DECK.into()))
    }
    /// A run given its Stream Deck up front (`latch run --stream-deck`): a node without a deck asks
    /// the chooser without a click, as if clicked before Play, and asks again every few seconds
    /// while none is found. The browser never does.
    fn deck_chosen_up_front(&self) -> bool {
        false
    }

    // ── localStorage ───────────────────────────────────────────────────────────────────────────

    /// `localStorage.getItem(key)`: what the page keeps across reloads (none in private mode, or
    /// on a host that keeps nothing).
    fn local_get(&self, _key: &str) -> Option<String> {
        None
    }
    /// `localStorage.setItem(key, value)`.
    fn local_set(&mut self, _key: &str, _value: &str) {}

    /// A node gone (Stop, deleted) with work still in flight: the browser runs a promise chain
    /// on after its node is gone (a connect landing after dispose lets its link go). A live host
    /// keeps running `work` between frames until it's done. Replays drop it: nothing after a
    /// story's last frame is compared.
    fn linger(&mut self, _work: Lingering) {}
    /// A live host between frames (or after Stop, while [`Net::busy`]), at `now_ms` on the clock
    /// nodes see as total time: lingering work goes on.
    fn between_frames(&mut self, _now_ms: f64) {}
    /// Whether lingering work is still going.
    fn busy(&self) -> bool {
        false
    }

    /// The shader renderer, if the host has one ([`crate::gfx`]).
    fn gfx(&mut self) -> Option<&mut dyn crate::gfx::Gfx> {
        None
    }

    /// `getPointer()` (services/input/pointer.ts): the output pointer. Never pressed without a
    /// window.
    fn pointer(&mut self) -> crate::input::PointerState {
        crate::input::PointerState::default()
    }
    /// `getPagePointer()`: the whole-window pointer (zeros until held).
    fn page_pointer(&mut self) -> crate::input::PointerState {
        crate::input::PointerState::default()
    }
    /// `acquirePagePointer()` (`hold`), or the release it hands back.
    fn hold_page_pointer(&mut self, _hold: bool) {}
    /// The window's key events since the last call, in order (none without a window): what Key
    /// Input's window listener would have heard.
    fn key_events(&mut self) -> Vec<crate::input::KeyEvent> {
        Vec::new()
    }

    /// `latestXRInput()` (services/visual/xrSession.ts): the head, hands and controllers of the VR or
    /// AR session Render 3D entered, as its last frame had them. `None` without headsets.
    fn xr_input(&mut self) -> Option<Map> {
        None
    }

    /// `navigator.getGamepads()`: a slot per entry, a controller or empty. Empty when the page
    /// has no Gamepad API or the call throws (the node reads both as no controllers).
    fn gamepads(&mut self) -> Vec<Option<Gamepad>> {
        Vec::new()
    }

    /// The window's `deviceorientation` and `devicemotion` events since the last call, in order
    /// (none on a host without motion sensors, as a desktop browser sends none).
    fn motion_events(&mut self) -> Vec<MotionEvent> {
        Vec::new()
    }
    /// `getMotionPermission()` (services/input/motion.ts): `unknown`, `granted`, `denied`, or
    /// `not-needed` where nothing asks (everything but an iPhone's or iPad's browser).
    fn motion_permission(&mut self) -> String {
        "not-needed".into()
    }

    /// `navigator.geolocation.watchPosition(…, { enableHighAccuracy, maximumAge, timeout })`: the
    /// watch's id, or None where there is no geolocation (a host without location services).
    fn geo_watch(&mut self, _precise: bool, _maximum_age: f64, _timeout: f64) -> Option<u32> {
        None
    }
    /// `navigator.geolocation.clearWatch(id)`.
    fn geo_clear(&mut self, _watch: u32) {}
    /// What a watch heard since the last call, in order: fixes and errors.
    fn geo_events(&mut self, _watch: u32) -> Vec<GeoEvent> {
        Vec::new()
    }

    /// `navigator.mediaDevices.getUserMedia({ video })`, asked now; [`Net::camera_opened`] says how
    /// it went, in this frame or once the person has answered the browser's prompt.
    fn camera_open(&mut self, _ask: &CameraAsk) -> Ticket {
        0
    }
    /// The camera stream ask `ticket` came to, once, or how asking failed (`[name, message]`, a
    /// `DOMException`'s). `None` while it's being asked for. A host without cameras has none.
    fn camera_opened(&mut self, _ticket: Ticket) -> Option<Result<Camera, (String, String)>> {
        Some(Err(("NotFoundError".into(), "Requested device not found".into())))
    }
    /// Ask `ticket` no longer wanted (its node stopped): a stream that still comes is stopped.
    fn camera_forget(&mut self, _ticket: Ticket) {}
    /// A camera stream's track stopped (`track.stop()`).
    fn camera_close(&mut self, _camera: u32) {}

    /// What `node` shares, where the app is around the flow and its buttons start and end a share
    /// ([`Net::deck_held`] says why). `None`: no such app, and the node asks itself.
    fn display_held(&mut self, _node: &str) -> Option<Option<Display>> {
        None
    }
    /// `navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60 } }, audio: true })`:
    /// what the person picked to share (asked inside a button's click), or how asking failed
    /// (`[name, message]`: `NotAllowedError` when they cancelled). A host that can't capture the
    /// screen fails as a browser without it does.
    fn display_open(&mut self) -> Result<Display, (String, String)> {
        Err(("Error".into(), "This browser can't share the screen".into()))
    }
    /// A shared screen's tracks stopped (`track.stop()` on each).
    fn display_close(&mut self, _display: u32) {}

    // ── The emulator (the Emulator node's own surface) ─────────────────────────────────────────

    /// The emulator the node's surface runs (in the app its component's EmulatorJS loader, which
    /// registers on mount; natively a libretro frontend): its system's key and whether a game is
    /// running. `None` with none registered.
    fn emulator(&mut self, _node: &str) -> Option<Emulator> {
        None
    }
    /// The surface's Load (`"start"`), Stop or Reset, as its buttons do.
    fn emulator_call(&mut self, _node: &str, _what: &str) {}
    /// `simulateInput(seat, index, value)`: one input of a player's pad.
    fn emulator_input(&mut self, _node: &str, _seat: u32, _index: u32, _value: f64) {}
    /// What a running game draws on: its handle and size.
    fn emulator_canvas(&mut self, _node: &str) -> Option<(Value, f64, f64)> {
        None
    }
    /// Its sound, a stream's handle for a `MediaStreamSource`, once it has one.
    fn emulator_audio(&mut self, _node: &str) -> Option<String> {
        None
    }
    /// The game torn down (`loader.teardown()`); with `remove`, the surface gone with the node,
    /// which then has no emulator.
    fn emulator_teardown(&mut self, _node: &str, _remove: bool) {}

    // ── Video files (Video Player's `<video>`) ─────────────────────────────────────────────────

    /// A `<video>` given `url` as its `src`, with what was written to it before: its number,
    /// counted with the cameras' streams (its handle `video#<n>`, [`Camera::video`]). It loads
    /// after the frame. `None` from a host that can't play files.
    fn video_open(&mut self, _url: &str, _props: &VideoProps) -> Option<u32> {
        None
    }
    /// Its `src` emptied: closed.
    fn video_close(&mut self, _video: u32) {}
    /// How it's playing now: paused, where, how long, how ready and its size.
    fn video_state(&mut self, _video: u32) -> VideoFile {
        VideoFile::LOADING
    }
    /// `play()`: playing from now (before it loads too, as a browser's).
    fn video_play(&mut self, _video: u32) {}
    /// `pause()`.
    fn video_pause(&mut self, _video: u32) {}
    /// A property written, as the element holds it: `loop` or `muted` (booleans), `playbackRate`
    /// or `volume` (numbers), or `currentTime` (a seek).
    fn video_set(&mut self, _video: u32, _what: &str, _value: &Value) {}
    /// Whether a share ended by itself since last asked (the browser's or the system's own Stop
    /// sharing, its video track's `ended`).
    fn display_ended(&mut self, _display: u32) -> bool {
        false
    }

    // ── WebCodecs (CLASP Video Send and Receive) ─────────────────────────────────────────────
    //
    // H.264 in and out, as `VideoDecoder` and `VideoEncoder` run it: a codec numbered by the host
    // (from 1), each call as made (a call its state doesn't allow is an `InvalidStateError`), and
    // what it makes landing between frames ([`Net::codec_take`]). A reset or close drops what
    // hadn't landed.

    /// Whether the host has WebCodecs at all (`typeof VideoDecoder !== 'undefined'`).
    fn has_codecs(&mut self) -> bool {
        false
    }
    /// `new VideoDecoder(...)` or `new VideoEncoder(...)`: its number.
    fn codec_new(&mut self, _encoder: bool) -> u32 {
        0
    }
    /// `configure(config)`, the config as the node wrote it (a description as bytes).
    fn codec_configure(&mut self, _codec: u32, _config: &Value) -> Result<(), String> {
        Err("Cannot call 'configure' on a closed codec.".into())
    }
    /// `decode(new EncodedVideoChunk({ type, timestamp, data }))`: `key` a key frame, the
    /// timestamp in microseconds.
    fn codec_decode(&mut self, _codec: u32, _key: bool, _timestamp: f64, _data: &[u8]) -> Result<(), String> {
        Err("Cannot call 'decode' on a closed codec.".into())
    }
    /// `encode(frame, { keyFrame })`: a frame [`Net::frame_new`] made.
    fn codec_encode(&mut self, _codec: u32, _frame: u32, _key_frame: bool) -> Result<(), String> {
        Err("Cannot call 'encode' on a closed codec.".into())
    }
    fn codec_reset(&mut self, _codec: u32) -> Result<(), String> {
        Err("Cannot call 'reset' on a closed codec.".into())
    }
    fn codec_close(&mut self, _codec: u32) -> Result<(), String> {
        Err("Cannot call 'close' on a closed codec.".into())
    }
    fn codec_state(&mut self, _codec: u32) -> CodecState {
        CodecState::Closed
    }
    /// What the codec made since last asked, in order.
    fn codec_take(&mut self, _codec: u32) -> Vec<Coded> {
        Vec::new()
    }
    /// `VideoEncoder.isConfigSupported(config)`'s `supported`; `None` while the answer is still to
    /// come, and asked again then.
    fn encoder_supported(&mut self, _config: &Value) -> Option<bool> {
        Some(false)
    }
    /// An encoder's `encodeQueueSize`.
    fn encode_queue(&mut self, _codec: u32) -> f64 {
        0.0
    }
    /// `new VideoFrame(canvas, { timestamp })`: what's on the canvas now (drawn up to the node's
    /// last [`crate::gfx::Gfx::canvas_draw`]), its number for [`Net::codec_encode`]. `None`
    /// without frames.
    fn frame_new(&mut self, _canvas: CanvasId, _width: f64, _height: f64, _timestamp: f64) -> Option<u32> {
        None
    }
    /// `canvas.captureStream(fps)` played in a `<video>`: its number, counted with the cameras'
    /// streams (its handle `video#<n>`, [`Camera::video`]), the canvas `width` × `height` then.
    /// `None` from a host that can't.
    fn canvas_capture(&mut self, _canvas: CanvasId, _fps: f64, _width: f64, _height: f64) -> Option<u32> {
        None
    }
    /// Its tracks stopped.
    fn canvas_capture_stop(&mut self, _video: u32) {}

    // ── Pictures (`<img>`) ───────────────────────────────────────────────────────────────────
    //
    // A picture loads as an `<img>` does: `src` set, then `load` or `error` between frames. A host
    // that decodes pictures hands the pixels to its renderer ([`crate::gfx::Gfx::picture_pixels`])
    // before it tells of the load, so a node can make a texture of it at once
    // ([`crate::gfx::Gfx::image_texture`]).

    /// `img.src = url` on a new `<img>` whose `crossOrigin` reflects as `cross_origin`
    /// (`anonymous`, `use-credentials`, or none): a load started. A host without pictures fails
    /// every load.
    fn image_load(&mut self, _url: &str, _cross_origin: Option<&str>) -> Ticket {
        0
    }
    /// Load `ticket`'s end once it has one (`load` or `error`), told once.
    fn image_loaded(&mut self, _ticket: Ticket) -> Option<PictureLoad> {
        Some(PictureLoad::Failed)
    }
    /// Load `ticket` no longer wanted (its node stopped): whatever it ends with is dropped.
    fn image_cancel(&mut self, _ticket: Ticket) {}

    // ── Work off the frame ─────────────────────────────────────────────────────────────────

    /// `work` too long for a frame, done beside it. What it makes comes back by a channel of its own.
    /// Here and now unless the host has threads to spare, so a replay's answer is there at once.
    fn aside(&mut self, work: Box<dyn FnOnce() + Send>) {
        work();
    }

    // ── Model files (OBJ, FBX, USD) ──────────────────────────────────────────────────────────

    /// A model file for three.js's own loader to read, where the host has no page
    /// ([`crate::model_file`]): a ticket for it.
    fn model_parse(&mut self, _format: ModelFormat, _file: Vec<u8>, _path: &str) -> Ticket {
        0
    }
    /// Read `ticket`'s end once it has one, told once.
    fn model_parsed(&mut self, _ticket: Ticket) -> Option<Result<ModelFile, String>> {
        Some(Err("this player can't read OBJ, FBX and USD models".into()))
    }
    /// The name of the library's file `id`, which says its format (`None`: not known here).
    fn asset_name(&mut self, _id: &str) -> Option<String> {
        None
    }

    /// `createImageBitmap(blob)` of a picture's bytes (`kind` the blob's type), as three's glTF
    /// loader decodes a model's textures: a decode started, ended between frames. A host that
    /// decodes hands the pixels to its renderer ([`crate::gfx::Gfx::bitmap_pixels`]) before it
    /// tells of the end. A host without pictures fails every one.
    fn bitmap_decode(&mut self, _kind: &str, _bytes: &[u8]) -> Ticket {
        0
    }
    /// Decode `ticket`'s end once it has one, told once: the bitmap (`bitmap#<n>`, its size) or
    /// `None` for bytes that aren't a picture.
    fn bitmap_decoded(&mut self, _ticket: Ticket) -> Option<Option<Picture>> {
        Some(None)
    }

    // ── OpenCV (services/visual/OpenCVService.ts) ────────────────────────────────────────────
    //
    // opencv.js loads once a session, in a worker, and each op is sent a frame read back from a
    // texture. Answers land between frames, as a worker's messages do: a host settles what has
    // finished when a frame starts ([`Net::cv_frame_start`]). A host without OpenCV fails to load.

    /// Where the load stands (`isReady()`, `getLoadError()`).
    fn cv_status(&mut self) -> CvStatus {
        CvStatus::Failed("OpenCV isn't in this build".into())
    }
    /// `load()`: start loading opencv.js, if it isn't loading or loaded.
    fn cv_load(&mut self) {}
    /// `process(node, op, params, imageData)`: texture `source` read back at `width × height`
    /// and sent to the worker with the op and its params, as the executor made them.
    fn cv_process(
        &mut self,
        _node: &str,
        _op: &str,
        _params: &Value,
        _source: &Value,
        _width: u32,
        _height: u32,
    ) -> Ticket {
        0
    }
    /// The answer to `ticket` once it has landed (told once): the worker's picture and outputs, or
    /// the message of the error it answered with.
    fn cv_answer(&mut self, _ticket: Ticket) -> Option<Result<CvAnswer, String>> {
        Some(Err("OpenCV isn't in this build".into()))
    }
    /// A frame starts: the worker's answers that came since the last land now.
    fn cv_frame_start(&mut self) {}
    /// `dispose(node)` and `disposeAll()`: the worker drops what it kept for the node (optical
    /// flow's last frame, MOG2's model), or for every node.
    fn cv_dispose(&mut self, _node: &str) {}
    fn cv_dispose_all(&mut self) {}

    // ── The AI service (services/ai/AIInference.ts) ───────────────────────────────────────
    //
    // Models load in a worker, once a session, when the person loads them (a node only asks:
    // [`Net::ai_model_need`]); estimates land between frames, as the worker's messages do: a host
    // settles what has finished when a frame starts ([`Net::ai_frame_start`]). A host without the
    // service has no model loaded.

    /// The AI service, if this host has one: the methods below forward to it.
    fn ai_host(&mut self) -> Option<&mut dyn crate::host::AiHost> {
        None
    }
    /// A picture a node hands a service, read: a canvas read (`image-data#<n>`) or a texture.
    fn picture(&mut self, image: &Value) -> Option<crate::host::Frame> {
        let g = self.gfx()?;
        if let Some(n) = image_data_number(image) {
            let read = g.image_data(n)?;
            return crate::host::Frame::new(read.width, read.height, read.rgba);
        }
        // A texture reads back bottom row first, as WebGL's `readPixels`.
        let p = g.pixels(image)?;
        let row = p.width as usize * 4;
        let rgba: Vec<u8> = p.rgba.chunks_exact(row.max(1)).rev().flatten().copied().collect();
        crate::host::Frame::new(p.width, p.height, rgba)
    }
    /// Where `task`'s `model` stands (`isModelLoaded`, `getModelInfo(…).state`).
    fn ai_model(&mut self, task: &str, model: &str) -> AiModel {
        self.ai_host().map_or(AiModel::Absent, |h| h.model(task, model))
    }
    /// `reportModelNeed(node, task, model)` (`Some`), `clearModelNeed(node)` (`None`): what the
    /// editor offers to load.
    fn ai_model_need(&mut self, node: &str, need: Option<(&str, &str)>) {
        if let Some(h) = self.ai_host() {
            h.model_need(node, need);
        }
    }
    /// `estimateDepth(imageData, model)`: `image` read back at `width × height` (a texture handle,
    /// or `image-data#<n>` for a canvas read), sent to the worker.
    fn ai_estimate_depth(&mut self, image: &Value, _width: u32, _height: u32, model: &str) -> Ticket {
        if self.ai_host().is_none() {
            return 0;
        }
        let picture = self.picture(image);
        self.ai_host().map_or(0, |h| h.estimate_depth(picture.as_ref(), model))
    }
    /// The answer to `ticket` once it has landed (told once): the map, or the error's message.
    fn ai_depth_answer(&mut self, ticket: Ticket) -> Option<Result<DepthMap, String>> {
        match self.ai_host() {
            Some(h) => h.depth_answer(ticket),
            None => Some(Err(crate::host::NO_AI.into())),
        }
    }
    /// A detection asked ([`DetectAsk`]), sent to the worker.
    fn ai_detect(&mut self, ask: &DetectAsk<'_>) -> Ticket {
        if self.ai_host().is_none() {
            return 0;
        }
        let picture = self.picture(ask.image);
        self.ai_host().map_or(0, |h| h.detect(ask.detector, picture.as_ref(), ask.model, ask.threshold, ask.iou))
    }
    /// The answer to `ticket` once it has landed (told once): the boxes (`[{label, score, box:
    /// {xmin, ymin, xmax, ymax}}]`, in the picture's pixels), or the error's message.
    fn ai_detect_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        match self.ai_host() {
            Some(h) => h.detect_answer(ticket),
            None => Some(Err(crate::host::NO_AI.into())),
        }
    }
    /// What the YOLO downloads reported since it was last asked (`onProgress(percent)`), each with
    /// the detection it was for, in order.
    fn ai_detect_progress(&mut self) -> Vec<(Ticket, f64)> {
        self.ai_host().map_or_else(Vec::new, |h| h.detect_progress())
    }
    /// `sendToWorker({ type: 'infer', task, model, method, args })`: a loaded model's worker
    /// `method` (`analyzeSentiment`, `generateText`…) run on `args`; `model` '' is the task's
    /// default (`getDefaultModel(task)`).
    fn ai_infer(&mut self, task: &str, model: &str, method: &str, args: &[Value]) -> Ticket {
        if self.ai_host().is_none() {
            return 0;
        }
        let named = args.iter().find_map(|a| match a {
            Value::Object(m) => m.get("image").cloned(),
            _ => None,
        });
        let picture = named.and_then(|image| self.picture(&image));
        self.ai_host().map_or(0, |h| h.infer(task, model, method, args, picture.as_ref()))
    }
    /// The answer to `ticket` once it has landed (told once): what the worker answered, or the
    /// error's message.
    fn ai_infer_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        match self.ai_host() {
            Some(h) => h.infer_answer(ticket),
            None => Some(Err(crate::host::NO_AI.into())),
        }
    }
    /// SlimSAM on a picture, answered through [`Net::ai_infer_answer`]: `segment(image, points, {
    /// modelId, reuseEmbedding, key })`, Segment Anything's mask of the object under the points
    /// (`{ width, height, data, score }`, data one value a pixel, set where the object is), or
    /// `segmentEverything(image, settings, …)`, every object (`{ width, height, labels, masks,
    /// segments }`: a label map, 0 none and k + 1 segment k, largest first; each segment's whole
    /// mask as a bitset; and its score, area 0–1 and box 0–1 `[x0, y0, x1, y1]`).
    fn ai_segment(&mut self, ask: &SegmentAsk<'_>) -> Ticket {
        self.ai_host().map_or(0, |h| h.segment(ask))
    }
    /// What worker call `ticket` reported since it was last asked (`onProgress(percent)`: Text to
    /// Image's `generateImage`, 0–100 as the picture's image tokens are made; Audio to MIDI's
    /// `audioToMidi`, 0–90 while it listens for notes): the newest.
    fn ai_infer_progress(&mut self, ticket: Ticket) -> Option<f64> {
        self.ai_host()?.infer_progress(ticket)
    }
    /// `transcribe(audio, model)`: a loaded speech model's text for `audio` (16 kHz mono), answered
    /// through [`Net::ai_infer_answer`] (a string). `model` '' is the task's default.
    fn ai_transcribe(&mut self, model: &str, audio: &[f32]) -> Ticket {
        self.ai_host().map_or(0, |h| h.transcribe(model, audio))
    }
    /// `audioToMidi(mono, opts)`: Basic Pitch's notes and the drum hits in `mono` (22.05 kHz),
    /// answered through [`Net::ai_infer_answer`] (`{ notes, drums, bpm, midi }`: each note `{ t,
    /// dur, m, v }` in seconds, MIDI number and velocity 0–1, a drum hit's with `drum`; the tempo,
    /// `opts.tempo` when above 0, else found; the .mid's bytes). `opts`: `{ detail, melody, drums,
    /// tempo }`. The worker loads the model itself: none is loaded first.
    fn ai_audio_to_midi(&mut self, mono: &[f32], opts: &Value) -> Ticket {
        self.ai_host().map_or(0, |h| h.audio_to_midi(mono, opts))
    }
    /// `separateStems(left, right, quality)`: htdemucs' drums, bass, other and vocals of a 44.1 kHz
    /// stereo song, answered through [`Net::ai_infer_answer`] (four `[left, right]`, each channel
    /// numbers or samples), its progress through [`Net::ai_infer_progress`] (0–50 downloading the
    /// model the first time, 50–100 separating). `quality` "fast" or "best". The worker loads the
    /// model itself.
    fn ai_separate_stems(&mut self, left: &[f32], right: &[f32], quality: &str) -> Ticket {
        self.ai_host().map_or(0, |h| h.separate_stems(left, right, quality))
    }
    /// Worker call `ticket` cancelled (Split Stems' separation, on Stop and deletion): the worker
    /// stops working on it. What it answers is no one's.
    fn ai_infer_cancel(&mut self, ticket: Ticket) {
        if let Some(h) = self.ai_host() {
            h.infer_cancel(ticket);
        }
    }
    /// `vadProbs(key, frames)`: Silero's speech probability of each 512-sample frame (16 kHz) of
    /// `frames`, for stream `key` (Silero carries its state between calls), answered through
    /// [`Net::ai_infer_answer`] (an array of numbers). The first call loads the model.
    fn ai_vad_probs(&mut self, key: &str, frames: &[f32]) -> Ticket {
        self.ai_host().map_or(0, |h| h.vad_probs(key, frames))
    }
    /// `releaseVad(key)`: stream `key`'s Silero state freed.
    fn ai_vad_release(&mut self, key: &str) {
        if let Some(h) = self.ai_host() {
            h.vad_release(key);
        }
    }
    /// `getModelInfo(task, model)?.progress ?? 0`: how far a model's download is, in percent.
    fn ai_model_progress(&mut self, task: &str, model: &str) -> f64 {
        self.ai_host().map_or(0.0, |h| h.model_progress(task, model))
    }
    /// A frame starts: the worker's answers that came since the last land now.
    fn ai_frame_start(&mut self) {
        if let Some(h) = self.ai_host() {
            h.frame_start();
        }
    }
    /// A `performance.now()` the browser read as an answer landed between frames (a node timing
    /// its estimate): the recording's readings, in order. A live host has none (the frame's time).
    fn ai_perf_between_frames(&mut self) -> Option<f64> {
        None
    }
    /// `Date.now()` as what an answer set going reads it, between frames (a .mid named): the
    /// recording's readings in a replay, the wall clock live.
    fn ai_date_between_frames(&mut self) -> f64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
    }

    // ── The Live2D node's renderer (registry/characters/live2d/runtime.ts) ─────────────────────
    //
    // One view per node: a Cubism model set up from its files and drawn into the node's canvas,
    // which the node uploads. What the model has (its expressions, motions, parameters) comes back
    // from its load; what it does with them (motions, physics, the picture) is the renderer's.

    /// The Live2D renderer, if this host has one: the methods below forward to it.
    fn live2d_host(&mut self) -> Option<&mut dyn crate::host::Live2dHost> {
        None
    }
    /// Whether the renderer is there: a page loads it with the first node that asks. An error: why
    /// it couldn't be loaded, until a later ask can.
    fn live2d_ready(&mut self) -> Result<bool, String> {
        Ok(true)
    }
    /// Load `ticket` is no longer wanted (the node loads another model): it sets nothing.
    fn live2d_forget(&mut self, _ticket: Ticket) {}
    /// `new Live2DView(width, height)`, drawing into `canvas` (the node's, `width` × `height`): the
    /// view, or the message it threw.
    fn live2d_view(&mut self, canvas: Option<crate::canvas::CanvasId>, width: u32, height: u32) -> Result<u32, String> {
        match self.live2d_host() {
            Some(h) => h.view(canvas, width, height),
            None => Err(NO_LIVE2D.into()),
        }
    }
    /// `view.load(files)`: the model's files read and set up, answered by [`Net::live2d_loaded`]
    /// (after the frame at the soonest).
    fn live2d_load(&mut self, view: u32, files: ModelFiles) -> Ticket {
        self.live2d_host().map_or(0, |h| h.load(view, files))
    }
    /// The answer to load `ticket`, once it's there: what the model has, or why it failed (the
    /// view's model is as it was).
    fn live2d_loaded(&mut self, ticket: Ticket) -> Option<Result<Live2DInfo, String>> {
        match self.live2d_host() {
            Some(h) => h.loaded(ticket),
            None => Some(Err(NO_LIVE2D.into())),
        }
    }
    /// The model load `ticket` set up becomes the view's, the one before let go of: the node still
    /// wants it (a load it has moved on from is dropped, as the browser's `isCurrent` drops it).
    fn live2d_use(&mut self, view: u32, ticket: Ticket) {
        if let Some(h) = self.live2d_host() {
            h.use_load(view, ticket);
        }
    }
    /// `view.play(group, index)`: one of the group's motions (that one, or any that loaded) forced
    /// over what plays; false when none could be.
    fn live2d_play(&mut self, view: u32, group: &str, index: Option<u32>) -> bool {
        self.live2d_host().is_some_and(|h| h.play(view, group, index))
    }
    /// `view.setExpression(name)` (`None` clears it).
    fn live2d_expression(&mut self, view: u32, name: Option<&str>) {
        if let Some(h) = self.live2d_host() {
            h.expression(view, name);
        }
    }
    /// `view.frame(dt, drive, place)`: the model moved on by `dt` seconds and drawn into the
    /// view's canvas.
    fn live2d_frame(&mut self, view: u32, dt: f64, drive: &Live2DDrive<'_>) {
        let Some((canvas, frame)) = self.live2d_host().and_then(|h| h.frame(view, dt, drive)) else {
            return;
        };
        if let Some(g) = self.gfx() {
            let image = crate::canvas::ImageData { id: 0, width: frame.width, height: frame.height, rgba: frame.rgba };
            g.canvas_draw(canvas, &[crate::canvas::Op::PutImageData(Arc::new(image), 0.0, 0.0)]);
        }
    }
    /// `view.unload()`: its model let go of.
    fn live2d_unload(&mut self, view: u32) {
        if let Some(h) = self.live2d_host() {
            h.unload(view);
        }
    }
    /// `view.dispose()`.
    fn live2d_dispose(&mut self, view: u32) {
        if let Some(h) = self.live2d_host() {
            h.dispose(view);
        }
    }
    /// A frame starts: the loads finished since the last land now.
    fn live2d_frame_start(&mut self) {
        if let Some(h) = self.live2d_host() {
            h.frame_start();
        }
    }

    // ── AudioBufferService's capture (services/audio/AudioBufferService.ts) ──────────────────
    //
    // The service listens to an audio node through a context of its own: the node's stream (a
    // `MediaStreamDestination` on the graph that the node is connected to, or the microphone's own
    // stream) into a script processor, which is handed each 2048-frame chunk as it plays. A host
    // without capture refuses to make the context.

    /// `new AudioContext()`: the capture's number and its sample rate, or the error's message.
    fn capture_new(&mut self) -> Result<(Ticket, f64), String> {
        Err("AudioContext isn't in this build".into())
    }
    /// The stream of graph node `stream` joined to capture `capture`'s processor: chunks from now.
    fn capture_source(&mut self, _capture: Ticket, _stream: &str) {}
    /// The chunks capture `capture` was handed since the last call, oldest first.
    fn capture_chunks(&mut self, _capture: Ticket) -> Vec<Vec<f32>> {
        Vec::new()
    }
    /// `audioContext.close()`.
    fn capture_close(&mut self, _capture: Ticket) {}
    /// Whether graph node `node` holds a `MediaStream` of its own (Tone's `UserMedia` once open,
    /// its `_stream`), which the service listens to directly.
    fn audio_has_stream(&mut self, _node: &str) -> bool {
        false
    }

    // ── MediaPipe (services/ai/MediaPipeService.ts) ──────────────────────────────────────────
    //
    // Each task loads on first use, once a session; a caller who asks while it loads is answered
    // with nothing. A host without MediaPipe fails every ask.

    /// The MediaPipe service, if this host has one: the methods below forward to it.
    fn mediapipe_host(&mut self) -> Option<&mut dyn crate::host::MediaPipeHost> {
        None
    }
    /// A `<video>`'s newest frame as pixels (a camera's), for a service to look at; `None` for
    /// anything that isn't a playing video.
    fn video_frame(&mut self, _video: &Value) -> Option<crate::host::Frame> {
        None
    }
    /// `isLoading(kind)`: task `kind` (`"audio"`, `"pose"`, `"face"`, `"hand"`) is loading.
    fn mp_loading(&mut self, kind: &str) -> bool {
        self.mediapipe_host().is_some_and(|h| h.loading(kind))
    }
    /// Whether vision task `kind` can look at a frame of `timestamp_ms` now, its load begun if it
    /// isn't loaded (a pose landmarker's, to look for `max_people`): `false` while it loads, an
    /// error if the load failed (told once; asked again, it loads again). A host that loads within
    /// the look is always ready.
    fn mp_ready(&mut self, kind: &str, _timestamp_ms: f64, max_people: u32) -> Result<bool, String> {
        self.mediapipe_host().map_or(Ok(true), |h| h.ready(kind, max_people))
    }
    /// Whether vision task `kind` keeps its own pace: it looks beside the frame, so it can be asked
    /// every frame and answers with what it saw last.
    fn mp_paces_itself(&mut self, kind: &str) -> bool {
        self.mediapipe_host().is_some_and(|h| h.paces_itself(kind))
    }
    /// `classifyAudio(samples, rate)`: the audio classifier asked (and loaded first, if it isn't).
    fn mp_classify_audio(&mut self, samples: &[f32], rate: f64) -> Ticket {
        self.mediapipe_host().map_or(0, |h| h.classify_audio(samples, rate))
    }
    /// The answer to `ticket` once it has one, told once: the categories, highest first, `None`
    /// for nothing (`null`), or the message of the error it threw.
    fn mp_audio_answer(&mut self, ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
        match self.mediapipe_host() {
            Some(h) => h.audio_answer(ticket),
            None => Some(Err(crate::host::NO_MEDIAPIPE.into())),
        }
    }
    /// A frame starts: the loads that finished since land now.
    fn mp_frame_start(&mut self) {
        if let Some(h) = self.mediapipe_host() {
            h.frame_start();
        }
    }
    /// `mediaPipeService.detectPose(video, timestampMs, maxPeople)`: the pose landmarker's look at
    /// the `<video>`'s newest frame, looking for up to `max_people`. A frame time more than 100 ms
    /// before the last resets the landmarker, and it's loaded first if it isn't, in this call: the
    /// engine awaits the node. `Ok(None)`: nothing to look at (not a playing video); `Err`: the
    /// load failed, with why.
    fn mp_detect_pose(
        &mut self,
        video: &Value,
        timestamp_ms: f64,
        max_people: u32,
    ) -> Result<Option<PoseResult>, String> {
        mp_look(self, video, "pose", timestamp_ms, max_people, |saw| match saw {
            Saw::Pose(r) => Some(r),
            _ => None,
        })
    }
    /// `mediaPipeService.detectFace(video, timestampMs)`: the face landmarker's look (one face,
    /// with blendshapes and the head's matrix), as [`Net::mp_detect_pose`]'s.
    fn mp_detect_face(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<FaceResult>, String> {
        mp_look(self, video, "face", timestamp_ms, 1, |saw| match saw {
            Saw::Face(r) => Some(r),
            _ => None,
        })
    }
    /// `mediaPipeService.detectHands(video, timestampMs)`: the hand landmarker's look (two hands),
    /// as [`Net::mp_detect_pose`]'s.
    fn mp_detect_hands(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<HandResult>, String> {
        mp_look(self, video, "hand", timestamp_ms, 1, |saw| match saw {
            Saw::Hands(r) => Some(r),
            _ => None,
        })
    }
    /// `mediaPipeService.recognizeGestures(video, timestampMs)`: the gesture recognizer's look (two
    /// hands, each with its canned gestures), as [`Net::mp_detect_pose`]'s.
    fn mp_recognize_gestures(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<GestureResult>, String> {
        mp_look(self, video, "gesture", timestamp_ms, 1, |saw| match saw {
            Saw::Gestures(r) => Some(r),
            _ => None,
        })
    }
    /// `mediaPipeService.detectObjects(video, timestampMs)`: the object detector's look (at most
    /// 10, each at least 0.5 sure), as [`Net::mp_detect_pose`]'s.
    fn mp_detect_objects(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<Vec<MpDetection>>, String> {
        mp_look(self, video, "object", timestamp_ms, 1, |saw| match saw {
            Saw::Objects(r) => Some(r),
            _ => None,
        })
    }
    /// `mediaPipeService.segmentImage(video, timestampMs)`: the selfie segmenter's category mask
    /// (an `ImageData` the video's size, white where a person is), as the host holds a picture
    /// (a handle), or `None` when there's nothing to look at.
    fn mp_segment(&mut self, _video: &Value, _timestamp_ms: f64) -> Result<Option<Value>, String> {
        Err("MediaPipe isn't in this build".into())
    }
    /// A `<video>`'s `currentTime`, in seconds: a camera's, when its newest frame was taken.
    /// `None` for anything that isn't a video (`undefined`).
    fn video_time(&mut self, _video: &Value) -> Option<f64> {
        None
    }
    /// A `<video>`'s `videoWidth` and `videoHeight`: a camera's, at its stream's size. `None` for
    /// anything that isn't a video.
    fn video_size(&mut self, _video: &Value) -> Option<(f64, f64)> {
        None
    }

    /// `updateOutputSurface(id, texture)` (services/output/surface.ts): what an output shows,
    /// once a frame, or `None` for no input. A window host draws it; a headless one keeps it.
    fn output_surface(&mut self, id: &str, texture: Option<&Value>) {
        if let Some(g) = self.gfx() {
            g.show(id, texture);
        }
    }
    /// Output `id`'s node is gone (`gcOutputSurfaces`): its surface goes with it.
    fn free_output_surface(&mut self, _id: &str) {}
    /// `sharePicture(node, ask, texture)` (services/share/pictures.ts): Syphon / Spout Out's texture,
    /// shared with other programs under a name, upside down if the second says so. `None`: no more.
    fn share_picture(
        &mut self,
        _node: &str,
        ask: Option<(&str, bool)>,
        _texture: Option<&Value>,
    ) -> Result<(), String> {
        ask.map_or(Ok(()), |_| Err(NO_SHARING.into()))
    }
    /// `sharedPicture(node, ask)`: the picture another program shares, by its name (empty: the first
    /// there is), as a video. `Ok(None)` until it's there. `None` asked: it's let go of.
    fn shared_picture(&mut self, _node: &str, ask: Option<(&str, bool)>) -> Result<Option<Camera>, String> {
        ask.map_or(Ok(None), |_| Err(NO_SHARING.into()))
    }

    /// `isOutputWindowOpen(id)` (services/output/windows.ts): whether Output Window `id` has a
    /// window showing its surface. None without a window host.
    fn output_window_open(&mut self, _id: &str) -> bool {
        false
    }
    /// `holdScreenAwake()` (`true`) and the release it returns (`false`): one hold per holder;
    /// the display stays awake while any is held.
    fn screen_awake(&mut self, _hold: bool) {}

    /// `printToConsole(line, value)` (services/debugPrint.ts): a Console node's print. The browser
    /// shows it in DevTools and the Debug panel; a native host writes it to stderr.
    fn console_log(&mut self, line: &str, value: &Value) {
        eprintln!("{line} {}", display(value));
    }
}

/// A MediaPipe look at a `<video>`'s newest picture, copied if the host's service will look at it now;
/// nothing to look at without one; the service's absence as its error.
fn mp_look<N: Net + ?Sized, T>(
    net: &mut N,
    video: &Value,
    kind: &str,
    at_ms: f64,
    people: u32,
    read: impl FnOnce(Saw) -> Option<T>,
) -> Result<Option<T>, String> {
    let absent = || crate::host::NO_MEDIAPIPE.to_owned();
    let sight = video_number(video).map(|n| Sight { video: n, time: net.video_time(video), at_ms, people });
    let wants = {
        let host = net.mediapipe_host().ok_or_else(absent)?;
        sight.as_ref().is_some_and(|s| host.wants(kind, s))
    };
    let Some(sight) = sight else { return Ok(None) };
    let picture = if wants { net.video_frame(video) } else { None };
    if wants && picture.is_none() {
        return Ok(None);
    }
    let host = net.mediapipe_host().ok_or_else(absent)?;
    Ok(host.look(kind, &sight, picture.as_ref())?.and_then(read))
}

/// Where a model of the AI service stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AiModel {
    Loaded,
    Loading,
    Absent,
}

/// A depth map as the AI service answers one: `channels` values a pixel, rows top first, 0–255
/// (255 nearest).
#[derive(Debug, Clone, PartialEq)]
pub struct DepthMap {
    pub width: u32,
    pub height: u32,
    pub channels: u32,
    pub data: Vec<f64>,
}

/// Which detector [`Net::ai_detect`] asks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Detector {
    /// `detectYolo(imageData, modelUrl, threshold, iou, onProgress)`: a raw YOLO ONNX model,
    /// downloaded on the first call, which reports how far ([`Net::ai_detect_progress`]).
    Yolo,
    /// `detectObjects(imageData, threshold, modelId)`: the transformers pipeline of a catalog model
    /// (the node asks for it while it isn't loaded).
    Objects,
}

/// A detection asked of the AI service: what was read (a texture handle, or `image-data#<n>` for a
/// canvas read) at its size, and the model (YOLO's weights URL, or the catalog model) and the
/// controls as the node passes them on (`iou` undefined for the transformers one).
pub struct DetectAsk<'a> {
    pub detector: Detector,
    pub image: &'a Value,
    pub width: u32,
    pub height: u32,
    pub model: &'a Value,
    pub threshold: &'a Value,
    pub iou: &'a Value,
}

/// Masks asked of the AI service: the picture's pixels, what to find, whether the worker may reuse
/// the picture it encoded last for `key` (only the point or the settings changed), the model (''
/// the default) and the node (`key`).
pub struct SegmentAsk<'a> {
    pub model: &'a str,
    pub image: &'a crate::canvas::ImageData,
    pub what: SegmentWhat<'a>,
    pub reuse: bool,
    pub key: &'a str,
}

/// What a [`SegmentAsk`] finds.
pub enum SegmentWhat<'a> {
    /// The object under the points: `x`, `y` 0–1 from the top left, and a label (1: the object).
    Points(&'a [(f64, f64, f64)]),
    /// Every object (`segmentEverything`): a grid of `per_side` × `per_side` point prompts, masks
    /// scoring under `min_score` or covering under `min_area` (0–1) of the picture left out, at
    /// most `max_segments`.
    Everything { per_side: f64, min_score: f64, min_area: f64, max_segments: f64 },
}

/// What a host without the Live2D renderer answers.
pub const NO_LIVE2D: &str = "Live2D isn't in this build";

/// Where a Live2D model's other files are (`ModelFiles.read`).
#[derive(Debug, Clone)]
pub enum ModelSource {
    /// Beside its `.model3.json` on the web: that URL, the others relative to it.
    Url(String),
    /// In a zip of its folder: the `.model3.json`'s folder in it, and the zip's files by name
    /// (names in a zip are case-sensitive; a model made on Windows may name its files in another
    /// case, so a lookup falls back to any case).
    Zip { dir: String, files: Arc<Vec<(String, Vec<u8>)>> },
}

/// A Live2D model's files (`ModelFiles`): its name (its `.model3.json` without the extension),
/// the `.model3.json` itself, and where the files it names are.
#[derive(Debug, Clone)]
pub struct ModelFiles {
    pub name: String,
    pub settings: Vec<u8>,
    pub source: ModelSource,
}

/// What a Live2D view found in a model (`Live2DInfo`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Live2DInfo {
    pub expressions: Vec<String>,
    /// The motion groups with any motion that loaded, each with its whole count.
    pub motions: Vec<(String, u32)>,
    pub parameters: Vec<String>,
    /// Files the model names that couldn't be read or used (it shows without them).
    pub warnings: Vec<String>,
}

/// What moves a Live2D model in a frame (`Live2DDrive`), and where it's placed (zoom, then x and
/// y in the frame's units at zoom 1).
pub struct Live2DDrive<'a> {
    /// Parameter values to write this frame, by id.
    pub values: &'a [(String, f64)],
    pub mouth: f64,
    pub look: [f64; 2],
    pub blink: bool,
    pub breath: bool,
    pub idle: bool,
    pub zoom: f64,
    pub x: f64,
    pub y: f64,
}

/// Where the OpenCV service's load stands.
#[derive(Debug, Clone, PartialEq)]
pub enum CvStatus {
    /// Not asked to load yet.
    Unloaded,
    Loading,
    Ready,
    /// The load failed, with this message (`getLoadError()`), for the session.
    Failed(String),
}

/// The OpenCV worker's answer to a frame: its picture as a texture, the picture's size, and the
/// op's outputs (`extra`) in the order the worker set them.
#[derive(Debug, Clone, PartialEq)]
pub struct CvAnswer {
    pub texture: Value,
    pub width: f64,
    pub height: f64,
    pub extra: Map,
}

/// A class the MediaPipe audio classifier scored (`{ categoryName, score }`).
#[derive(Debug, Clone, PartialEq)]
pub struct AudioCategory {
    pub name: String,
    pub score: f64,
}

/// A MediaPipe landmark: 0–1 of the image (z in about the same scale), or metres for a world
/// landmark. `presence` only where the model gives one (Pose's).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MpLandmark {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub visibility: f64,
    pub presence: Option<f64>,
}

/// The pose landmarker's look: each body found, in MediaPipe's order, as 33 landmarks in the
/// image and 33 in the world.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct PoseResult {
    pub landmarks: Vec<Vec<MpLandmark>>,
    pub world_landmarks: Vec<Vec<MpLandmark>>,
}

/// A class a MediaPipe vision task scored (`Category`: `{ index, score, categoryName, displayName }`):
/// a blendshape, a hand's handedness.
#[derive(Debug, Clone, PartialEq)]
pub struct MpCategory {
    pub index: f64,
    pub score: f64,
    pub name: String,
    pub display_name: String,
}

/// The face landmarker's look, as the service hands it on: each face's landmarks (478), its
/// blendshapes in the model's order, and its transformation matrix (4 × 4, column-major).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct FaceResult {
    pub landmarks: Vec<Vec<MpLandmark>>,
    pub blendshapes: Vec<Vec<MpCategory>>,
    pub matrices: Vec<Vec<f64>>,
}

/// The hand landmarker's look: each hand's 21 landmarks in the image and the world, and its
/// handedness (the service flattens each hand's list to its one category).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct HandResult {
    pub landmarks: Vec<Vec<MpLandmark>>,
    pub world_landmarks: Vec<Vec<MpLandmark>>,
    pub handedness: Vec<MpCategory>,
}

/// The gesture recognizer's look: each hand's gestures (`categoryName`, `score`; the likeliest
/// first), handedness and landmarks, as the service hands them on.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct GestureResult {
    pub gestures: Vec<Vec<(String, f64)>>,
    pub handedness: Vec<MpCategory>,
    pub landmarks: Vec<Vec<MpLandmark>>,
    pub world_landmarks: Vec<Vec<MpLandmark>>,
}

/// An object the detector found: its box in the video's pixels (`originX`, `originY`, `width`,
/// `height`, `angle`) and its categories.
#[derive(Debug, Clone, PartialEq)]
pub struct MpDetection {
    pub bounding_box: [f64; 5],
    pub categories: Vec<MpCategory>,
}

/// The MediaPipe service's `checkTimestampReset`, per task: a frame time more than 100 ms before
/// the last means playback restarted (the task is reset); otherwise the time is made to rise.
#[derive(Debug, Default)]
pub struct MpTimestamps {
    last: Vec<(&'static str, f64)>,
}

impl MpTimestamps {
    /// The time to hand the task, and whether the task must be reset first.
    pub fn check(&mut self, task: &'static str, timestamp: f64) -> (f64, bool) {
        let at = self.last.iter().position(|(t, _)| *t == task);
        let last = at.map_or(0.0, |i| self.last[i].1);
        let (safe, reset) = if timestamp < last - 100.0 {
            (timestamp, true)
        } else {
            (latch_value::number::js_max(timestamp, last + 1.0), false)
        };
        match at {
            Some(i) => self.last[i].1 = safe,
            None => self.last.push((task, safe)),
        }
        (safe, reset)
    }

    /// `dispose(task)`'s part: the task's last time forgotten.
    pub fn forget(&mut self, task: &str) {
        self.last.retain(|(t, _)| *t != task);
    }
}

/// A value as a native host prints it: text as it is, a number or `undefined` as `String()`
/// gives it, an array or object as JSON (a handle by its name).
pub fn display(value: &Value) -> String {
    match value {
        Value::Str(s) => s.to_string(),
        Value::Array(_) | Value::Object(_) | Value::Bytes(_) | Value::F32(_) => {
            latch_value::json::stringify(value).unwrap_or_else(|| latch_value::number::to_js_string(value))
        }
        Value::Opaque(name) => name.to_string(),
        v => latch_value::number::to_js_string(v),
    }
}

/// What a node asks the camera for (`getUserMedia({ video })`): the size it would like, and a
/// device, asked for exactly (`{ exact }`) or as it would like (`{ ideal }`); `Null` for none.
#[derive(Debug, Clone, PartialEq)]
pub struct CameraAsk {
    pub width: Value,
    pub height: Value,
    pub device: Value,
    pub exact: bool,
}

impl CameraAsk {
    /// The device asked for. A device id is a `DOMString`: Chrome takes `{ exact: 5 }` as "5".
    pub fn device(&self) -> Option<String> {
        match &self.device {
            Value::Null | Value::Undefined => None,
            d => Some(latch_value::number::to_js_string(d)),
        }
    }

    /// The size asked for; a side that isn't one is Chrome's own default, 640 × 480.
    pub fn size(&self) -> (u32, u32) {
        let side = |v: &Value, or: u32| match latch_value::number::to_number(v) {
            n if (1.0..=16384.0).contains(&n) => n as u32,
            _ => or,
        };
        (side(&self.width, 640), side(&self.height, 480))
    }
}

/// The device a flow asks for among the system's, given as `(id, name)`: by its id, else by its
/// name. Chrome adds to a name what a system leaves out (`StreamCam (046d:0893)`, `FaceTime HD
/// Camera (Built-in)`), so one that isn't there as written is looked for without it.
pub fn pick_device<'a>(asked: &str, devices: impl Iterator<Item = (&'a str, &'a str)> + Clone) -> Option<usize> {
    let plain = asked.strip_suffix(')').and_then(|a| a.rsplit_once(" (")).map_or(asked, |(name, _)| name);
    devices
        .clone()
        .position(|(id, _)| id == asked)
        .or_else(|| devices.clone().position(|(_, name)| name == asked))
        .or_else(|| devices.clone().position(|(_, name)| name == plain))
}

/// Whether a device was picked in a browser and saved as its id there, which is made for one site on
/// one computer: no system knows it, so nothing can be told of the device.
pub fn is_browser_device(asked: &str) -> bool {
    asked.len() == 64 && asked.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// A camera stream: the host's number for it and the size its frames come at (`videoWidth`,
/// `videoHeight` of the `<video>` playing it).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Camera {
    pub n: u32,
    pub width: u32,
    pub height: u32,
}

impl Camera {
    /// The `<video>` playing the stream, as a handle (`video#<n>`): what Webcam outputs as `video`.
    pub fn video(&self) -> Value {
        Value::Opaque(format!("handle:video#{}", self.n))
    }

    /// The camera at the size it films now: a phone turned on its side swaps them.
    pub fn now(self, net: &mut dyn Net) -> Camera {
        match net.video_size(&self.video()) {
            Some((w, h)) => Camera { width: w as u32, height: h as u32, ..self },
            None => self,
        }
    }
}

/// The emulator a node's surface runs ([`Net::emulator`]).
#[derive(Debug, Clone, PartialEq)]
pub struct Emulator {
    /// The system's key (`snes`, `n64`…), as the surface resolved it from the ROM or the picker.
    pub core: String,
    pub ready: bool,
}

/// A WebCodecs codec's `state`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodecState {
    Unconfigured,
    Configured,
    Closed,
}

/// What a codec made ([`Net::codec_take`]).
#[derive(Debug, Clone, PartialEq)]
pub enum Coded {
    /// A decoder's frame: its number (the handle `frame#<n>` draws it) and size.
    Frame { frame: u32, width: u32, height: u32 },
    /// An encoder's chunk.
    Chunk { key: bool, timestamp: f64, data: Vec<u8> },
    /// The codec failed (an `EncodingError`) and closed itself.
    Error,
}

/// What a `<video>` was given before its file ([`Net::video_open`]): `loop`, `playbackRate`,
/// `volume` and `muted` as the element holds them.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VideoProps {
    pub looping: bool,
    pub rate: f64,
    pub volume: f64,
    pub muted: bool,
}

/// How a video file plays ([`Net::video_state`]).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VideoFile {
    pub paused: bool,
    /// `currentTime`, in seconds.
    pub time: f64,
    /// `duration`: NaN until it loads.
    pub duration: f64,
    /// `readyState`: 0 nothing yet, 1 its length and size known, 2 and up a frame to show.
    pub ready: u8,
    pub width: u32,
    pub height: u32,
}

impl VideoFile {
    /// Opened, not loaded (or failed to).
    pub const LOADING: VideoFile =
        VideoFile { paused: true, time: 0.0, duration: f64::NAN, ready: 0, width: 0, height: 0 };
}

/// A shared screen ([`Net::display_open`]): its stream, numbered with the cameras' and played in a
/// `<video>` the same way ([`Camera::video`]); what was shared (`displaySurface`: `monitor`,
/// `window` or `browser`); and whether its sound is shared too.
#[derive(Debug, Clone, PartialEq)]
pub struct Display {
    pub stream: Camera,
    pub surface: String,
    pub audio: bool,
}

/// The camera stream a `<video>` handle ([`Camera::video`]) plays, by its number.
/// The number of a canvas read's handle (`image-data#<n>`).
pub fn image_data_number(v: &Value) -> Option<u64> {
    match v {
        Value::Opaque(h) => h.strip_prefix("handle:image-data#")?.parse().ok(),
        _ => None,
    }
}

pub fn video_number(v: &Value) -> Option<u32> {
    match v {
        Value::Opaque(h) => h.strip_prefix("handle:video#")?.parse().ok(),
        _ => None,
    }
}

/// A loaded picture: the host's number for its load (`image#<n>`, as the recordings name it)
/// and its natural size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Picture {
    pub n: u32,
    pub width: u32,
    pub height: u32,
}

/// How a picture's load ended: its `load` event, or its `error`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PictureLoad {
    Loaded(Picture),
    Failed,
}

/// A device's motion event, as the window hears it: degrees, m/s², degrees per second; `None`
/// where the event gives null (or not a number).
#[derive(Clone, Debug, PartialEq)]
pub enum MotionEvent {
    /// `deviceorientation`: `alpha`, `beta`, `gamma`, and Safari's `webkitCompassHeading`.
    Orientation { alpha: Option<f64>, beta: Option<f64>, gamma: Option<f64>, compass: Option<f64> },
    /// `devicemotion`: `acceleration`, `accelerationIncludingGravity` (x, y, z) and `rotationRate`
    /// (alpha, beta, gamma), each `None` where the event has none.
    Motion {
        acceleration: Option<[Option<f64>; 3]>,
        gravity: Option<[Option<f64>; 3]>,
        rotation: Option<[Option<f64>; 3]>,
    },
}

/// A position fix (`GeolocationCoordinates`): degrees, metres, metres per second; altitude and
/// speed where the device knows them.
#[derive(Clone, Debug, PartialEq)]
pub struct GeoFix {
    pub latitude: f64,
    pub longitude: f64,
    pub accuracy: f64,
    pub altitude: Option<f64>,
    pub speed: Option<f64>,
}

/// What a position watch hears: a fix, or a `GeolocationPositionError`'s code (1 denied,
/// 2 unavailable, 3 timed out).
#[derive(Clone, Debug, PartialEq)]
pub enum GeoEvent {
    Fix(GeoFix),
    Error(u32),
}

/// A controller as `navigator.getGamepads()` lists it (Standard Gamepad layout).
#[derive(Debug, Clone, PartialEq)]
pub struct Gamepad {
    pub id: String,
    pub connected: bool,
    /// Each button's value, 0..1.
    pub buttons: Vec<f64>,
    /// Each axis, -1..1 (sticks: x right, y down).
    pub axes: Vec<f64>,
}

/// Work a gone node left going (see [`Net::linger`]): run with the network and the time (ms, on
/// the nodes' total-time clock), it says whether there is more to do.
pub type Lingering = Box<dyn FnMut(&mut dyn Net, f64) -> bool + Send>;

/// What a deck call fails with on a host without Stream Decks.
pub const NO_DECK: &str = "no Stream Deck";

/// A Stream Deck as a handle shows it: `PRODUCT_NAME`, its `CONTROLS` and
/// `calculateFillPanelDimensions()`.
#[derive(Debug, Clone, PartialEq)]
pub struct DeckInfo {
    pub handle: u64,
    pub model: String,
    /// Its buttons: each one's index, and whether it shows anything (a `feedbackType` other than
    /// `none`; a Pedal's show nothing).
    pub buttons: Vec<(u32, bool)>,
    /// The size of every key's screen together, in pixels, if they have screens.
    pub panel: Option<(u32, u32)>,
}

/// What a deck handle hears.
#[derive(Debug, Clone, PartialEq)]
pub enum DeckEvent {
    /// A button went down (its index).
    Down(u32),
    Up(u32),
    /// The library's `error` event: its message.
    Error(String),
}

/// How a Web Bluetooth promise settled when it was asked: at once, or not yet, its answer then
/// coming from [`Net::ble_answer`] with this ticket.
#[derive(Debug, Clone, PartialEq)]
pub enum Reply<T> {
    Now(Result<T, DomError>),
    Later(Ticket),
}

impl<T> Reply<T> {
    /// A rejection at once.
    pub fn err(e: DomError) -> Reply<T> {
        Reply::Now(Err(e))
    }

    /// However it settles, nothing hears of it.
    pub fn ignore(self, net: &mut dyn Net) {
        if let Reply::Later(ticket) = self {
            net.ble_ignore(ticket);
        }
    }

    pub fn map<U>(self, f: impl FnOnce(T) -> U) -> Reply<U> {
        match self {
            Reply::Now(r) => Reply::Now(r.map(f)),
            Reply::Later(t) => Reply::Later(t),
        }
    }
}

/// What a later GATT answer carries: what the operation it answers gives.
#[derive(Debug, Clone, PartialEq)]
pub enum BleValue {
    /// Connecting, notifications on or off, a write.
    Done,
    /// `requestDevice`: the device chosen.
    Device(BleDevice),
    /// `getDevices`.
    Devices(Vec<BleDevice>),
    /// `getPrimaryService`: the UUID.
    Service(String),
    /// `getPrimaryServices`.
    Services(Vec<String>),
    /// `getCharacteristic`: the UUID and properties.
    Characteristic(String, Vec<String>),
    /// `getCharacteristics`.
    Characteristics(Vec<(String, Vec<String>)>),
    /// `readValue`.
    Bytes(Vec<u8>),
}

// What an answer carries, for the operation that asked (another kind is the host's bug: nothing).
impl BleValue {
    pub fn device(self) -> BleDevice {
        match self {
            BleValue::Device(d) => d,
            v => mismatched(v),
        }
    }

    pub fn devices(self) -> Vec<BleDevice> {
        match self {
            BleValue::Devices(d) => d,
            v => mismatched(v),
        }
    }

    pub fn service(self) -> String {
        match self {
            BleValue::Service(s) => s,
            v => mismatched(v),
        }
    }

    pub fn services(self) -> Vec<String> {
        match self {
            BleValue::Services(s) => s,
            v => mismatched(v),
        }
    }

    pub fn characteristic(self) -> (String, Vec<String>) {
        match self {
            BleValue::Characteristic(uuid, props) => (uuid, props),
            v => mismatched(v),
        }
    }

    pub fn characteristics(self) -> Vec<(String, Vec<String>)> {
        match self {
            BleValue::Characteristics(c) => c,
            v => mismatched(v),
        }
    }

    pub fn bytes(self) -> Vec<u8> {
        match self {
            BleValue::Bytes(b) => b,
            v => mismatched(v),
        }
    }
}

/// What a GATT operation gives, read from its later answer.
pub trait FromBle {
    fn from_ble(v: BleValue) -> Self;
}

impl FromBle for () {
    fn from_ble(_: BleValue) {}
}

impl FromBle for BleDevice {
    fn from_ble(v: BleValue) -> BleDevice {
        v.device()
    }
}

impl FromBle for Vec<BleDevice> {
    fn from_ble(v: BleValue) -> Vec<BleDevice> {
        v.devices()
    }
}

impl FromBle for String {
    fn from_ble(v: BleValue) -> String {
        v.service()
    }
}

impl FromBle for Vec<String> {
    fn from_ble(v: BleValue) -> Vec<String> {
        v.services()
    }
}

impl FromBle for (String, Vec<String>) {
    fn from_ble(v: BleValue) -> (String, Vec<String>) {
        v.characteristic()
    }
}

impl FromBle for Vec<(String, Vec<String>)> {
    fn from_ble(v: BleValue) -> Vec<(String, Vec<String>)> {
        v.characteristics()
    }
}

impl FromBle for Vec<u8> {
    fn from_ble(v: BleValue) -> Vec<u8> {
        v.bytes()
    }
}

fn mismatched<T: Default>(v: BleValue) -> T {
    debug_assert!(false, "a GATT answer of the wrong kind: {v:?}");
    T::default()
}

/// An error a Web API's promise rejected with: its `name` and `message`.
#[derive(Debug, Clone, PartialEq)]
pub struct DomError {
    pub name: String,
    pub message: String,
}

impl DomError {
    pub fn new(name: &str, message: &str) -> DomError {
        DomError { name: name.to_owned(), message: message.to_owned() }
    }
}

/// A Bluetooth device as `requestDevice` gives it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct BleDevice {
    pub id: String,
    /// `device.name`: undefined when it advertises none.
    pub name: Option<String>,
}

/// Which `writeValue…` a node calls.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BleWrite {
    /// `writeValue`: whichever write the characteristic has.
    Default,
    WithResponse,
    WithoutResponse,
}

/// What a device's listener heard.
#[derive(Debug, Clone, PartialEq)]
pub enum BleEvent {
    /// `characteristicvaluechanged` on the characteristic with this UUID.
    Notify { characteristic: String, bytes: Vec<u8> },
    /// `gattserverdisconnected`.
    Drop,
}

/// A port as `getPorts()` lists it: its id, its USB ids, and whether it's open (its `readable` or
/// `writable` there), by this node or anything else on the page.
#[derive(Debug, Clone, PartialEq)]
pub struct SerialPortInfo {
    pub port: u64,
    pub usb: Option<(u16, u16)>,
    pub open: bool,
}

/// How long [`Net::serial_port_write_after_break`] holds the line: DMX's break is 88 µs at least,
/// 1 s at most.
pub const SERIAL_BREAK: std::time::Duration = std::time::Duration::from_micros(200);

/// The ports the page may use ([`Net::serial_ports`]), or that they are still being listed.
#[derive(Debug, Clone, PartialEq)]
pub enum SerialList {
    Done(Vec<SerialPortInfo>),
    Pending(Ticket),
}

/// A port asked for ([`Net::serial_open`]): open or refused, or still being chosen (a browser's
/// chooser), its end then from [`Net::serial_opened`].
#[derive(Debug, Clone, PartialEq)]
pub enum SerialOpen {
    Done(Result<Ticket, String>),
    Pending(Ticket),
}

/// How work on a serial port went when asked: done (the message of its error, if it failed),
/// or still going (a stuck interface), its end then from [`Net::serial_port_settled`].
#[derive(Debug, Clone, PartialEq)]
pub enum SerialIo {
    Done(Result<(), String>),
    Pending(Ticket),
}

/// What a serial port's read loop got.
#[derive(Debug, Clone, PartialEq)]
pub enum SerialEvent {
    Data(Vec<u8>),
    /// The stream ended: done (`None`), or a read threw an error (its name and message).
    End(Option<(String, String)>),
}

/// A MIDI port as the page sees it. `serial` tells two pluggings of one id apart: a port
/// unplugged and plugged in again is a new `MIDIPort` (as the stories' fake makes it).
#[derive(Debug, Clone, PartialEq)]
pub struct MidiPort {
    pub id: String,
    pub name: String,
    pub input: bool,
    pub connected: bool,
    pub serial: u64,
}

/// What happens to the page's MIDI.
#[derive(Debug, Clone, PartialEq)]
pub enum MidiEvent {
    /// A port plugged in (`statechange`): new, or a new `MIDIPort` for an id seen before, which
    /// keeps that id's place in the list.
    Plug(MidiPort),
    /// The port with this id unplugged (`statechange`).
    Unplug(String),
    /// A message at the input with this id, and its `timeStamp`.
    Message { id: String, bytes: Vec<u8>, time_stamp: f64 },
    /// The page's access request was granted.
    Ready,
    /// It was refused: the error's name and message.
    Refused { name: String, message: String },
}

/// What happens on a node's own socket: its handlers' events.
#[derive(Debug, Clone, PartialEq)]
pub enum SocketEvent {
    Open,
    /// A binary message's bytes.
    Message(Vec<u8>),
    Error,
    Close,
}

/// A host with no connections: every lookup finds none, as in a flow without any.
#[derive(Debug, Default)]
pub struct NoNet;

/// [`NoNet`]'s answers, for every host without connections.
macro_rules! no_connections {
    () => {
        fn connection(&mut self, _id: &str) -> Option<&mut dyn Connection> {
            None
        }
        fn listener_connection(&mut self, _listener: Listener) -> Option<&mut dyn Connection> {
            None
        }
        fn take(&mut self, _listener: Listener) -> Vec<Message> {
            Vec::new()
        }
        fn unlisten(&mut self, _listener: Listener) {}
        fn settled(&mut self, _ticket: Ticket) -> Option<Settled> {
            None
        }
        fn fetch(&mut self, _request: Request) -> Ticket {
            0
        }
        fn fetched(&mut self, _ticket: Ticket) -> Option<Fetched> {
            None
        }
        fn cancel(&mut self, _ticket: Ticket) {}
        fn answered(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
            None
        }
        fn socket_open(&mut self, _url: &str, _protocol: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _socket: Ticket) -> Vec<SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _socket: Ticket, _bytes: &[u8]) {}
        fn socket_close(&mut self, _socket: Ticket) {}
    };
}

impl Net for NoNet {
    no_connections!();
}

/// No connections, but a shader renderer: a run offline still draws.
pub struct Offline(pub Box<dyn crate::gfx::Gfx>);

impl Net for Offline {
    no_connections!();
    fn gfx(&mut self) -> Option<&mut dyn crate::gfx::Gfx> {
        Some(self.0.as_mut())
    }
}

/// One connection: an adapter, as its handle shows it.
pub trait Connection {
    /// `adapter.protocol`: `"mqtt"`, `"websocket"`, `"http"`…
    fn protocol(&self) -> &str;
    fn status(&self) -> Status;
    /// `adapter.canConnect?.() ?? true`: false while it is dialling or reconnecting on its own.
    fn can_connect(&self) -> bool;
    /// `store.connect(id)`, which carries on in the background.
    fn dial(&mut self);
    /// The config the store lists for it (`ConnectionConfig`: `url`, `name`…), for nodes that make
    /// their own client from it (CLASP). `Undefined` when the host keeps none.
    fn config(&self) -> Value {
        Value::Undefined
    }
    /// Its MQTT handle, if it is an MQTT connection.
    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        None
    }
    /// Its HTTP handle, if it is an HTTP connection.
    fn http(&mut self) -> Option<&mut dyn Http> {
        None
    }
    /// Its WebSocket handle, if it is a WebSocket connection.
    fn socket(&mut self) -> Option<&mut dyn Socket> {
        None
    }
    /// Its AI Endpoint handle, if it is an AI Endpoint connection.
    fn ai_endpoint(&mut self) -> Option<&mut dyn AiEndpoint> {
        None
    }
}

/// A listener a node registered (`onMessage`), numbered by the host.
pub type Listener = u64;
/// A publish, numbered by the host.
pub type Ticket = u64;

/// A file FFmpeg is given: its bytes, or a Blob that stays the page's, however big.
#[derive(Clone, Debug)]
pub enum Media {
    Bytes(Vec<u8>),
    Page {
        blob: Value,
        size: usize,
        /// Its first bytes, which tell a picture's format.
        head: Vec<u8>,
    },
}

impl Media {
    pub fn size(&self) -> usize {
        match self {
            Media::Bytes(b) => b.len(),
            Media::Page { size, .. } => *size,
        }
    }
    /// Its first bytes, four at least where it has them.
    pub fn head(&self) -> &[u8] {
        match self {
            Media::Bytes(b) => b,
            Media::Page { head, .. } => head,
        }
    }
}

/// What a run of FFmpeg makes that is read after it: a file, every file whose name a JavaScript
/// regular expression matches, or nothing.
pub enum Made {
    Nothing,
    File(String),
    Matching(String),
}

/// A page's file (`host/kinds.ts`): a Blob's type and, for a File, its name's extension; both ''
/// for bytes of another kind than the nodes'.
pub fn page_file(v: &Value) -> Option<(&str, &str)> {
    let Value::Opaque(h) = v else { return None };
    let kind = h.strip_prefix("handle:")?.split('#').next()?;
    if kind == "bytes" { Some(("", "")) } else { kind.strip_prefix("blob:")?.split_once(':') }
}

/// What a recorder node gives its take in a frame ([`Net::take_frame`]).
pub struct TakeFrame<'a> {
    /// The Record and Stop triggers.
    pub record: bool,
    pub stop: bool,
    /// Its wired sound; nullish: everything LATCH plays.
    pub audio: &'a Value,
    /// Its controls as they're set, which its buttons and Stop read.
    pub controls: &'a latch_value::Map,
    /// Record Video's picture; `None` for Record Audio.
    pub video: Option<TakePicture>,
}

/// What Record Video records: the canvas its wired texture was copied to (none: the latest
/// output's), and the controls as the frame reads them, wired ones too.
pub struct TakePicture {
    pub canvas: Option<CanvasId>,
    pub fps: f64,
    pub format: String,
    pub sound: bool,
    /// Megabits a second.
    pub quality: f64,
    pub file_name: String,
    pub auto_download: bool,
}

/// What a recorder node shows of its take (services/capture/takes.ts).
pub struct TakeNow {
    pub recording: bool,
    pub seconds: f64,
    /// The last file's name, and the file.
    pub file: String,
    pub take: Value,
    /// A take was finished since the last frame.
    pub done: bool,
    pub status: String,
}

impl TakeNow {
    /// The outputs both recorders have.
    pub fn outputs(&self) -> crate::Outputs {
        let mut out = crate::Outputs::new();
        out.insert("recording".into(), Value::Bool(self.recording));
        out.insert("seconds".into(), Value::Num(self.seconds));
        out.insert("file".into(), Value::from(self.file.as_str()));
        out.insert("done".into(), Value::Num(if self.done { 1.0 } else { 0.0 }));
        out.insert("status".into(), Value::from(self.status.as_str()));
        out
    }
}

/// What a take records (`startRecording`): a canvas captured at a frame rate (`captureStream(fps)`),
/// with its size as the take begins; the audio streams; and the video bit rate asked for. With no
/// canvas the take is audio only, of the audio types.
pub struct RecordAsk<'a> {
    pub canvas: Option<(CanvasId, f64, f64, f64)>,
    pub audio: &'a [String],
    pub video_bits: Option<f64>,
}

/// @hackbuild/media's `RECORDER_TYPES`: what a video take asks for, best first.
pub const RECORDER_TYPES: &[&str] = &[
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4;codecs=avc1,mp4a",
    "video/mp4",
];
/// recorder.ts's `AUDIO_TYPES`: what a take of sound alone asks for, best first.
pub const RECORDER_AUDIO_TYPES: &[&str] =
    &["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];

/// What a host with no recorder throws (@hackbuild/media's `record()` with no `MediaRecorder`).
pub const NO_RECORDER: &str = "no MediaRecorder in this browser. recording is off.";

/// An entry of Store's cache: the value under a name.
#[derive(Debug, Clone, PartialEq)]
pub struct StoreEntry {
    pub value: Value,
    pub exists: bool,
    pub loaded: bool,
    /// Bumped on every change, so nodes can fire Changed.
    pub version: f64,
}

/// A host's cache of Store's values ([`Net::store_shared`]), as services/data/store.ts has it.
pub trait SharedStore {
    /// `readStored(scope, key)`, as it stands now (a first read starts it loading).
    fn read(&mut self, scope: &str, key: &str) -> StoreEntry;
    /// `writeStored(scope, key, value)`: the reason when it can't be kept.
    fn write(&mut self, scope: &str, key: &str, value: &Value) -> Option<String>;
    /// `clearStored(scope, key)`.
    fn clear(&mut self, scope: &str, key: &str);
    /// `reloadStored(scope, key)`.
    fn reload(&mut self, scope: &str, key: &str);
}

/// How a read of Store's table went ([`Net::store_got`]).
#[derive(Debug, Clone, PartialEq)]
pub enum StoreRead {
    /// The row's value.
    Row(Value),
    /// No row by that id.
    Missing,
    /// The table failed (no database).
    Failed,
}

/// A message as an adapter hands it to a listener: `{ topic?, data }`.
#[derive(Debug, Clone, PartialEq)]
pub struct Message {
    pub topic: Option<String>,
    pub data: Value,
}

/// How a publish settled: when, among everything the host settled (`seq`), and whether it was sent
/// or refused with the error's message.
#[derive(Debug, Clone, PartialEq)]
pub struct Settled {
    pub seq: u64,
    pub result: Result<(), String>,
}

/// `MqttHandle`. Topics and QoS travel as the node read them, for the host to read: the
/// TypeScript passes them on unchecked.
pub trait Mqtt {
    fn subscribe(&mut self, topic: &Value, qos: &Value);
    fn unsubscribe(&mut self, topic: &Value);
    /// `onMessage(cb)`: from now on, each message that arrives is kept for the listener.
    fn listen(&mut self) -> Listener;
    /// `publish(topic, data, { qos })`; [`Net::settled`] says later how it went.
    fn publish(&mut self, topic: &Value, data: &Value, qos: &Value) -> Ticket;
}

/// `WebSocketHandle`: one duplex channel, no topics. Messages come with no topic.
pub trait Socket {
    /// `onMessage(cb)`: from now on, each message that arrives is kept for the listener.
    fn listen(&mut self) -> Listener;
    /// `send(data)`: a string as it is, anything else as JSON. The node never learns how it went.
    fn send(&mut self, data: &Value);
}

/// A request a node hands the host to send: `fetch(url, init)` as the node built it. The node
/// keeps the decisions (headers, body, reading the reply); the host only carries it.
#[derive(Debug, Clone, PartialEq)]
pub struct Request {
    pub url: String,
    /// `init.method`, as the node read it.
    pub method: Value,
    /// `init.headers`: an object, its values as given (fetch makes them strings).
    pub headers: Value,
    /// `init.body`, when it has one.
    pub body: Option<String>,
    /// The node's timeout in ms, as it read it (`setTimeout` coerces it).
    pub timeout: Value,
}

/// How a fetch ended.
#[derive(Debug, Clone, PartialEq)]
pub enum Fetched {
    /// A response: its status, its `content-type` header (`""` when none) and its body's bytes
    /// (`res.arrayBuffer()`; [`body_text`] is `res.text()`).
    Response { status: f64, content_type: String, body: Vec<u8> },
    /// `fetch` rejected, with this message.
    Failed(String),
    /// The node's timeout came first.
    TimedOut,
}

/// What an FFmpeg instance's load or run came to ([`Net::ffmpeg_answer`]): a load `Ok(None)`, a
/// run its exit code and the log lines it wrote, a failure its message.
pub type FfmpegAnswer = Result<Option<(f64, Vec<String>)>, String>;

/// Why FFmpeg fails on a host without it.
pub const NO_FFMPEG: &str = "FFmpeg isn't available here";

/// Why [`Net::asset_add`] fails on a host with no library.
/// Chrome's words for a picked file that is gone (a `NotFoundError`).
pub const FILE_GONE: &str = "A requested file or directory could not be found at the time an operation was processed.";

/// A folder picked with a node's button ([`Net::folder_picked`]).
pub struct PickedFolder {
    /// Its id while the host keeps it: `folder:N`.
    pub source: String,
    /// The `.sfz` files in it, by path, sorted.
    pub sfz: Vec<String>,
}

/// A picked file as read (`fileOpen`, `getFile()`).
#[derive(Clone, Debug, PartialEq)]
pub struct PickedFile {
    pub name: String,
    /// Its type (`file.type`), for its URL.
    pub mime: String,
    /// `file.size`: what the node reads depends on it (text up to 16 MB, bytes up to 64 MB). A
    /// host may leave `bytes` empty past 64 MB.
    pub size: f64,
    pub bytes: Arc<Vec<u8>>,
    /// Whether it can be read again (the File System Access API gave a handle).
    pub handle: bool,
    /// `URL.createObjectURL(file)`, made as it was read: the host's fetch answers it until revoked.
    pub url: String,
}

pub const NO_LIBRARY: &str = "there's no asset library to add it to (run with --assets <dir>)";

/// A sample's file on the site (`samples.json`, the app's `SAMPLES`): `sample:galaxy` is
/// `galaxy.spz`, read from `/samples/` as the app reads a sample the browser hasn't kept.
pub fn sample_file(id: &str) -> Option<&'static str> {
    static TABLE: std::sync::OnceLock<HashMap<String, &'static str>> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        let Ok(Value::Object(m)) = latch_value::json::parse(include_str!("samples.json")) else {
            panic!("samples.json is an object")
        };
        m.iter()
            .filter_map(|(id, f)| match f {
                Value::Str(f) => Some((id.clone(), &*Box::leak(f.clone().into_boxed_str()))),
                _ => None,
            })
            .collect()
    });
    table.get(id).copied()
}

/// `res.text()`: the body decoded as UTF-8, a leading byte order mark dropped and what isn't
/// UTF-8 replaced (U+FFFD), as the Encoding standard's UTF-8 decode does.
pub fn body_text(body: &[u8]) -> String {
    String::from_utf8_lossy(body.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(body)).into_owned()
}

/// `HttpHandle`: requests through a connection, which holds the base URL and credentials.
/// Arguments travel as the node read them.
pub trait Http {
    /// `request({ method, path, headers, body })`; [`Net::answered`] says later how it went.
    fn request(&mut self, method: &Value, path: &Value, headers: &Value, body: &Value) -> Ticket;
    /// `executeTemplate(templateId, params, opts)`.
    fn execute_template(&mut self, template: &Value, params: &Value, opts: &Value) -> Ticket;
}

/// `AiEndpointHandle` (services/connections/adapters/AiEndpointAdapter.ts): a language model on a
/// server, which the host reaches with the URL, model and key the connection holds. The node hands
/// it messages and options and reads the reply's text; it never sees the key. The chat engine's
/// other events (think blocks, tool calls, the result with its stats) stay in the host, since no
/// node reads them.
pub trait AiEndpoint {
    /// `stream(messages, opts)`, the options as the node built them, without the abort signal
    /// ([`Net::chat_abort`] is that). [`Net::chat`] says what arrives. Replies number apart from
    /// everything else.
    fn stream(&mut self, messages: &Value, opts: &Value) -> Ticket;
    /// `ask(imageUrl, question, opts)`: the endpoint's vision model asked about a picture (a JPEG
    /// data URL), the options without the abort signal. A reply as [`AiEndpoint::stream`]'s is:
    /// its text, then its end ([`Net::chat`]), or its failure; [`Net::chat_abort`] aborts it.
    fn ask(&mut self, image_url: &str, question: &str, opts: &Value) -> Ticket;
}

/// A generation on this GPU ([`Net::gpu_llm`]).
#[derive(Debug, Clone, PartialEq)]
pub struct GpuLlm {
    /// `GenStatus`: `idle`, `unsupported`, `loading`, `generating`, `done` or `error`.
    pub status: String,
    pub text: String,
    pub error: Option<String>,
}

/// One step of a reply from an [`AiEndpoint`], as the node sees it.
#[derive(Debug, Clone, PartialEq)]
pub enum ChatStep {
    /// A chunk of its text.
    Text(String),
    /// It ended.
    End,
    /// It failed, with the message the adapter threw (the key scrubbed out).
    Failed(String),
}

/// A dial at most this often per connection (`RECONNECT_THROTTLE_MS`).
pub const RECONNECT_THROTTLE_MS: f64 = 2000.0;

/// When each connection was last dialled (`lastConnectAttempt`): shared by every node, and never
/// cleared, as the TypeScript module's map isn't.
#[derive(Debug, Default)]
pub struct DialThrottle {
    last: HashMap<String, f64>,
}

impl Shared for DialThrottle {}

impl DialThrottle {
    /// `resolveConnectionHandle`'s auto-connect: a connection that isn't connected and can take a
    /// dial is dialled, at most every [`RECONNECT_THROTTLE_MS`]; a connected one forgets its last
    /// attempt. `now` reads `Date.now()` only when it is needed, as the TypeScript does.
    pub fn visit(&mut self, id: &str, conn: &mut dyn Connection, now: impl FnOnce() -> f64) {
        if conn.status() != Status::Connected && conn.can_connect() {
            let now = now();
            if now - self.last.get(id).copied().unwrap_or(0.0) >= RECONNECT_THROTTLE_MS {
                self.last.insert(id.to_owned(), now);
                conn.dial();
            }
        } else {
            self.last.remove(id);
        }
    }
}

/// Audio Code's engine (services/audio/audioCode.ts): the user's `process(input, output, params)`
/// run on each block of 128 inside the audio thread. A live host's audio graph gets one from a
/// host that has a JavaScript engine (latch-code's QuickJS), through [`AudioScripts`].
pub trait AudioScript: Send {
    /// The code compiled, as the processor's `compile` does: the message it posts (`null` as
    /// `Ok`). Empty code stops it without a message: `None`.
    fn compile(&mut self, code: &str) -> Option<Result<(), String>>;
    /// One block: `input` left and right, `output` left and right written (128 each), the
    /// params' `p1`–`p4`, the context's rate, time and frame. An error stops the code (it is
    /// posted); the output is then silent.
    fn process(&mut self, block: AudioBlock<'_>) -> Result<(), String>;
}

/// What a block of Audio Code is given.
pub struct AudioBlock<'a> {
    pub input: [&'a [f32]; 2],
    pub output: [&'a mut [f32]; 2],
    pub params: [f32; 4],
    pub sample_rate: f32,
    pub time: f64,
    pub frame: u64,
}

/// Makes an Audio Code engine for each processor.
pub type AudioScripts = std::sync::Arc<dyn Fn() -> Box<dyn AudioScript> + Send + Sync>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_task_frame_time_rises_and_a_restart_resets_it() {
        let mut t = MpTimestamps::default();
        assert_eq!(t.check("pose", 1000.0), (1000.0, false));
        // the same frame time again, or a little back (jitter): a millisecond on
        assert_eq!(t.check("pose", 1000.0), (1001.0, false));
        assert_eq!(t.check("pose", 950.0), (1002.0, false));
        // more than 100 ms back: playback restarted
        assert_eq!(t.check("pose", 16.0), (16.0, true));
        assert_eq!(t.check("pose", 33.0), (33.0, false));
        // each task its own
        assert_eq!(t.check("face", 5.0), (5.0, false));
        t.forget("pose");
        assert_eq!(t.check("pose", 10.0), (10.0, false));
    }

    struct Fake {
        status: Status,
        can: bool,
        dials: u32,
    }

    impl Connection for Fake {
        fn protocol(&self) -> &str {
            "mqtt"
        }
        fn status(&self) -> Status {
            self.status
        }
        fn can_connect(&self) -> bool {
            self.can
        }
        fn dial(&mut self) {
            self.dials += 1;
        }
    }

    #[test]
    fn dials_at_most_every_two_seconds_and_forgets_once_connected() {
        let mut t = DialThrottle::default();
        let mut c = Fake { status: Status::Disconnected, can: true, dials: 0 };
        for now in [5_000.0, 6_999.0, 7_000.0] {
            t.visit("b", &mut c, || now);
        }
        assert_eq!(c.dials, 2);
        c.status = Status::Connected;
        t.visit("b", &mut c, || panic!("a connected connection reads no clock"));
        c.status = Status::Error;
        t.visit("b", &mut c, || 7_001.0); // forgotten: dials at once
        assert_eq!(c.dials, 3);
    }

    #[test]
    fn a_first_dial_waits_until_two_seconds_after_the_epoch() {
        // `lastConnectAttempt.get(id) ?? 0`: a clock reading under 2000 ms never dials.
        let mut t = DialThrottle::default();
        let mut c = Fake { status: Status::Disconnected, can: true, dials: 0 };
        t.visit("b", &mut c, || 1_999.0);
        assert_eq!(c.dials, 0);
    }

    struct Host(Fake);

    impl Net for Host {
        fn connection(&mut self, id: &str) -> Option<&mut dyn Connection> {
            (id == "broker").then_some(&mut self.0 as &mut dyn Connection)
        }
        fn listener_connection(&mut self, _listener: Listener) -> Option<&mut dyn Connection> {
            None
        }
        fn take(&mut self, _listener: Listener) -> Vec<Message> {
            Vec::new()
        }
        fn unlisten(&mut self, _listener: Listener) {}
        fn settled(&mut self, _ticket: Ticket) -> Option<Settled> {
            None
        }
        fn fetch(&mut self, _request: Request) -> Ticket {
            0
        }
        fn fetched(&mut self, _ticket: Ticket) -> Option<Fetched> {
            None
        }
        fn cancel(&mut self, _ticket: Ticket) {}
        fn answered(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
            None
        }
        fn socket_open(&mut self, _url: &str, _protocol: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _socket: Ticket) -> Vec<SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _socket: Ticket, _bytes: &[u8]) {}
        fn socket_close(&mut self, _socket: Ticket) {}
    }

    struct At(f64);

    impl crate::Clock for At {
        fn date_now(&mut self) -> f64 {
            self.0
        }
        fn performance_now(&mut self) -> f64 {
            self.0
        }
    }

    /// `ctx.connection(protocol)` for a node whose `connectionId` input is `id`.
    fn lookup(
        host: &mut Host,
        shared: &mut crate::shared::SharedState,
        id: Value,
        protocol: Option<&str>,
    ) -> Option<Status> {
        let inputs = latch_value::Map::from_iter([("connectionId".to_owned(), id)]);
        let controls = latch_value::Map::new();
        let (mut edges, mut random, mut clock) = (crate::EdgeState::default(), crate::Rng::new(0), At(10_000.0));
        let errors = crate::errors::ErrorEvents::new();
        let env = crate::Env {
            delta_time: 0.0,
            total_time: 0.0,
            frame_count: 0.0,
            random: &mut random,
            clock: &mut clock,
            errors: &errors,
            shared,
            net: host,
        };
        let mut ctx = crate::Ctx::running("n", &inputs, &controls, None, &mut edges, env);
        ctx.connection(protocol).map(|c| c.status())
    }

    #[test]
    fn ctx_connection_finds_the_named_connection_of_the_protocol_and_dials_it() {
        let mut host = Host(Fake { status: Status::Disconnected, can: true, dials: 0 });
        let mut shared = crate::shared::SharedState::new();
        let broker = || Value::Str("broker".into());
        assert_eq!(lookup(&mut host, &mut shared, broker(), Some("mqtt")), Some(Status::Disconnected));
        assert_eq!(lookup(&mut host, &mut shared, broker(), None), Some(Status::Disconnected));
        assert_eq!(host.0.dials, 1, "the second lookup in the same two seconds doesn't dial");
        assert_eq!(lookup(&mut host, &mut shared, broker(), Some("websocket")), None);
        for id in [Value::Str("other".into()), Value::Str(String::new()), Value::Num(1.0), Value::Null] {
            assert_eq!(lookup(&mut host, &mut shared, id, None), None);
        }
        assert_eq!(host.0.dials, 1);
    }

    #[test]
    fn a_connection_dialling_on_its_own_is_left_alone() {
        let mut t = DialThrottle::default();
        let mut c = Fake { status: Status::Reconnecting, can: false, dials: 0 };
        t.visit("b", &mut c, || panic!("no clock read"));
        assert_eq!(c.dials, 0);
    }
}
