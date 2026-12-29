//! A recorded network for the replay: tests/helpers/fakeNet.ts, played back. Before each frame it
//! applies what the recording says happened (a connection's state, messages arriving, publishes
//! settling); during the frame it logs what the node did, as the fake logged it, for the replay
//! to compare with the recorded calls.

use super::agents::ReplayAgents;
use super::decks::ReplayDecks;
use super::files::ReplayFiles;
use super::mediapipe::ReplayMp;
use latch_core::canvas::{CanvasId, ImageData, Op, Prop};
use latch_core::gfx::{
    Effects, EnvFrom, Gfx, Reader, Shader, Targets, ThreeDraw, ThreeEnv, Uniform, UniformDef, UniformValue,
    render_size, texture_name,
};
use latch_core::input::{KeyEvent, PointerFrame, PointerState, shadertoy_mouse};
use latch_core::model_file::{ModelFile, ModelFormat, ModelReader};
use latch_core::net::{
    AiEndpoint, AudioCategory, BleDevice, BleEvent, BleValue, BleWrite, ChatStep, Cloning, Connection, DomError,
    FaceResult, Fetched, Gamepad, GeoEvent, GeoFix, GestureResult, HandResult, Http, Listener, Message, MidiEvent,
    MidiPort, MotionEvent, MpDetection, Mqtt, Net, PoseResult, Reply, Request, SerialEvent, SerialIo, SerialList,
    SerialOpen, SerialPortInfo, Settled, Socket, SocketEvent, Status, StoreRead, Ticket, VoiceAsk, VoiceNow,
};
use latch_core::net::{
    Camera, CameraAsk, CodecState, Coded, CvAnswer, CvStatus, DeckEvent, DeckInfo, DecodedAudio, Live2DDrive,
    Live2DInfo, ModelFiles, PickedFile, Picture, PictureLoad,
};
use latch_core::registry::Parity;
use latch_core::three::describe::Ids;
use latch_value::number::{number_to_string, to_number};
use latch_value::object::get as prop;
use latch_value::tagged::decode;
use latch_value::{Map, Value};
use serde_json::Value as J;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

struct Conn {
    id: String,
    protocol: String,
    status: Status,
    can_connect: bool,
    /// What the store lists besides id and protocol (`config` in the recording).
    config: Value,
}

struct Listening {
    /// Its connection's index in `conns`: the adapter its handle closed over.
    conn: usize,
    live: bool,
    kept: Vec<Message>,
}

/// An HDRI load's landing: its size, or why it failed; none while pending.
type HdrLanding = Option<Result<[f64; 2], String>>;

/// The OpenCV service as tests/helpers/fakeCv.ts is: latch-cv doing each op on noise made as the
/// fake makes it, each request logged with its answer, the answers landing when the recording
/// says (`cvLanded`), or as each frame starts in a flow.
#[derive(Default)]
struct ReplayCv {
    status: Option<CvStatus>,
    /// A story's: the next load fails with this.
    load_fail: Option<String>,
    worker: latch_cv::worker::Worker,
    requests: Ticket,
    /// Waiting to land, in order: a load (`None`) or a request's answer.
    queued: Vec<Option<(Ticket, Result<CvAnswer, String>)>>,
    landed: HashMap<Ticket, Result<CvAnswer, String>>,
    /// The load's failure, once it lands.
    loading_fail: Option<Option<String>>,
}

impl ReplayCv {
    /// Everything waiting lands: how many.
    fn land(&mut self) -> usize {
        let n = self.queued.len();
        for q in std::mem::take(&mut self.queued) {
            match q {
                None => {
                    self.status = Some(match self.loading_fail.take().flatten() {
                        Some(e) => CvStatus::Failed(e),
                        None => CvStatus::Ready,
                    })
                }
                Some((t, answer)) => {
                    self.landed.insert(t, answer);
                }
            }
        }
        n
    }
}

/// One case's network. As in the fake, a connection dropped and declared again is a new one, and
/// listeners and publishes are numbered from 0 across all connections.
///
/// A lookup selects a connection and hands out the network itself, which answers for the
/// selected one: the borrow means a node holds one connection at a time.
/// One of a story's codecs (tests/helpers/fakeCodecs.ts): an encoder or a decoder, its state,
/// what landed for it, and the size of each frame it was given to encode and hasn't made yet.
struct FakeCodec {
    #[allow(dead_code)]
    encoder: bool,
    state: CodecState,
    landed: Vec<Coded>,
    encoding: VecDeque<(u32, u32)>,
}

/// Chrome's refusal of a call the codec's state doesn't allow.
fn codec_invalid(what: &str, state: CodecState) -> String {
    let state = match state {
        CodecState::Unconfigured => "unconfigured",
        CodecState::Configured => "configured",
        CodecState::Closed => "closed",
    };
    format!("InvalidStateError: Cannot call '{what}' on a {state} codec.")
}

/// A codec's config as fakeCodecs logs it: a description's bytes as numbers.
fn codec_logged(config: &Value) -> Value {
    let Value::Object(m) = config else { return config.clone() };
    let mut out = Map::new();
    for (k, v) in m.iter() {
        let v = match v {
            Value::Bytes(b) => Value::array(b.iter().map(|&x| Value::Num(x.into())).collect()),
            v => v.clone(),
        };
        latch_value::object::set(&mut out, k.clone(), v);
    }
    Value::Object(std::sync::Arc::new(out))
}

#[derive(Default)]
pub struct RecordedNet {
    cv: ReplayCv,
    /// The MediaPipe service (common/mediapipe.rs).
    mp: ReplayMp,
    /// AudioBufferService's captures by number (from 1), how the next is made (the story's
    /// `captureRefuse`), and the nodes holding a stream of their own (a microphone opened).
    captures: Vec<Capture>,
    capture_refusal: Option<String>,
    streams: HashSet<String>,
    /// The MediaPipe loads that landed as this frame began, for the recording's `mpLanded` to
    /// confirm.
    mp_landed: usize,
    /// fakeCamera.ts `cameraClock`: the frame's time in seconds (a story's `t`, a flow's `now`), and
    /// the frames a camera delivers a second (`camFps`, a story's).
    camera_clock: f64,
    camera_fps: Option<f64>,
    /// A flow's run: the site's files (public/), which three's loaders get at once.
    pub site: Option<std::path::PathBuf>,
    /// 3D draws in the case (`three_render`).
    three_draws: u32,
    /// PMREMs made in the case (`three_environment`), numbered from 1 as fakeThree.ts does.
    three_envs: u64,
    /// HDR loads asked for in the case, from 0: how each ended (the story's `hdrLoaded`,
    /// `hdrFailed`), and whether its node let go of it first (disposed as it lands).
    hdr_loads: Vec<(HdrLanding, bool)>,
    /// Audio graph nodes made in the case (named `a1`, `a2`… as tests/helpers/fakeAudio.ts names
    /// them), and the frame's audio clock (its time, as the fake's is).
    audio_made: u32,
    audio_time: f64,
    /// What feeds each audio node, and how many times each has been read (tests/helpers/fakeAudio.ts
    /// `feeds`, `reads`).
    audio_feeds: HashMap<String, std::collections::BTreeSet<String>>,
    audio_reads: HashMap<String, u32>,
    /// What each audio node reads as, from what it was made as (`audioNew`): a waveform
    /// amplitude, a meter with `normalRange` gain, an envelope its level, the rest dB.
    audio_reading: HashMap<String, Reading>,
    /// The audio taps (`worklet` nodes): what each has been posted and not yet taken.
    taps: HashMap<String, Tap>,
    /// The frame being applied stopped first (its Stop read what came before it: `stop_dates`).
    frame_stopped: bool,
    /// What each worklet posted back (the recording's `workletPost` events), not yet taken.
    worklet_posts: HashMap<String, Vec<Value>>,
    /// The microphones open, by device (fakeAudio.ts), and how the next open goes (the story's
    /// `micRefuse`: an error's name, or granted).
    mics: HashMap<String, String>,
    mic_refusal: Option<String>,
    mic_answer: Option<Result<String, String>>,
    /// Every connection the case declared, dropped ones too (their handles still reach them).
    conns: Vec<Conn>,
    /// Each id's connection now.
    current: HashMap<String, usize>,
    listeners: Vec<Listening>,
    publishes: Vec<Option<Settled>>,
    settled: u64,
    /// Each fetch's end, once recorded.
    fetches: Vec<Option<Fetched>>,
    /// Each handle request's end, once recorded.
    answers: Vec<Option<Result<Value, String>>>,
    /// Asset library lookups (`getAssetUrl`), in the order asked: the id, and whether it's still
    /// waiting (`None`), answered (`assetUrl`, before the next frame) or taken by the node.
    /// How the camera just asked for opened: the node takes it at once.
    camera_answer: Option<Result<Camera, (String, String)>>,
    asset_asks: Vec<(String, Option<Option<Option<String>>>)>,
    /// `decodeAudioData` calls' answers (decoded as the fake decodes: tests/helpers/fakeDecode.ts),
    /// until taken. Answered when asked: a node looks only after the frame, as the fake answers.
    decodes: Vec<Option<Result<DecodedAudio, String>>>,
    /// Why the library refuses new files (`assetRefuse`), if it does.
    asset_refusal: Option<String>,
    /// How each file added went, until it's asked for.
    assets_added: Vec<Option<Result<String, String>>>,
    /// Model files read by three.js's own loaders, until taken.
    models: Vec<Option<Result<ModelFile, String>>>,
    /// Picture loads by ticket (from 1): waiting, ended as the recording says (`imageLoad`,
    /// `imageFail`, before a frame), or told to the node (or dropped by it), after which what the
    /// recording says of it is dropped, as an `<img>`'s late event reaches nothing. An empty URL
    /// isn't logged or numbered, and fails when the recording says those did
    /// (`emptyImagesFailed`, before the next frame).
    images: Vec<ImageSlot>,
    /// The ticket of each numbered load (`imgSrc`'s n, from 1).
    image_numbers: Vec<Ticket>,
    /// `createImageBitmap` decodes by ticket (from 1): waiting, ended, or told.
    bitmaps: Vec<BitmapSlot>,
    /// The decodes asked for since the last frame began: ticket, blob type, bytes. The recording
    /// ends them before the next frame (`bitmapLoad`, `bitmapFail`), in the order of their bytes.
    bitmap_asks: Vec<(Ticket, String, Vec<u8>)>,
    /// Reads of Store's table, in the order asked: the id, and how it went once the recording
    /// says (`storeGot`, before the next frame); taken by the node at most once.
    store_reads: Vec<(String, Option<Option<StoreRead>>)>,
    /// The flow holding the node (`{ flow }`, the story's first event): what `flowOfNode` gives.
    pub flow: Option<String>,
    /// WebHID (`hidOn`) and the Stream Decks on it.
    hid: bool,
    pub(super) agents: ReplayAgents,
    decks: ReplayDecks,
    /// Picked files and the disk: common/files.rs.
    files: ReplayFiles,
    /// The page's localStorage (`{ local }`: as an earlier visit left it).
    locals: HashMap<String, String>,
    /// Each AI Endpoint reply: the steps recorded that the node hasn't taken, and whether the node
    /// aborted it (then what comes later goes nowhere, as the fake's reply ends quietly).
    chats: Vec<(Vec<ChatStep>, bool)>,
    /// The fetches a node cancelled (dispose), which no recording shows.
    pub cancelled: Vec<Ticket>,
    /// Nodes' own sockets: what happened on each since the node asked, and whether it closed it.
    sockets: Vec<(Vec<SocketEvent>, bool)>,
    /// Events for sockets the node hasn't made yet: a `when` plan, or what happened to a socket
    /// the browser made before the frame (a reconnect's timer) and the node makes at its start.
    held: HashMap<usize, Vec<J>>,
    /// `Date.now()` readings the browser took between frames (`{ dateNow }`), in order.
    clock: std::collections::VecDeque<f64>,
    selected: usize,
    pub(super) calls: Vec<Value>,
    /// Web MIDI (`midiOn`): the page's ports (inputs, then outputs, each in first-plugged order),
    /// and each subscriber's events, `None` once it unsubscribed.
    midi_on: bool,
    midi_ports: Vec<MidiPort>,
    midi_serial: u64,
    midi_subs: Vec<Option<Vec<MidiEvent>>>,
    /// `performance.now()` readings the browser took between frames (`{ perfNow }`).
    perf: std::collections::VecDeque<f64>,
    /// Web Serial (`serialOn`): the story's settings, and each port's read-loop events.
    serial_on: bool,
    serial_pick: SerialPick,
    serial_open_fail: Option<String>,
    serial_write_fail: Option<String>,
    /// What arrived on the port chosen last, for whichever open of it is the latest (the fake has
    /// one port object: a CONDUYT board's reopen, between frames here, reads what the fake sent
    /// after it), and how many opens there have been.
    serial_heard: Vec<SerialEvent>,
    serial_opens: u64,
    /// The ports the story lists (`serialPorts`), numbered from 1 as made: each as the fake's
    /// `FakeSerialPort` keeps it. The ones listed now; opens failing per port; writes hanging; the
    /// pending writes' and flushes' ends, by ticket; kiosk mode.
    serial_made: Vec<ListedPort>,
    serial_listed: Vec<u64>,
    serial_open_fails: HashMap<u64, String>,
    serial_hang: bool,
    serial_io: Vec<Option<Result<(), String>>>,
    kiosk: bool,
    /// Web Bluetooth (`bleOn`). The frame's recorded calls, each with how its promise settled:
    /// the native call made in its place gets that answer.
    ble_on: bool,
    ble_expected: VecDeque<J>,
    /// Devices whose link is up, and characteristics notifying (device, UUID), as in the fake:
    /// a notification or a drop reaches listeners only then.
    ble_connected: HashSet<String>,
    /// Each device's `name`, as the recorded answers and wired devices (`bleKnown`) gave it.
    ble_names: HashMap<String, Option<String>>,
    ble_notifying: HashSet<(String, String)>,
    ble_listeners: Vec<Option<(String, Vec<BleEvent>)>>,
    /// GATT operations answered later (`{ later: n }`), by `n`: what each was, until it lands.
    ble_late: HashMap<Ticket, GattOp>,
    /// Late answers landed and not yet taken.
    ble_landed: HashMap<Ticket, Result<BleValue, DomError>>,
    /// The frame's recorded `getGamepads()` calls, each with what it listed.
    gamepads_expected: VecDeque<J>,
    /// The frame's recorded `isOutputWindowOpen(id)` calls, each with its answer.
    windows_expected: VecDeque<J>,
    /// The frame's recorded `sharePicture` and `sharedPicture` asks, each with its answer (letting go has none).
    shares_expected: VecDeque<J>,
    /// A story's: how every voice made as samples is going (`voiceNow`: speaking, level, status, spoken,
    /// error), and whether Kokoro was agreed to.
    voice_now: J,
    kokoro_agreed: bool,
    /// The frame's recorded camera asks (`camOpen`), each with how it went.
    cams_expected: VecDeque<J>,
    /// The frame's recorded asks to share the screen (`displayOpen`), each with how it went.
    displays_expected: VecDeque<J>,
    /// The shares live (made and not closed) and those that ended by themselves (`displayEnd`)
    /// that the node hasn't heard of yet.
    displays_live: std::collections::BTreeSet<u32>,
    displays_ended: std::collections::BTreeSet<u32>,
    /// The `videoOpen`s the frame recorded, answered in order; the video files open, as the fake
    /// plays them; and a flow's own numbering of them (nothing recorded).
    videos_expected: VecDeque<J>,
    /// The story's emulator (tests/helpers/fakeEmulator.ts): its system, a game running, its
    /// canvas's size and whether it has sound.
    emulator: Option<String>,
    emulator_ready: bool,
    emulator_canvas: Option<(f64, f64)>,
    emulator_audio: bool,
    videos: HashMap<u32, latch_core::net::VideoFile>,
    videos_made: u32,
    /// The story's codecs (tests/helpers/fakeCodecs.ts), numbered from 1; the frames made and
    /// decoded, counted together as the fake counts them; and the story's say on encoding.
    codecs: Vec<FakeCodec>,
    codec_frames: u32,
    codec_unsupported: bool,
    encode_queue: f64,
    /// The frames made (`frameNew`): their size, for what an encoder makes of them.
    frame_sizes: HashMap<u32, (u32, u32)>,
    /// The frame's recorded `canvasCapture`s, answered in order.
    captures_expected: VecDeque<J>,
    /// Whether anything is recorded at all. A flow has nothing: its camera is 640 × 480, and its
    /// Store has no database (each read fails), as the recorder's.
    scripted: bool,
    /// How many streams a flow's camera has given.
    cams_made: u32,
    /// How many of a flow's Store reads have failed by now, oldest first: set before each frame
    /// from the recording (`storeSettled`).
    pub flow_store_settled: std::sync::Arc<std::sync::atomic::AtomicUsize>,
    /// A flow's `Date.now()` as its frame begins (the recorder's clock), as the bits of an f64:
    /// what answers landing then read.
    pub flow_date_bits: std::sync::Arc<std::sync::atomic::AtomicU64>,
    /// The frame's recorded renderer calls (tests/helpers/fakeGfx.ts), each with what it answered,
    /// and the renderer's bookkeeping, which the replay keeps as the fake did.
    gfx_expected: VecDeque<J>,
    gfx: Targets,
    shaders: u64,
    effects: Effects,
    /// Pixel readers, numbered from 1 (`createAsyncReader`).
    readers: Vec<ReplayReader>,
    /// Drawn canvases read back (`getImageData`), refused reads too: the fake numbers them so.
    canvas_reads: u64,
    /// The pointers as the story has them, and the key events not yet handed over.
    pointer: PointerState,
    page_pointer: PointerState,
    keys: Vec<KeyEvent>,
    /// The page's geolocation, once a story turns it on (`geoOn`), and what each watch heard
    /// that it hasn't been handed, by id (the order they started).
    geo_on: bool,
    geo_next: u32,
    geo_watches: BTreeMap<u32, Vec<GeoEvent>>,
    /// The window's motion events not yet handed over.
    motion: Vec<MotionEvent>,
    /// `beginPointerFrame` as the fake renderer's `setTime` calls it, and what it said.
    pointer_frame: PointerFrame,
    clicked: bool,
    /// The overlays' canvases, by the handles given out (`canvas_new`), as fakeCanvas keeps them.
    canvases: HashMap<CanvasId, FakeCanvas>,
    canvases_made: u64,
    /// The modules' canvases this case (`canvas_module`), by key.
    module_canvases: HashMap<String, CanvasId>,
    /// The modules' canvases made earlier in the recording's file: a module's canvas outlives a
    /// case there (it's made once a test file), so only its first case logs its sizing. The replay
    /// carries it from case to case.
    pub modules_made: std::collections::HashSet<String>,
    /// Each `<video>`'s size by its stream's number: a story's (`videoMade`) or a camera opened.
    video_sizes: HashMap<u32, (u32, u32)>,
    /// The AI service (tests/helpers/fakeAi.ts).
    ai: super::ai::ReplayAi,
    /// The Live2D node's renderer (tests/helpers/fakeLive2D.ts).
    live2d: super::live2d::ReplayLive2D,
    /// ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts).
    ffmpeg: super::ffmpeg::ReplayFfmpeg,
    /// MediaRecorder, canvas capture and `toBlob` (tests/helpers/fakeRecorder.ts).
    recorder: super::recorder::ReplayRecorder,
}

/// A canvas as tests/helpers/fakeCanvas.ts keeps one: what was done to it since its last upload, as
/// logged, the font measuring uses and those `save` kept, and its texture once uploaded.
struct FakeCanvas {
    owner: String,
    texture: Option<Value>,
    log: Vec<Value>,
    font: String,
    saved: Vec<String>,
}

/// The canvas's default font (the context's `font` until set).
const DEFAULT_FONT: &str = "10px sans-serif";

/// fakeCanvas's `fontPx`: the first word ending in `px` decides; it counts if what's before `px`
/// is a number (JavaScript's `Number`), finite and not negative.
fn font_px(font: &str) -> Option<f64> {
    let word = font.split(' ').find(|w| w.ends_with("px"))?;
    let n = latch_value::number::string_to_number(&word[..word.len() - 2]);
    (word.len() > 2 && n.is_finite() && n >= 0.0).then_some(n)
}

impl FakeCanvas {
    /// What an op does to the fake: logged, and the font kept as measuring sees it.
    fn apply(&mut self, op: &Op) {
        self.log.push(op.to_value());
        match op {
            Op::Width(_) | Op::Height(_) => {
                self.font = DEFAULT_FONT.to_owned();
                self.saved.clear();
            }
            Op::Save => self.saved.push(self.font.clone()),
            Op::Restore => {
                if let Some(f) = self.saved.pop() {
                    self.font = f;
                }
            }
            Op::Set(Prop::Font, v) => {
                let f = latch_value::number::to_js_string(v);
                if font_px(&f).is_some() {
                    self.font = f;
                }
            }
            _ => {}
        }
    }

    /// fakeCanvas's `measureText` answer: UTF-16 length × px × 0.6.
    fn measure(&self, text: &str) -> f64 {
        text.encode_utf16().count() as f64 * font_px(&self.font).unwrap_or(10.0) * 0.6
    }
}

/// A story's `pointer` event on `p`: the fields it names, as `{ ...state, ...e.pointer }`.
fn merge_pointer(p: &mut PointerState, e: &J) {
    let obj = e.as_object().unwrap_or_else(|| panic!("a pointer's fields, got {e}"));
    for (k, v) in obj {
        let num = || v.as_f64().unwrap_or_else(|| panic!("pointer {k}: a number, got {v}"));
        let flag = || v.as_bool().unwrap_or_else(|| panic!("pointer {k}: a boolean, got {v}"));
        match k.as_str() {
            "x" => p.x = num(),
            "y" => p.y = num(),
            "dragX" => p.drag_x = num(),
            "dragY" => p.drag_y = num(),
            "clickX" => p.click_x = num(),
            "clickY" => p.click_y = num(),
            "down" => p.down = flag(),
            "buttons" => p.buttons = num(),
            "pressure" => p.pressure = num(),
            "tiltX" => p.tilt_x = num(),
            "tiltY" => p.tilt_y = num(),
            "pointerType" => p.pointer_type = text(v),
            "inside" => p.inside = flag(),
            "area" => p.area = text(v),
            "wheel" => p.wheel = num(),
            "presses" => p.presses = num(),
            "touches" => {
                let list = v.as_array().unwrap_or_else(|| panic!("touches: a list, got {v}"));
                p.touches = list.iter().map(|t| [t[0].as_f64().unwrap(), t[1].as_f64().unwrap()]).collect();
            }
            other => panic!("unknown pointer field {other}"),
        }
    }
}

/// A pixel reader as the fake keeps one: its size, how many reads it has started, and the one in
/// flight.
struct ReplayReader {
    w: u32,
    h: u32,
    started: u64,
    flight: Option<Vec<u8>>,
}

/// How an audio node's reading reads (fakeAudio.ts `read`'s mode).
/// An audio tap (fakeAudio.ts `TapNode`): the next block it posts, whether its port was told to
/// stop, and the blocks posted that its node hasn't taken.
struct Tap {
    next_block: f64,
    stopped: bool,
    posted: Vec<(Vec<f32>, Vec<f32>)>,
}

/// The context's sample rate, and a tap's block.
const SAMPLE_RATE: f64 = 48000.0;
const TAP_BLOCK: usize = 1024;
/// AudioBufferService's script processor's buffer (fakeAudio.ts `CAPTURE_CHUNK`).
const CAPTURE_CHUNK: usize = 2048;

/// A capture context (fakeAudio.ts `captureContext`): the stream joined to its processor and the
/// next chunk it's handed, the chunks handed and not taken, and whether it closed.
#[derive(Default)]
struct Capture {
    stream: Option<String>,
    next_chunk: f64,
    chunks: Vec<Vec<f32>>,
    closed: bool,
}

/// fakeAudio.ts `saw`: sample `i` (from the context's start) of a `saw:<f>[+<f>…]` source,
/// sawtooths 0.5 high in all.
fn saw(source: &str, i: f64) -> f64 {
    let freqs: Vec<f64> = source[4..].split('+').map(|f| to_number(&Value::Str(f.into()))).collect();
    let mut v = 0.0;
    for f in &freqs {
        v += (((i * f) % SAMPLE_RATE) / SAMPLE_RATE * 2.0 - 1.0) * (0.5 / freqs.len() as f64);
    }
    v
}

#[derive(Clone, Copy, PartialEq)]
enum Reading {
    Db,
    Wave,
    Gain,
    /// An envelope's: a gain's, fed or not.
    Level,
    /// A byte spectrum (`getByteFrequencyData`): 0–255, 0 in silence.
    Byte,
}

/// A read's bytes when no story scripted them (tests/helpers/fakeGfx.ts `readNoise`): xorshift32,
/// seeded with `sourceHash(seed)`.
pub fn read_noise(seed: &str, length: usize) -> Vec<u8> {
    let mut x = u32::from_str_radix(&latch_gfx::presets::source_hash(seed), 16).unwrap();
    if x == 0 {
        x = 1;
    }
    (0..length)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            (x & 0xff) as u8
        })
        .collect()
}

/// A GATT operation, for reading its answer and doing what it does to the fake's state (a link
/// up, a characteristic notifying), now or when it lands.
#[derive(Clone)]
enum GattOp {
    Connect(String),
    Service,
    Services,
    Characteristic,
    Characteristics,
    Notify { device: String, characteristic: String, on: bool },
    Write,
    Read,
}

/// A recorded `ConnectionStatus`.
fn status(s: &str) -> Status {
    match s {
        "disconnected" => Status::Disconnected,
        "connecting" => Status::Connecting,
        "connected" => Status::Connected,
        "reconnecting" => Status::Reconnecting,
        "error" => Status::Error,
        _ => panic!("status {s}"),
    }
}

impl RecordedNet {
    /// Where the recorded end of fetch `n` goes: the node must have made it.
    fn fetch_slot(&mut self, n: &J) -> &mut Option<Fetched> {
        let (n, made) = (index(n), self.fetches.len());
        self.fetches.get_mut(n).unwrap_or_else(|| panic!("the recording ends fetch {n}, but the node made {made}"))
    }

    /// An event on socket `n`; its node hears nothing once it closed the socket.
    fn socket_event(&mut self, n: usize, e: SocketEvent) {
        let (events, closed) = &mut self.sockets[n];
        if !*closed {
            events.push(e);
        }
    }
}

#[derive(Clone, Copy, Default)]
enum BitmapSlot {
    #[default]
    Waiting,
    Ended(Option<Picture>),
    Done,
}

enum ImageSlot {
    Waiting,
    /// An empty URL's, whose `error` was queued as it was set.
    Empty,
    Ended(PictureLoad),
    Done,
}

/// A recorded outcome: `{ ok: value }` or `{ error: [name, message] }`.
fn settled(outcome: &Value) -> Result<Value, DomError> {
    match latch_value::object::get(outcome, "error").into_owned() {
        Value::Array(e) => Err(DomError {
            name: latch_value::number::to_js_string(&e[0]),
            message: latch_value::number::to_js_string(&e[1]),
        }),
        _ => Ok(latch_value::object::get(outcome, "ok").into_owned()),
    }
}

fn index(j: &J) -> usize {
    j.as_u64().unwrap_or_else(|| panic!("expected an index, got {j}")) as usize
}

fn text(j: &J) -> String {
    j.as_str().unwrap_or_else(|| panic!("expected a string, got {j}")).to_owned()
}

impl RecordedNet {
    /// Apply a frame's `net.before` (none when it has no `net`).
    /// fakeCamera.ts `cameraTime()`: when the cameras' newest frame was taken.
    fn camera_time(&self) -> f64 {
        super::mediapipe::camera_time(self.camera_clock, self.camera_fps.unwrap_or(super::mediapipe::CAMERA_FPS))
    }

    /// flows.test.ts's scene: three people in view of every camera, as the flows recorder puts them.
    pub fn flow_scene(&mut self) {
        self.mp.bodies = vec![[0.34, 0.56, 0.26], [0.66, 0.52, 0.22], [0.5, 0.47, 0.16]];
    }

    /// The audio context's clock (`currentTime`): the frame's time, as the fake's is.
    pub fn set_audio_time(&mut self, t: f64) {
        self.audio_time = t;
        // net.test.ts sets the camera's clock with the audio's.
        self.camera_clock = t;
        // fakeAudio.ts `TapNode.advance`: each block finished since, posted when something fed it.
        let due = (t * SAMPLE_RATE / TAP_BLOCK as f64).floor();
        let names: Vec<String> = self.taps.keys().cloned().collect();
        for name in names {
            while self.taps[&name].next_block < due {
                let b = self.taps[&name].next_block;
                let block = if self.taps[&name].stopped { None } else { self.block(&name, b) };
                let tap = self.taps.get_mut(&name).expect("listed");
                if let Some(l) = block {
                    tap.posted.push((l.clone(), l));
                }
                tap.next_block += 1.0;
            }
        }
        // fakeAudio.ts `CapturePump.advance`: each chunk finished since.
        let due = (t * SAMPLE_RATE / CAPTURE_CHUNK as f64).floor();
        for i in 0..self.captures.len() {
            let Some(stream) = self.captures[i].stream.clone().filter(|_| !self.captures[i].closed) else {
                continue;
            };
            while self.captures[i].next_chunk < due {
                let c = self.captures[i].next_chunk;
                let chunk = self.capture_chunk(&stream, c);
                let cap = &mut self.captures[i];
                cap.chunks.push(chunk);
                cap.next_chunk += 1.0;
            }
        }
    }

    /// fakeAudio.ts `captureChunk`: blocks 2c and 2c + 1 of what feeds stream `node` (the
    /// microphone itself), silence where nothing does.
    fn capture_chunk(&self, node: &str, c: f64) -> Vec<f32> {
        let feeds: Vec<String> = if self.mics.values().any(|m| m == node) {
            vec![node.to_owned()]
        } else {
            self.audio_feeds.get(node).map(|f| f.iter().cloned().collect()).unwrap_or_default()
        };
        let mut chunk = vec![0.0f32; CAPTURE_CHUNK];
        for k in 0..2 {
            if let Some(block) = self.block_from(&feeds, 2.0 * c + k as f64) {
                chunk[k * TAP_BLOCK..(k + 1) * TAP_BLOCK].copy_from_slice(&block);
            }
        }
        chunk
    }

    /// fakeAudio.ts `block`: block `b` of what feeds tap `name`, none when nothing does.
    fn block(&self, name: &str, b: f64) -> Option<Vec<f32>> {
        let feeds: Vec<String> = self.audio_feeds.get(name).map(|f| f.iter().cloned().collect()).unwrap_or_default();
        self.block_from(&feeds, b)
    }

    /// Block `b` of what `feeds` play (sorted, as the fake sorts them), none when nothing does.
    fn block_from(&self, feeds: &[String], b: f64) -> Option<Vec<f32>> {
        if feeds.is_empty() {
            return None;
        }
        let mut feeds = feeds.to_vec();
        feeds.sort();
        let mut sum = vec![0.0f64; TAP_BLOCK];
        for f in &feeds {
            if f.starts_with("silence") {
                continue;
            }
            // fakeAudio.ts's `talk:<hz>@<from>-<to>,…`: a sawtooth while the clock (at the block's
            // first sample) is in a span, else quiet.
            if let Some(talk) = f.strip_prefix("talk:") {
                let (hz, spans) = talk.split_once('@').expect("a talk: source's spans");
                let at = b * TAP_BLOCK as f64 / SAMPLE_RATE;
                let speaking = spans.split(',').any(|span| {
                    let (from, to) = span.split_once('-').expect("a span's from-to");
                    let (from, to): (f64, f64) = (from.parse().expect("a number"), to.parse().expect("a number"));
                    at >= from && at < to
                });
                if speaking {
                    let wave = format!("saw:{hz}");
                    for (j, v) in sum.iter_mut().enumerate() {
                        *v += saw(&wave, b * TAP_BLOCK as f64 + j as f64);
                    }
                }
                continue;
            }
            if f.starts_with("saw:") {
                for (j, v) in sum.iter_mut().enumerate() {
                    *v += saw(f, b * TAP_BLOCK as f64 + j as f64);
                }
            } else {
                let noise = read_noise(&format!("{f}@{}", number_to_string(b)), TAP_BLOCK);
                for (v, n) in sum.iter_mut().zip(noise) {
                    *v += f64::from(n) / 128.0 - 1.0;
                }
            }
        }
        Some(sum.into_iter().map(|v| v as f32).collect())
    }

    pub fn apply(&mut self, frame: &J) {
        self.audio_time = frame["t"].as_f64().unwrap_or(0.0);
        self.frame_stopped = frame["stopped"].as_bool() == Some(true);
        let calls = frame["net"]["calls"].as_array().map(Vec::as_slice).unwrap_or_default();
        self.ble_expected =
            calls.iter().filter(|c| c[0].as_str().is_some_and(|n| n.starts_with("ble"))).cloned().collect();
        self.gamepads_expected = calls.iter().filter(|c| c[0] == "getGamepads").cloned().collect();
        self.shares_expected = calls
            .iter()
            .filter(|c| (c[0] == "sharePicture" || c[0] == "sharedPicture") && !c[2].is_null())
            .cloned()
            .collect();
        self.windows_expected = calls.iter().filter(|c| c[0] == "outputWindowOpen").cloned().collect();
        self.cams_expected = calls.iter().filter(|c| c[0] == "camOpen").cloned().collect();
        self.displays_expected = calls.iter().filter(|c| c[0] == "displayOpen").cloned().collect();
        self.videos_expected = calls.iter().filter(|c| c[0] == "videoOpen").cloned().collect();
        self.captures_expected = calls.iter().filter(|c| c[0] == "canvasCapture").cloned().collect();
        self.scripted = true;
        self.gfx_expected =
            calls.iter().filter(|c| c[0].as_str().is_some_and(|n| n.starts_with("gfx"))).cloned().collect();
        // Late answers land first: the fake's timers settle them before the frame's events.
        while let Some((n, landed)) = self.land() {
            self.ble_landed.insert(n, landed);
        }
        self.end_bitmaps(frame["net"]["before"].as_array().map(Vec::as_slice).unwrap_or_default());
        // The MediaPipe loads due (the fake lands them as each frame begins, before its events).
        let mut calls = std::mem::take(&mut self.calls);
        self.mp_landed = self.mp.land(&mut calls);
        self.calls = calls;
        let landed = self.mp_landed;
        let Some(events) = frame["net"]["before"].as_array() else {
            self.mp_unconfirmed(landed);
            return;
        };
        self.apply_events(events);
        if !events.iter().any(|e| e.get("mpLanded").is_some()) {
            self.mp_unconfirmed(landed);
        }
    }

    /// Loads landed that the recording doesn't say landed.
    fn mp_unconfirmed(&mut self, landed: usize) {
        if landed > 0 {
            self.calls.push(Value::array(vec!["mpLanded".into(), Value::Num(landed as f64), "(not recorded)".into()]));
        }
        self.mp_landed = 0;
    }

    /// The next recorded call, if it's a late answer landing: which, and how it settled.
    fn land(&mut self) -> Option<(Ticket, Result<BleValue, DomError>)> {
        if !self.ble_expected.front().is_some_and(|c| c[0] == "bleAnswer") {
            return None;
        }
        let c = self.ble_expected.pop_front().unwrap();
        let n = c[1].as_u64().expect("an answer's number");
        let outcome = decode(&c[2]).expect("an answer");
        let Some(op) = self.ble_late.remove(&n) else {
            // The node never asked: the call comparison reports it.
            self.calls.push(Value::array(vec![Value::from("bleAnswer"), Value::Num(n as f64), "(never asked)".into()]));
            return Some((n, Err(DomError::new("ReplayError", "an answer to nothing asked"))));
        };
        self.calls.push(Value::array(vec![Value::from("bleAnswer"), Value::Num(n as f64), outcome.clone()]));
        Some((n, self.gatt_outcome(&op, &outcome)))
    }

    /// A GATT operation's recorded answer, now or later.
    fn gatt(&mut self, op: GattOp, call: Vec<Value>) -> Reply<BleValue> {
        let answer = match self.recorded(call) {
            Ok(a) => a,
            Err(e) => return Reply::err(e),
        };
        match latch_value::object::get(&answer, "later").into_owned() {
            Value::Num(n) => {
                self.ble_late.insert(n as Ticket, op);
                Reply::Later(n as Ticket)
            }
            _ => Reply::Now(self.gatt_outcome(&op, &answer)),
        }
    }

    /// How a GATT operation settled (`{ ok }` or `{ error }`), and what it did to the fake.
    fn gatt_outcome(&mut self, op: &GattOp, outcome: &Value) -> Result<BleValue, DomError> {
        let v = settled(outcome)?;
        Ok(match op {
            GattOp::Connect(device) => {
                self.ble_connected.insert(device.clone());
                BleValue::Done
            }
            GattOp::Service => BleValue::Service(latch_value::number::to_js_string(&v)),
            GattOp::Services => BleValue::Services(match v {
                Value::Array(items) => items.iter().map(latch_value::number::to_js_string).collect(),
                _ => Vec::new(),
            }),
            GattOp::Characteristic => {
                let (uuid, props) = uuid_and_properties(&v);
                BleValue::Characteristic(uuid, props)
            }
            GattOp::Characteristics => BleValue::Characteristics(match v {
                Value::Array(items) => items.iter().map(uuid_and_properties).collect(),
                _ => Vec::new(),
            }),
            GattOp::Notify { device, characteristic, on } => {
                let key = (device.clone(), characteristic.clone());
                if *on {
                    self.ble_notifying.insert(key);
                } else {
                    self.ble_notifying.remove(&key);
                }
                BleValue::Done
            }
            GattOp::Write => BleValue::Done,
            GattOp::Read => BleValue::Bytes(match v {
                Value::Array(items) => items.iter().map(|b| latch_value::number::to_number(b) as u8).collect(),
                _ => Vec::new(),
            }),
        })
    }

    fn ble_requested(&mut self, options: &Value) -> Result<BleDevice, DomError> {
        let d = self.ble_now(vec![Value::from("bleRequest"), options.clone()])?;
        let get = |k: &str| latch_value::object::get(&d, k).into_owned();
        let d = BleDevice {
            id: latch_value::number::to_js_string(&get("id")),
            name: match get("name") {
                Value::Str(s) => Some(s),
                _ => None,
            },
        };
        self.ble_names.insert(d.id.clone(), d.name.clone());
        Ok(d)
    }

    fn ble_known(&mut self) -> Result<Vec<BleDevice>, DomError> {
        let list = self.ble_now(vec![Value::from("bleGetDevices")])?;
        let Value::Array(items) = list else { return Ok(Vec::new()) };
        let found: Vec<BleDevice> = items
            .iter()
            .map(|d| BleDevice {
                id: latch_value::number::to_js_string(&latch_value::object::get(d, "id")),
                name: match latch_value::object::get(d, "name").into_owned() {
                    Value::Str(s) => Some(s),
                    _ => None,
                },
            })
            .collect();
        for d in &found {
            self.ble_names.insert(d.id.clone(), d.name.clone());
        }
        Ok(found)
    }

    /// The recorded answer to this Web Bluetooth call, settled now.
    fn ble_now(&mut self, call: Vec<Value>) -> Result<Value, DomError> {
        let answer = self.recorded(call)?;
        settled(&answer)
    }

    /// The recorded answer to this Web Bluetooth call: the next one recorded, if it is the same
    /// call (then logged with its answer); otherwise an error the call comparison reports.
    fn recorded(&mut self, call: Vec<Value>) -> Result<Value, DomError> {
        let recorded = self.ble_expected.pop_front();
        let parts: Option<Vec<Value>> = recorded
            .as_ref()
            .and_then(J::as_array)
            .map(|a| a.iter().map(|j| decode(j).expect("a recorded call")).collect());
        let answer = match parts {
            Some(mut p) if p.len() == call.len() + 1 && p[..call.len()] == call[..] => p.pop(),
            _ => None,
        };
        let Some(answer) = answer else {
            let mut logged = call;
            logged.push(Value::Str("(not recorded)".into()));
            self.calls.push(Value::array(logged));
            return Err(DomError::new("ReplayError", "no such call recorded"));
        };
        let mut logged = call;
        logged.push(answer.clone());
        self.calls.push(Value::array(logged));
        Ok(answer)
    }

    /// Every listener on `device` hears `e`.
    fn ble_tell(&mut self, device: &str, e: &BleEvent) {
        for (d, heard) in self.ble_listeners.iter_mut().flatten() {
            if d == device {
                heard.push(e.clone());
            }
        }
    }

    /// The link to `device` goes (`gattserverdisconnected`), if it was up.
    fn ble_down(&mut self, device: &str) {
        if self.ble_connected.remove(device) {
            self.ble_notifying.retain(|(d, _)| d != device);
            self.ble_tell(device, &BleEvent::Drop);
        }
    }

    /// The last frame's `createImageBitmap` decodes, ended as the recording says: its events in
    /// the order of the blobs' bytes (as tests/helpers/fakeBitmaps.ts numbers them), so the node's
    /// asks, sorted so (the same bytes in the order asked), must be the same blobs.
    fn end_bitmaps(&mut self, events: &[J]) {
        let ended: Vec<&J> =
            events.iter().filter(|e| e.get("bitmapLoad").is_some() || e.get("bitmapFail").is_some()).collect();
        let mut asks = std::mem::take(&mut self.bitmap_asks);
        asks.sort_by(|a, b| a.2.cmp(&b.2).then_with(|| a.1.cmp(&b.1)));
        let asked: Vec<_> = asks.iter().map(|a| (a.1.clone(), a.2.len())).collect();
        let recorded: Vec<_> = ended.iter().map(|e| (text(&e["type"]), index(&e["bytes"]))).collect();
        assert_eq!(asked, recorded, "the bitmaps decoded (type, length), in the order of their bytes");
        for ((ticket, ..), e) in asks.into_iter().zip(ended) {
            let picture = e.get("bitmapLoad").map(|n| Picture {
                n: index(n) as u32,
                width: index(&e["size"][0]) as u32,
                height: index(&e["size"][1]) as u32,
            });
            self.bitmaps[ticket as usize - 1] = BitmapSlot::Ended(picture);
        }
    }

    fn apply_events(&mut self, events: &[J]) {
        for e in events {
            if let Some(id) = e.get("conn") {
                let id = text(id);
                let at = match self.current.get(&id) {
                    Some(&at) => at,
                    None => {
                        self.conns.push(Conn {
                            id: id.clone(),
                            protocol: "mqtt".into(),
                            status: Status::Disconnected,
                            can_connect: true,
                            config: Value::Undefined,
                        });
                        self.current.insert(id, self.conns.len() - 1);
                        self.conns.len() - 1
                    }
                };
                let c = &mut self.conns[at];
                if let Some(p) = e.get("protocol") {
                    c.protocol = text(p);
                }
                if let Some(s) = e.get("status") {
                    c.status = status(&text(s));
                }
                if let Some(b) = e.get("canConnect") {
                    c.can_connect = b.as_bool().unwrap();
                }
                if let Some(config) = e.get("config") {
                    c.config = decode(config).unwrap();
                }
            } else if let Some(id) = e.get("drop") {
                self.current.remove(&text(id));
            } else if let Some(id) = e.get("arrive") {
                let at = self.current[&text(id)];
                let message = Message { topic: e.get("topic").map(text), data: decode(&e["data"]).unwrap() };
                for l in self.listeners.iter_mut().filter(|l| l.live && l.conn == at) {
                    l.kept.push(message.clone());
                }
            } else if let Some(n) = e.get("settle") {
                let n = n.as_u64().unwrap() as usize;
                let result = match e.get("error") {
                    Some(err) => Err(text(err)),
                    None => Ok(()),
                };
                self.publishes[n] = Some(Settled { seq: self.settled, result });
                self.settled += 1;
            } else if let Some(n) = e.get("respond") {
                *self.fetch_slot(n) = Some(Fetched::Response {
                    status: e["status"].as_f64().unwrap(),
                    content_type: e.get("contentType").map(text).unwrap_or_default(),
                    // `bytes` for a binary body, `file` for one of the repo's files, else the
                    // text's UTF-8.
                    body: match (e.get("bytes"), e.get("file")) {
                        (Some(b), _) => b.as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u8).collect(),
                        (None, Some(f)) => {
                            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..").join(text(f));
                            std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
                        }
                        (None, None) => text(&e["body"]).into_bytes(),
                    },
                });
            } else if let Some(n) = e.get("fail") {
                *self.fetch_slot(n) = Some(Fetched::Failed(text(&e["error"])));
            } else if e.get("bitmapLoad").is_some() || e.get("bitmapFail").is_some() {
                // Ended by `end_bitmaps`, before the frame's other events.
            } else if e.get("emptyImagesFailed").is_some() {
                for slot in &mut self.images {
                    if matches!(slot, ImageSlot::Empty) {
                        *slot = ImageSlot::Ended(PictureLoad::Failed);
                    }
                }
            } else if e.get("imageLoad").is_some() || e.get("imageFail").is_some() {
                let load = e.get("imageLoad").or(e.get("imageFail")).map(index).unwrap();
                let made = self.image_numbers.len();
                let ticket = *self
                    .image_numbers
                    .get(load.wrapping_sub(1))
                    .unwrap_or_else(|| panic!("the recording ends picture load {load}, but the node made {made}"));
                let slot = &mut self.images[ticket as usize - 1];
                if matches!(slot, ImageSlot::Waiting) {
                    *slot = ImageSlot::Ended(match e.get("size") {
                        Some(s) => PictureLoad::Loaded(Picture {
                            n: load as u32,
                            width: index(&s[0]) as u32,
                            height: index(&s[1]) as u32,
                        }),
                        None => PictureLoad::Failed,
                    });
                }
            } else if let Some(h) = e.get("hdrLoaded").or_else(|| e.get("hdrFailed")) {
                let m = index(&h[0]);
                let ended = match e.get("hdrLoaded") {
                    Some(_) => Ok([h[1].as_f64().unwrap(), h[2].as_f64().unwrap()]),
                    None => Err(text(&h[1])),
                };
                let load =
                    self.hdr_loads.get_mut(m).unwrap_or_else(|| panic!("recording: HDR load {m} wasn't asked for"));
                if load.1 && ended.is_ok() {
                    self.calls.push(Value::array(vec!["hdrFree".into(), Value::Num(m as f64)]));
                }
                load.0 = Some(ended);
            } else if let Some(w) = e.get("workletPost") {
                self.worklet_posts.entry(text(&w[0])).or_default().push(decode(&w[1]).unwrap());
            } else if let Some(m) = e.get("mpLoadFail") {
                self.mp.load_fail = m.as_str().map(str::to_owned);
            } else if let Some(v) = e.get("videoMade") {
                self.video_sizes.insert(index(&v[0]) as u32, (index(&v[1]) as u32, index(&v[2]) as u32));
            } else if let Some(fps) = e.get("camFps") {
                self.camera_fps = Some(fps.as_f64().expect("a frame rate"));
            } else if e.get("display").is_some() || e.get("displayFail").is_some() {
                // What the shares answer is in each ask's recorded outcome (`displayOpen`).
            } else if let Some(core) = e.get("emulator") {
                self.emulator = Some(core.as_str().expect("a system").to_owned());
            } else if let Some(r) = e.get("emuReady") {
                self.emulator_ready = r.as_bool().expect("ready or not");
            } else if let Some(c) = e.get("emuCanvas") {
                self.emulator_canvas = c.as_array().map(|a| (a[0].as_f64().expect("w"), a[1].as_f64().expect("h")));
            } else if let Some(a) = e.get("emuAudio") {
                self.emulator_audio = a.as_bool().expect("sound or not");
            } else if let Some(v) = e.get("videoLoaded") {
                // A file opened in the last frame loaded: its length and size, a frame ready.
                let at = |i: usize| v[i].as_f64().expect("a number");
                if let Some(f) = self.videos.get_mut(&(at(0) as u32)) {
                    f.duration = at(1);
                    f.width = at(2) as u32;
                    f.height = at(3) as u32;
                    f.ready = 4;
                }
            } else if let Some(v) = e.get("codecFrame") {
                let at = |i: usize| v[i].as_f64().expect("a number") as u32;
                self.codec_frames = self.codec_frames.max(at(1));
                let frame = Coded::Frame { frame: at(1), width: at(2), height: at(3) };
                self.codecs[at(0) as usize - 1].landed.push(frame);
            } else if let Some(n) = e.get("codecError") {
                let c = &mut self.codecs[index(n) - 1];
                c.state = CodecState::Closed;
                c.landed.push(Coded::Error);
            } else if let Some(v) = e.get("codecChunk") {
                let c = &mut self.codecs[index(&v[0]) - 1];
                let (w, h) = c.encoding.pop_front().expect("a frame given to encode");
                let size = index(&v[3]);
                let n = index(&v[0]);
                let mut data: Vec<u8> = (0..size).map(|i| ((i * 7 + n) & 255) as u8).collect();
                let head = [(w >> 8) as u8, w as u8, (h >> 8) as u8, h as u8];
                data.iter_mut().zip(head).for_each(|(d, b)| *d = b);
                let chunk = Coded::Chunk { key: v[1] == "key", timestamp: v[2].as_f64().expect("a timestamp"), data };
                c.landed.push(chunk);
            } else if let Some(u) = e.get("codecUnsupported") {
                self.codec_unsupported = u.as_bool().expect("supported or not");
            } else if let Some(q) = e.get("encodeQueue") {
                self.encode_queue = q.as_f64().expect("a queue's length");
            } else if e.get("encodedSize").is_some() || e.get("encodeError").is_some() {
                // Each chunk's length is in what landed (`codecChunk`), an encoder's error too.
            } else if e.get("videoFailed").is_some() {
                // It stays as it opened: nothing to show.
            } else if let Some(v) = e.get("videoTick") {
                if let Some(f) = self.videos.get_mut(&(v[0].as_f64().expect("a number") as u32)) {
                    f.time = v[1].as_f64().expect("a time");
                    f.paused = v[2].as_bool().expect("paused");
                }
            } else if let Some(n) = e.get("displayEnd") {
                // A share's own Stop sharing (the story's `displayEnded`), as the fake logs it.
                let n = index(n) as u32;
                self.displays_live.remove(&n);
                self.displays_ended.insert(n);
            } else if let Some(b) = e.get("mpBodies") {
                self.mp.bodies = b
                    .as_array()
                    .expect("bodies")
                    .iter()
                    .map(|b| std::array::from_fn(|k| b[k].as_f64().expect("a body's number")))
                    .collect();
            } else if let Some(n) = e.get("mpLoadFrames") {
                self.mp.load_frames = Some(index(n) as u32);
            } else if let Some(n) = e.get("mpLanded") {
                if Some(self.mp_landed as u64) != n.as_u64() {
                    self.calls.push(Value::array(vec![
                        "mpLanded".into(),
                        Value::Num(self.mp_landed as f64),
                        "(recorded otherwise)".into(),
                    ]));
                }
                self.mp_landed = 0;
            } else if let Some(r) = e.get("captureRefuse") {
                self.capture_refusal = r.as_str().map(str::to_owned);
            } else if let Some(m) = e.get("cvLoadFail") {
                self.cv.load_fail = Some(text(m));
            } else if let Some(m) = e.get("aiModel") {
                self.ai.set_model(&text(&m[0]), &text(&m[1]), m[2].as_str());
            } else if let Some(n) = e.get("aiLandFrames") {
                self.ai.land_frames = n.as_u64().expect("recording: aiLandFrames") as u32;
            } else if let Some(m) = e.get("aiDepthFail") {
                self.ai.depth_fail = m.as_str().map(str::to_owned);
            } else if let Some(d) = e.get("aiDetections") {
                self.ai.detections = (!d.is_null()).then(|| decode(d).expect("recording: aiDetections"));
            } else if let Some(m) = e.get("aiDetectFail") {
                self.ai.detect_fail = m.as_str().map(str::to_owned);
            } else if let Some(a) = e.get("aiAnswer") {
                self.ai.infer_answer = Some(decode(a).expect("recording: aiAnswer"));
            } else if let Some(m) = e.get("aiInferFail") {
                self.ai.infer_fail = m.as_str().map(str::to_owned);
            } else if let Some(m) = e.get("vadFail") {
                self.ai.vad_fail = m.as_str().map(str::to_owned);
            } else if let Some(p) = e.get("aiProgress") {
                self.ai.report_progress(p.as_f64().expect("recording: aiProgress"));
            } else if let Some(m) = e.get("l2dModel") {
                self.live2d.set_model(&text(&m[0]), &m[1]);
            } else if let Some(m) = e.get("l2dViewFail") {
                self.live2d.view_fail = m.as_str().map(str::to_owned);
            } else if let Some(n) = e.get("l2dLanded") {
                let landed = self.live2d.land();
                if Some(landed as u64) != n.as_u64() {
                    self.calls.push(Value::array(vec![
                        "l2dLanded".into(),
                        Value::Num(landed as f64),
                        "(recorded otherwise)".into(),
                    ]));
                }
            } else if let Some(n) = e.get("ffLanded") {
                let landed = self.ffmpeg.land();
                if let Some(reads) = e.get("dateNow").and_then(J::as_array) {
                    self.ffmpeg.dates.extend(reads.iter().map(|t| t.as_f64().expect("a reading")));
                }
                if Some(landed as u64) != n.as_u64() {
                    self.calls.push(Value::array(vec![
                        "ffLanded".into(),
                        Value::Num(landed as f64),
                        "(recorded otherwise)".into(),
                    ]));
                }
            } else if self.ffmpeg.script(e) {
            } else if let Some(n) = e.get("recLanded") {
                let landed = self.recorder.land();
                if let Some(reads) = e.get("dateNow").and_then(J::as_array) {
                    self.recorder.dates.extend(reads.iter().map(|t| t.as_f64().expect("a reading")));
                }
                if Some(landed as u64) != n.as_u64() {
                    self.calls.push(Value::array(vec![
                        "recLanded".into(),
                        Value::Num(landed as f64),
                        "(recorded otherwise)".into(),
                    ]));
                }
            } else if self.recorder.script(e) {
            } else if e.get("stopDateNow").is_some() {
                // Read at Stop (`stop_dates`), before the frame's events.
            } else if let Some(reads) = e.get("pcmDates").and_then(J::as_array) {
                // A WAV take's file made before the frame (Record Audio's): read at Stop when the
                // frame stops (`stop_dates`).
                if !self.frame_stopped {
                    self.recorder.dates.extend(reads.iter().map(|t| t.as_f64().expect("a reading")));
                }
            } else if let Some(n) = e.get("aiLanded") {
                let landed = self.ai.land();
                if Some(landed as u64) != n.as_u64() {
                    self.calls.push(Value::array(vec![
                        "aiLanded".into(),
                        Value::Num(landed as f64),
                        "(recorded otherwise)".into(),
                    ]));
                }
                let reads = e["perfNow"].as_array().expect("recording: aiLanded's clock");
                self.ai.perf.extend(reads.iter().map(|t| t.as_f64().expect("a reading")));
                if let Some(reads) = e.get("dateNow").and_then(|d| d.as_array()) {
                    self.ai.dates.extend(reads.iter().map(|t| t.as_f64().expect("a reading")));
                }
            } else if let Some(n) = e.get("cvLanded") {
                let landed = self.cv.land();
                if Some(landed as u64) != n.as_u64() {
                    self.calls.push(Value::array(vec![
                        "cvLanded".into(),
                        Value::Num(landed as f64),
                        "(recorded otherwise)".into(),
                    ]));
                }
            } else if let Some(a) = e.get("assetUrl") {
                // The library's answer to the oldest ask for that id still waiting.
                let id = text(&a[0]);
                let url = a[1].as_str().map(str::to_owned);
                let ask = self
                    .asset_asks
                    .iter_mut()
                    .find(|(asked, state)| *asked == id && state.is_none())
                    .unwrap_or_else(|| panic!("recording: the library answered {id}, which no node asked for"));
                ask.1 = Some(Some(url));
            } else if let Some(g) = e.get("storeGot") {
                // The table's answer to the oldest read of that id still waiting.
                let id = text(&g[0]);
                let read = if e.get("failed").is_some() {
                    StoreRead::Failed
                } else if g.as_array().unwrap().len() > 1 {
                    StoreRead::Row(decode(&g[1]).unwrap())
                } else {
                    StoreRead::Missing
                };
                let ask = self
                    .store_reads
                    .iter_mut()
                    .find(|(asked, state)| *asked == id && state.is_none())
                    .unwrap_or_else(|| panic!("recording: the table answered {id}, which no node read"));
                ask.1 = Some(Some(read));
            } else if e.get("storeRow").is_some() || e.get("storeOff").is_some() {
                // The story's table, for the fake; what it led to is logged as `storeGot`.
            } else if let Some(now) = e.get("voiceNow") {
                self.voice_now = now.clone();
            } else if let Some(yes) = e.get("kokoroAgreed") {
                self.kokoro_agreed = yes == true;
            } else if let Some(f) = e.get("flow") {
                self.flow = Some(text(f));
            } else if let Some(n) = e.get("abort") {
                *self.fetch_slot(n) = Some(Fetched::TimedOut);
            } else if let Some(n) = e.get("when") {
                self.held.entry(index(n)).or_default().extend(e["then"].as_array().unwrap().iter().cloned());
            } else if e.get("midiOn").is_some() {
                self.midi_on = true;
            } else if let Some(r) = e.get("micRefuse") {
                self.mic_refusal = r.as_str().map(str::to_owned);
            } else if e.get("midiRefuse").is_some() {
                // The story's setting for the fake; what it led to is logged as `midiRefused`.
            } else if let Some(id) = e.get("midiPlug") {
                let input = e["kind"] == "input";
                self.midi_serial += 1;
                let port =
                    MidiPort { id: text(id), name: text(&e["name"]), input, connected: true, serial: self.midi_serial };
                match self.midi_ports.iter().position(|p| p.id == port.id && p.input == input) {
                    Some(i) => self.midi_ports[i] = port.clone(),
                    None => {
                        // Inputs before outputs, as a subscriber lists them.
                        let at = if input {
                            self.midi_ports.iter().filter(|p| p.input).count()
                        } else {
                            self.midi_ports.len()
                        };
                        self.midi_ports.insert(at, port.clone());
                    }
                }
                self.midi_event(MidiEvent::Plug(port));
            } else if let Some(id) = e.get("midiUnplug") {
                let id = text(id);
                let i = self.midi_ports.iter().position(|p| p.id == id && p.input);
                let i = i.or_else(|| self.midi_ports.iter().position(|p| p.id == id)).expect("unplugged port");
                self.midi_ports[i].connected = false;
                self.midi_event(MidiEvent::Unplug(id));
            } else if let Some(id) = e.get("midiIn") {
                let bytes = e["bytes"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
                let time_stamp = e.get("timeStamp").and_then(J::as_f64).unwrap_or(0.0);
                self.midi_event(MidiEvent::Message { id: text(id), bytes, time_stamp });
            } else if e.get("midiReady").is_some() {
                self.midi_event(MidiEvent::Ready);
            } else if let Some(name) = e.get("midiRefused") {
                self.midi_event(MidiEvent::Refused { name: text(name), message: text(&e["message"]) });
            } else if e.get("serialOn").is_some() {
                self.serial_on = true;
            } else if e.get("bleOn").is_some() {
                self.ble_on = true;
            } else if let Some(d) = e.get("bleKnown") {
                self.ble_names.insert(text(&d["id"]), d["name"].as_str().map(str::to_owned));
            } else if let Some(device) = e.get("bleNotify") {
                let (device, characteristic) = (text(device), text(&e["char"]));
                if self.ble_notifying.contains(&(device.clone(), characteristic.clone())) {
                    let bytes = e["bytes"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
                    self.ble_tell(&device, &BleEvent::Notify { characteristic, bytes });
                }
            } else if let Some(device) = e.get("bleDrop") {
                self.ble_down(&text(device));
            } else if let Some(v) = e.get("serialPick") {
                self.serial_pick = match v.as_u64() {
                    Some(n) => {
                        assert!(self.serial_listed.contains(&n), "story: no listed serial port {n}");
                        SerialPick::Listed(n)
                    }
                    None if v.as_bool().unwrap() => SerialPick::Chooser,
                    None => SerialPick::No,
                };
            } else if let Some(list) = e.get("serialPorts") {
                self.serial_listed = list
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|entry| match entry.as_u64() {
                        Some(n) => {
                            assert!(
                                n >= 1 && n as usize <= self.serial_made.len(),
                                "story: no serial port {n} to keep listed"
                            );
                            n
                        }
                        None => {
                            self.serial_made.push(ListedPort {
                                usb: entry.get("usb").and_then(J::as_str).map(str::to_owned),
                                signals: entry.get("signals") != Some(&J::Bool(false)),
                                open: entry.get("open") == Some(&J::Bool(true)),
                                pending: Vec::new(),
                                closing: None,
                            });
                            self.serial_made.len() as u64
                        }
                    })
                    .collect();
            } else if let Some(v) = e.get("serialOpenFail") {
                let message = v.as_str().map(str::to_owned);
                match (e.get("port").and_then(J::as_u64), message) {
                    (None, message) => self.serial_open_fail = message,
                    (Some(n), None) => drop(self.serial_open_fails.remove(&n)),
                    (Some(n), Some(m)) => drop(self.serial_open_fails.insert(n, m)),
                }
            } else if let Some(v) = e.get("serialWriteHang") {
                self.serial_hang = v.as_bool().unwrap();
            } else if let Some(v) = e.get("kiosk") {
                self.kiosk = v.as_bool().unwrap();
            } else if let Some(v) = e.get("serialWriteFail") {
                self.serial_write_fail = v.as_str().map(str::to_owned);
            } else if let Some(v) = e.get("serialData") {
                let bytes = v.as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
                assert!(self.serial_opens > 0, "serial data with no port open");
                self.serial_heard.push(SerialEvent::Data(bytes));
            } else if let Some(v) = e.get("serialEnd") {
                let error = v.as_str().map(|name| (name.to_owned(), e.get("message").map(text).unwrap_or_default()));
                assert!(self.serial_opens > 0, "a serial end with no port open");
                self.serial_heard.push(SerialEvent::End(error));
            } else if let Some(t) = e.get("perfNow") {
                self.perf.push_back(t.as_f64().unwrap());
            } else if let Some(t) = e.get("dateNow") {
                self.clock.push_back(t.as_f64().unwrap());
            } else if let Some(n) = ["sockOpen", "sockMessage", "sockError", "sockClose"]
                .iter()
                .find_map(|k| e.get(*k))
                .filter(|n| index(n) >= self.sockets.len())
            {
                self.held.entry(index(n)).or_default().push(e.clone());
            } else if let Some(n) = e.get("sockOpen") {
                self.socket_event(index(n), SocketEvent::Open);
            } else if let Some(n) = e.get("sockMessage") {
                let bytes = e["bytes"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
                self.socket_event(index(n), SocketEvent::Message(bytes));
            } else if let Some(n) = e.get("sockError") {
                self.socket_event(index(n), SocketEvent::Error);
            } else if let Some(n) = e.get("sockClose") {
                self.socket_event(index(n), SocketEvent::Close);
            } else if let Some(n) = e.get("answer") {
                self.answers[index(n)] = Some(Ok(decode(&e["data"]).unwrap()));
            } else if let Some(n) = e.get("refuse") {
                self.answers[index(n)] = Some(Err(text(&e["error"])));
            } else if let Some(n) = e.get("chatText") {
                self.chat_step(index(n), ChatStep::Text(text(&e["text"])));
            } else if let Some(n) = e.get("chatEnd") {
                self.chat_step(index(n), ChatStep::End);
            } else if let Some(n) = e.get("chatFail") {
                self.chat_step(index(n), ChatStep::Failed(text(&e["error"])));
            } else if let Some(n) = e.get("agent") {
                self.agents.news_of(index(n), &e["news"]);
            } else if let Some(n) = e.get("chatEvent") {
                // A think block or tool calls: the host keeps them, as no node reads them.
                assert!(index(n) < self.chats.len(), "an event for reply {n}, never started");
            } else if let Some(t) = e.get("texture") {
                let size = |j: &J| j.as_f64().unwrap_or_else(|| panic!("a texture's size, got {j}"));
                match t.get(3).and_then(J::as_str) {
                    // A camera's: its picture's size (`videoWidth` × `videoHeight`), uploaded once.
                    Some("image" | "video") => self.gfx.outside_image(&text(&t[0]), size(&t[1]), size(&t[2])),
                    None => self.gfx.outside(&text(&t[0]), size(&t[1]), size(&t[2])),
                    Some(k) => panic!("a story texture's kind: {k}"),
                }
            } else if let Some(t) = e.get("textureUpload") {
                self.gfx.uploaded(&text(t));
            } else if let Some(p) = e.get("pointer") {
                merge_pointer(&mut self.pointer, p);
            } else if let Some(p) = e.get("pagePointer") {
                merge_pointer(&mut self.page_pointer, p);
            } else if let Some(k) = e.get("keyDown") {
                self.keys.push(KeyEvent::Down(text(k)));
            } else if let Some(k) = e.get("keyUp") {
                self.keys.push(KeyEvent::Up(text(k)));
            } else if e.get("windowBlur").is_some() {
                self.keys.push(KeyEvent::Blur);
            } else if let Some(o) = e.get("deviceOrientation") {
                let n = |k: &str| o.get(k).and_then(J::as_f64);
                let compass = n("webkitCompassHeading");
                self.motion.push(MotionEvent::Orientation {
                    alpha: n("alpha"),
                    beta: n("beta"),
                    gamma: n("gamma"),
                    compass,
                });
            } else if let Some(m) = e.get("deviceMotion") {
                let three = |k: &str, axes: [&str; 3]| {
                    m.get(k).filter(|v| !v.is_null()).map(|v| axes.map(|a| v.get(a).and_then(J::as_f64)))
                };
                self.motion.push(MotionEvent::Motion {
                    acceleration: three("acceleration", ["x", "y", "z"]),
                    gravity: three("accelerationIncludingGravity", ["x", "y", "z"]),
                    rotation: three("rotationRate", ["alpha", "beta", "gamma"]),
                });
            } else if let Some(on) = e.get("geoOn") {
                self.geo_on = on.as_bool().expect("geoOn's flag");
            } else if let Some(f) = e.get("geoFix") {
                let n = |k: &str| f[k].as_f64();
                let fix = GeoFix {
                    latitude: n("latitude").expect("a fix's latitude"),
                    longitude: n("longitude").expect("a fix's longitude"),
                    accuracy: n("accuracy").expect("a fix's accuracy"),
                    altitude: n("altitude"),
                    speed: n("speed"),
                };
                for heard in self.geo_watches.values_mut() {
                    heard.push(GeoEvent::Fix(fix.clone()));
                }
            } else if let Some(c) = e.get("geoError") {
                let code = c.as_u64().expect("an error's code") as u32;
                for heard in self.geo_watches.values_mut() {
                    heard.push(GeoEvent::Error(code));
                }
            } else if e.get("hidOn").is_some() {
                self.hid = true;
            } else if let Some(r) = e.get("assetRefuse") {
                self.asset_refusal = r.as_str().map(str::to_owned);
            } else if let Some(l) = e.get("local") {
                match l[1].as_str() {
                    Some(v) => self.locals.insert(text(&l[0]), v.to_owned()),
                    None => self.locals.remove(&text(&l[0])),
                };
            } else if self.decks.apply(e) {
                // A deck plugged in, a key pressed, a call ended: common/decks.rs.
            } else if self.files.apply(e) {
                // A file picked, the disk changed, saving in place on or off: common/files.rs.
            } else {
                panic!("unknown net event {e}");
            }
        }
    }

    /// What the node did this frame, against the frame's `net.calls`: `None` when they agree.
    pub fn mismatch(&mut self, frame: &J) -> Option<String> {
        self.compare_calls(frame, Parity::Exact).err()
    }

    /// The same, with numbers in the calls as close as the node's outputs must be (a frequency the
    /// node worked out with `Math.pow`, which V8 takes from the platform's libm, is a few ulps).
    pub fn compare_calls(&mut self, frame: &J, parity: Parity) -> Result<super::Cmp, String> {
        let got = std::mem::take(&mut self.calls);
        // A frame recorded with no scripted network logged nothing (the grid's): a library ask
        // there went to the real library, unrecorded.
        if frame.get("net").is_none() {
            return Ok(super::Cmp::Exact);
        }
        let expected: Vec<Value> = frame["net"]["calls"]
            .as_array()
            .map(|calls| calls.iter().map(|c| decode(c).unwrap()).collect())
            .unwrap_or_default();
        let cmp = if expected.len() == got.len() {
            super::merge(expected.iter().zip(&got).map(|(e, g)| match parity {
                Parity::Relative(t) => super::compare_within(e, g, t),
                _ => super::compare(e, g, parity.ulps()),
            }))
        } else {
            super::Cmp::Diff
        };
        match cmp {
            super::Cmp::Diff => Err(format!("network calls: expected {expected:?}, got {got:?}")),
            c => Ok(c),
        }
    }

    /// To every subscriber still listening.
    fn midi_event(&mut self, e: MidiEvent) {
        for events in self.midi_subs.iter_mut().flatten() {
            events.push(e.clone());
        }
    }

    /// A step of reply `n`, unless the node aborted it.
    fn chat_step(&mut self, n: usize, step: ChatStep) {
        let (steps, aborted) = self.chats.get_mut(n).unwrap_or_else(|| panic!("a step for reply {n}, never started"));
        if !*aborted {
            steps.push(step);
        }
    }

    /// A call of no connection's.
    fn call(&mut self, call: &str, rest: impl IntoIterator<Item = Value>) {
        let items = std::iter::once(Value::Str(call.into())).chain(rest).collect();
        self.calls.push(Value::array(items));
    }

    fn log(&mut self, call: &str, rest: impl IntoIterator<Item = Value>) {
        let id = self.conns[self.selected].id.clone();
        let items = [Value::Str(call.into()), Value::Str(id)].into_iter().chain(rest).collect();
        self.calls.push(Value::array(items));
    }
}

impl RecordedNet {
    /// `fake.read(name, n, mode)`: a read counted per node, whatever its mode (an analyser's
    /// waveform and spectrum share the count).
    fn read_as(&mut self, node: &str, n: usize, reading: Reading) -> Vec<f64> {
        self.call("audioRead", [node.into()]);
        let count = self.audio_reads.entry(node.to_owned()).or_insert(0);
        *count += 1;
        let count = *count;
        let feeds: Vec<&str> = self
            .audio_feeds
            .get(node)
            .map(|f| f.iter().map(String::as_str).filter(|f| !f.starts_with("silence")).collect())
            .unwrap_or_default();
        if feeds.is_empty() && reading != Reading::Level {
            return vec![if reading == Reading::Db { f64::NEG_INFINITY } else { 0.0 }; n];
        }
        // A waveform of nothing but `saw:` sources: their latest `n` samples by the clock.
        if reading == Reading::Wave && feeds.iter().all(|f| f.starts_with("saw:")) {
            let end = (self.audio_time * SAMPLE_RATE).floor();
            return (0..n).map(|j| feeds.iter().fold(0.0, |v, f| v + saw(f, end - n as f64 + j as f64))).collect();
        }
        read_noise(&format!("{node}<{}#{count}", feeds.join(",")), n)
            .into_iter()
            .map(|b| match (reading, b) {
                (Reading::Wave, b) => f64::from(b) / 128.0 - 1.0,
                (Reading::Gain | Reading::Level, b) => f64::from(b) / 256.0,
                (Reading::Byte, b) => f64::from(b),
                (Reading::Db, 0) => f64::NEG_INFINITY,
                (Reading::Db, b) => f64::from(b) / 2.0 - 120.0,
            })
            .collect()
    }
}

impl RecordedNet {
    /// As fakeCamera logs it (`camOpen`): answered as recorded, or, with nothing recorded (a
    /// flow), by a 640 × 480 camera.
    fn open_camera(&mut self, ask: &CameraAsk) -> Result<Camera, (String, String)> {
        let logged = obj(vec![
            ("w", ask.width.clone()),
            ("h", ask.height.clone()),
            ("device", ask.device.clone()),
            ("exact", Value::Bool(ask.exact)),
        ]);
        if !self.scripted {
            self.cams_made += 1;
            let n = self.cams_made;
            let ok = Value::array(vec![Value::Num(n.into()), Value::Num(640.0), Value::Num(480.0)]);
            self.call("camOpen", [logged, obj(vec![("ok", ok)])]);
            self.video_sizes.insert(n, (640, 480));
            return Ok(Camera { n, width: 640, height: 480 });
        }
        let Some(c) = self.cams_expected.pop_front() else {
            self.call("camOpen", [logged, "(not recorded)".into()]);
            return Err(("NotFoundError".into(), "(not recorded)".into()));
        };
        let outcome = decode(&c[2]).expect("a recorded outcome");
        self.call("camOpen", [logged, outcome.clone()]);
        match settled(&outcome) {
            Err(e) => Err((e.name, e.message)),
            Ok(Value::Array(a)) => {
                let at = |i: usize| latch_value::number::to_number(&a[i]) as u32;
                self.video_sizes.insert(at(0), (at(1), at(2)));
                Ok(Camera { n: at(0), width: at(1), height: at(2) })
            }
            Ok(other) => panic!("a recorded stream, got {other:?}"),
        }
    }
}

impl Net for RecordedNet {
    fn agent_host(&mut self) -> Option<&mut dyn latch_core::host::AgentHost> {
        Some(self)
    }

    fn cv_status(&mut self) -> CvStatus {
        self.cv.status.clone().unwrap_or(CvStatus::Unloaded)
    }

    fn cv_load(&mut self) {
        if self.cv.status.is_some() {
            return;
        }
        self.cv.status = Some(CvStatus::Loading);
        self.cv.loading_fail = Some(self.cv.load_fail.clone());
        self.cv.queued.push(None);
        self.calls.push(Value::array(vec!["cvLoad".into()]));
    }

    fn cv_process(&mut self, node: &str, op: &str, params: &Value, source: &Value, width: u32, height: u32) -> Ticket {
        self.cv.requests += 1;
        let n = self.cv.requests;
        let name = format!("texture#{}", texture_name(source).unwrap_or("?"));
        let noise = read_noise(&format!("{name}@{width}x{height}#cv{n}"), (width * height * 4) as usize);
        let frame = latch_cv::Mat::from(width as usize, height as usize, 4, noise);
        let answer = latch_net::cv::run_op(&mut self.cv.worker, node, op, params, &frame);
        let logged = match &answer {
            Ok((picture, extra)) => obj(vec![
                ("width", Value::Num(picture.width as f64)),
                ("height", Value::Num(picture.height as f64)),
                ("hash", Value::from(latch_gfx::presets::bytes_hash(&picture.data))),
                ("extra", Value::object(extra.clone())),
            ]),
            Err(e) => obj(vec![("error", Value::from(e.as_str()))]),
        };
        let shown = Value::array(vec![Value::from(name.as_str()), Value::Num(width as f64), Value::Num(height as f64)]);
        self.calls.push(Value::array(vec![
            "cvProcess".into(),
            Value::Num(n as f64),
            node.into(),
            op.into(),
            params.clone(),
            shown,
            logged,
        ]));
        let answer = answer.map(|(frame, extra)| {
            let picture = format!("cv/{n}");
            let (width, height) = (frame.width as f64, frame.height as f64);
            self.gfx.outside(&picture, width, height);
            CvAnswer { texture: Value::Opaque(format!("handle:texture#{picture}")), width, height, extra }
        });
        self.cv.queued.push(Some((n, answer)));
        n
    }

    fn cv_answer(&mut self, ticket: Ticket) -> Option<Result<CvAnswer, String>> {
        self.cv.landed.remove(&ticket)
    }

    fn cv_frame_start(&mut self) {
        // A flow's run scripts nothing: what was asked lands as the next frame starts.
        if !self.scripted {
            self.cv.land();
        }
    }

    fn capture_new(&mut self) -> Result<(Ticket, f64), String> {
        self.captures.push(Capture::default());
        let n = self.captures.len();
        let refusal = self.capture_refusal.clone();
        self.call("captureNew", [Value::Num(n as f64), refusal.clone().map_or(Value::Null, Value::from)]);
        match refusal {
            // fakeAudio.ts's DOMException: its message.
            Some(_) => Err("The AudioContext was not allowed to start".into()),
            None => Ok((n as Ticket, SAMPLE_RATE)),
        }
    }

    fn capture_source(&mut self, capture: Ticket, stream: &str) {
        self.call("captureSource", [Value::Num(capture as f64), stream.into()]);
        let next_chunk = (self.audio_time * SAMPLE_RATE / CAPTURE_CHUNK as f64).floor();
        let cap = &mut self.captures[capture as usize - 1];
        cap.stream = Some(stream.to_owned());
        cap.next_chunk = next_chunk;
    }

    fn capture_chunks(&mut self, capture: Ticket) -> Vec<Vec<f32>> {
        self.captures
            .get_mut((capture as usize).wrapping_sub(1))
            .map(|c| std::mem::take(&mut c.chunks))
            .unwrap_or_default()
    }

    fn capture_close(&mut self, capture: Ticket) {
        self.call("captureClose", [Value::Num(capture as f64)]);
        if let Some(c) = self.captures.get_mut((capture as usize).wrapping_sub(1)) {
            c.closed = true;
            c.chunks.clear();
        }
    }

    fn audio_has_stream(&mut self, node: &str) -> bool {
        self.streams.contains(node)
    }

    fn mp_loading(&mut self, kind: &str) -> bool {
        kind == "audio" && self.mp.loading()
    }

    fn mp_classify_audio(&mut self, samples: &[f32], rate: f64) -> Ticket {
        let mut calls = std::mem::take(&mut self.calls);
        let t = self.mp.classify(samples, rate, &mut calls);
        self.calls = calls;
        t
    }

    fn mp_audio_answer(&mut self, ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
        self.mp.answer(ticket)
    }

    fn mp_detect_pose(
        &mut self,
        video: &Value,
        timestamp_ms: f64,
        max_people: u32,
    ) -> Result<Option<PoseResult>, String> {
        let mut calls = std::mem::take(&mut self.calls);
        let camera_time = self.camera_time();
        let found = self.mp.detect_pose(video, timestamp_ms, max_people, camera_time, &mut calls);
        self.calls = calls;
        found
    }

    fn mp_detect_face(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<FaceResult>, String> {
        let mut calls = std::mem::take(&mut self.calls);
        let camera_time = self.camera_time();
        let found = self.mp.detect_face(video, timestamp_ms, camera_time, &mut calls);
        self.calls = calls;
        found
    }

    fn mp_detect_hands(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<HandResult>, String> {
        let mut calls = std::mem::take(&mut self.calls);
        let camera_time = self.camera_time();
        let found = self.mp.detect_hands(video, timestamp_ms, camera_time, &mut calls);
        self.calls = calls;
        found
    }

    fn mp_detect_objects(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<Vec<MpDetection>>, String> {
        let mut calls = std::mem::take(&mut self.calls);
        let camera_time = self.camera_time();
        let size = self.video_size(video);
        let found = self.mp.detect_objects(video, timestamp_ms, camera_time, size, &mut calls);
        self.calls = calls;
        found
    }

    fn mp_segment(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<Value>, String> {
        let mut calls = std::mem::take(&mut self.calls);
        let camera_time = self.camera_time();
        let size = self.video_size(video);
        let made = self.mp.segment(video, timestamp_ms, camera_time, size, &mut calls);
        self.calls = calls;
        made
    }

    fn mp_recognize_gestures(&mut self, video: &Value, timestamp_ms: f64) -> Result<Option<GestureResult>, String> {
        let mut calls = std::mem::take(&mut self.calls);
        let camera_time = self.camera_time();
        let found = self.mp.recognize_gestures(video, timestamp_ms, camera_time, &mut calls);
        self.calls = calls;
        found
    }

    fn video_time(&mut self, video: &Value) -> Option<f64> {
        // A fake camera's `currentTime`: its newest frame's.
        super::mediapipe::video_handle(video).map(|_| self.camera_time())
    }

    fn video_size(&mut self, video: &Value) -> Option<(f64, f64)> {
        let n = latch_core::net::video_number(video)?;
        let &(w, h) = self.video_sizes.get(&n).unwrap_or_else(|| panic!("recording: video#{n}'s size wasn't logged"));
        Some((f64::from(w), f64::from(h)))
    }

    fn frame(&mut self, now_ms: f64) {
        // flows.test.ts sets the camera's clock to each frame's.
        self.camera_clock = now_ms / 1000.0;
    }

    fn ai_model(&mut self, task: &str, model: &str) -> latch_core::net::AiModel {
        self.ai.model(task, model)
    }

    fn ai_estimate_depth(&mut self, image: &Value, width: u32, height: u32, model: &str) -> Ticket {
        let source = match image {
            Value::Opaque(h) => h.strip_prefix("handle:").unwrap_or(h).to_owned(),
            other => panic!("an estimate of {other:?}"),
        };
        let (ticket, call) = self.ai.estimate(&source, width, height, model);
        self.calls.push(call);
        ticket
    }

    fn ai_depth_answer(&mut self, ticket: Ticket) -> Option<Result<latch_core::net::DepthMap, String>> {
        self.ai.answer(ticket)
    }

    fn ai_detect(&mut self, ask: &latch_core::net::DetectAsk<'_>) -> Ticket {
        let source = match ask.image {
            Value::Opaque(h) => h.strip_prefix("handle:").unwrap_or(h).to_owned(),
            other => panic!("a detection of {other:?}"),
        };
        let (ticket, call) = self.ai.detect(ask, &source);
        self.calls.push(call);
        ticket
    }

    fn ai_infer(&mut self, task: &str, model: &str, method: &str, args: &[Value]) -> Ticket {
        // A picture is logged by the texture it holds (or its read), as the fake logs it.
        let args: Vec<Value> = args
            .iter()
            .map(|a| match a {
                Value::Object(o) if matches!(o.get("image"), Some(Value::Opaque(_))) => {
                    let mut o = (**o).clone();
                    if let Some(Value::Opaque(h)) = o.get("image").cloned() {
                        o.insert("image".into(), Value::Str(h.strip_prefix("handle:").unwrap_or(&h).to_owned()));
                    }
                    Value::Object(o.into())
                }
                other => other.clone(),
            })
            .collect();
        let (ticket, call) = self.ai.infer(task, model, method, &args);
        self.calls.push(call);
        ticket
    }

    fn ai_infer_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.ai.infer_answer(ticket)
    }

    fn ai_transcribe(&mut self, model: &str, audio: &[f32]) -> Ticket {
        let (ticket, call) =
            self.ai.infer("automatic-speech-recognition", model, "transcribe", &[super::ai::sound_arg(audio)]);
        self.calls.push(call);
        ticket
    }

    fn ai_audio_to_midi(&mut self, mono: &[f32], opts: &Value) -> Ticket {
        let args = [super::ai::sound_arg(mono), opts.clone()];
        let (ticket, call) = self.ai.infer("audio-to-midi", "basic-pitch", "audioToMidi", &args);
        self.calls.push(call);
        ticket
    }

    fn ai_separate_stems(&mut self, left: &[f32], right: &[f32], quality: &str) -> Ticket {
        let args = [super::ai::sound_arg(left), super::ai::sound_arg(right), Value::from(quality)];
        let (ticket, call) = self.ai.infer("stems", &format!("htdemucs-{quality}"), "separateStems", &args);
        self.calls.push(call);
        ticket
    }

    fn ai_infer_cancel(&mut self, ticket: Ticket) {
        self.calls.push(Value::array(vec!["aiCancel".into(), Value::Num(ticket as f64)]));
    }

    fn ai_vad_probs(&mut self, key: &str, frames: &[f32]) -> Ticket {
        let (ticket, call) = self.ai.vad(key, frames);
        self.calls.push(call);
        ticket
    }

    fn ai_vad_release(&mut self, key: &str) {
        let call = self.ai.vad_release(key);
        self.calls.push(call);
    }

    fn ai_detect_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.ai.detect_answer(ticket)
    }

    fn ai_detect_progress(&mut self) -> Vec<(Ticket, f64)> {
        std::mem::take(&mut self.ai.progress)
    }

    fn ai_segment(&mut self, ask: &latch_core::net::SegmentAsk<'_>) -> Ticket {
        // The picture logged by its size and its bytes' hash, as the fake logs it.
        let picture = obj(vec![
            ("pixels", latch_gfx::presets::bytes_hash(&ask.image.rgba).into()),
            ("width", Value::Num(f64::from(ask.image.width))),
            ("height", Value::Num(f64::from(ask.image.height))),
        ]);
        let (method, what) = match ask.what {
            latch_core::net::SegmentWhat::Points(points) => {
                let points = points
                    .iter()
                    .map(|&(x, y, label)| {
                        obj(vec![("x", Value::Num(x)), ("y", Value::Num(y)), ("label", Value::Num(label))])
                    })
                    .collect();
                ("segment", Value::array(points))
            }
            latch_core::net::SegmentWhat::Everything { per_side, min_score, min_area, max_segments } => {
                let settings = obj(vec![
                    ("perSide", Value::Num(per_side)),
                    ("minScore", Value::Num(min_score)),
                    ("minArea", Value::Num(min_area)),
                    ("maxSegments", Value::Num(max_segments)),
                ]);
                ("segmentEverything", settings)
            }
        };
        let args = [picture, what, Value::Bool(ask.reuse), Value::from(ask.key)];
        let (ticket, call) = self.ai.infer("mask-generation", ask.model, method, &args);
        self.calls.push(call);
        ticket
    }

    fn ai_infer_progress(&mut self, ticket: Ticket) -> Option<f64> {
        self.ai.infer_progress.remove(&ticket)
    }

    fn ai_frame_start(&mut self) {
        // A flow's run scripts nothing: what was asked lands as the next frame starts.
        if !self.scripted {
            self.ai.land();
        }
    }

    fn ai_perf_between_frames(&mut self) -> Option<f64> {
        self.ai.perf.pop_front()
    }

    fn ai_date_between_frames(&mut self) -> f64 {
        if !self.scripted {
            return self.flow_date();
        }
        self.ai.dates.pop_front().expect("recording: a Date.now() as an answer landed that wasn't read")
    }

    fn live2d_view(&mut self, _canvas: Option<CanvasId>, width: u32, height: u32) -> Result<u32, String> {
        self.live2d.view(width, height, &mut self.calls)
    }

    fn live2d_load(&mut self, view: u32, files: ModelFiles) -> Ticket {
        self.live2d.load(view, &files, &mut self.calls)
    }

    fn live2d_loaded(&mut self, ticket: Ticket) -> Option<Result<Live2DInfo, String>> {
        self.live2d.loaded(ticket)
    }

    fn live2d_use(&mut self, view: u32, ticket: Ticket) {
        self.live2d.use_model(view, ticket);
    }

    fn live2d_play(&mut self, view: u32, group: &str, index: Option<u32>) -> bool {
        self.live2d.play(view, group, index, &mut self.calls)
    }

    fn live2d_expression(&mut self, view: u32, name: Option<&str>) {
        self.live2d.expression(view, name, &mut self.calls);
    }

    fn live2d_frame(&mut self, view: u32, dt: f64, drive: &Live2DDrive<'_>) {
        self.live2d.frame(view, dt, drive, &mut self.calls);
    }

    fn live2d_unload(&mut self, view: u32) {
        self.live2d.unload(view, &mut self.calls);
    }

    fn live2d_dispose(&mut self, view: u32) {
        self.live2d.dispose(view, &mut self.calls);
    }

    fn live2d_frame_start(&mut self) {
        // A flow's run scripts nothing: what was asked lands as the next frame starts.
        if !self.scripted {
            self.live2d.land();
        }
    }

    fn mp_frame_start(&mut self) {
        // A flow's run scripts nothing: the loads land as each frame starts.
        if !self.scripted {
            let mut calls = std::mem::take(&mut self.calls);
            self.mp.land(&mut calls);
            self.calls = calls;
        }
    }

    fn cv_dispose(&mut self, node: &str) {
        self.cv.worker.dispose(node);
    }

    fn cv_dispose_all(&mut self) {
        self.cv.worker.dispose_all();
    }

    fn gfx(&mut self) -> Option<&mut dyn Gfx> {
        Some(self)
    }

    fn connection(&mut self, id: &str) -> Option<&mut dyn Connection> {
        self.selected = *self.current.get(id)?;
        Some(self)
    }

    fn listener_connection(&mut self, listener: Listener) -> Option<&mut dyn Connection> {
        self.selected = self.listeners.get(listener as usize)?.conn;
        Some(self)
    }

    fn take(&mut self, listener: Listener) -> Vec<Message> {
        self.listeners.get_mut(listener as usize).map(|l| std::mem::take(&mut l.kept)).unwrap_or_default()
    }

    fn unlisten(&mut self, listener: Listener) {
        let Some(l) = self.listeners.get_mut(listener as usize) else { return };
        l.live = false;
        self.selected = l.conn;
        self.log("unlisten", [Value::Num(listener as f64)]);
    }

    fn settled(&mut self, ticket: Ticket) -> Option<Settled> {
        self.publishes.get_mut(ticket as usize).and_then(Option::take)
    }

    fn fetch(&mut self, r: Request) -> Ticket {
        // A flow's sample fetched by its path (MIDI File Player's `fetch('/samples/…')`): the
        // site's file, as the flows' recorder answers it.
        if self.site.is_some() && r.url.starts_with("/samples/") {
            return self.fetch_file(r);
        }
        let n = self.fetches.len();
        self.fetches.push(None);
        let body = r.body.map_or(Value::Undefined, Value::Str);
        let items =
            vec![Value::Str("fetch".into()), Value::Str(r.url), r.method, r.headers, body, Value::Num(n as f64)];
        self.calls.push(Value::array(items));
        n as Ticket
    }

    fn fetched(&mut self, ticket: Ticket) -> Option<Fetched> {
        self.fetches.get_mut(ticket as usize).and_then(Option::take)
    }

    fn cancel(&mut self, ticket: Ticket) {
        self.cancelled.push(ticket);
    }

    fn answered(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        self.answers.get_mut(ticket as usize).and_then(Option::take)
    }

    /// Read at once by the loaders a live host runs on a thread: the page's have, by the frame after
    /// the file.
    fn model_parse(&mut self, format: ModelFormat, file: Vec<u8>, path: &str) -> Ticket {
        self.models.push(Some(latch_code::model_files::QuickJsModels.read(format, &file, path)));
        (self.models.len() - 1) as Ticket
    }

    fn model_parsed(&mut self, ticket: Ticket) -> Option<Result<ModelFile, String>> {
        self.models.get_mut(ticket as usize).and_then(Option::take)
    }

    /// As the fake logs it (`imgSrc`, numbered from 1); ended when the recording says.
    fn image_load(&mut self, url: &str, cross_origin: Option<&str>) -> Ticket {
        if url.is_empty() {
            self.images.push(ImageSlot::Empty);
            return self.images.len() as Ticket;
        }
        self.images.push(ImageSlot::Waiting);
        let ticket = self.images.len() as Ticket;
        self.image_numbers.push(ticket);
        let n = self.image_numbers.len();
        self.call("imgSrc", [Value::Num(n as f64), url.into(), cross_origin.map_or(Value::Null, Value::from)]);
        ticket
    }

    fn image_loaded(&mut self, ticket: Ticket) -> Option<PictureLoad> {
        let slot = self.images.get_mut((ticket as usize).wrapping_sub(1))?;
        let ImageSlot::Ended(end) = *slot else { return None };
        *slot = ImageSlot::Done;
        Some(end)
    }

    fn image_cancel(&mut self, ticket: Ticket) {
        if let Some(slot) = self.images.get_mut((ticket as usize).wrapping_sub(1)) {
            *slot = ImageSlot::Done;
        }
    }

    /// Unlogged; ended before the next frame as the recording says.
    fn bitmap_decode(&mut self, kind: &str, bytes: &[u8]) -> Ticket {
        self.bitmaps.push(BitmapSlot::Waiting);
        let ticket = self.bitmaps.len() as Ticket;
        self.bitmap_asks.push((ticket, kind.to_owned(), bytes.to_vec()));
        ticket
    }

    fn bitmap_decoded(&mut self, ticket: Ticket) -> Option<Option<Picture>> {
        let slot = self.bitmaps.get_mut((ticket as usize).wrapping_sub(1))?;
        match std::mem::replace(slot, BitmapSlot::Done) {
            BitmapSlot::Ended(end) => Some(end),
            other => {
                *slot = other;
                None
            }
        }
    }

    /// As the fake logs it, with the bytes; added at once, or refused as the recording says.
    fn asset_add(&mut self, name: &str, mime: &str, bytes: &[u8]) -> Ticket {
        self.calls.push(Value::array(vec!["assetAdd".into(), name.into(), mime.into(), byte_array(bytes)]));
        self.assets_added.push(Some(self.asset_refusal.clone().map_or(Ok("asset_added".into()), Err)));
        (self.assets_added.len() - 1) as Ticket
    }

    fn asset_added(&mut self, ticket: Ticket) -> Option<Result<String, String>> {
        self.assets_added.get_mut(ticket as usize)?.take()
    }

    /// As the fake logs it, with the bytes.
    fn save_file(&mut self, name: &str, bytes: &[u8]) {
        self.calls.push(Value::array(vec!["saveFile".into(), name.into(), byte_array(bytes)]));
    }

    fn file_open(&mut self, _node: &str, extensions: &[String]) -> Result<Option<PickedFile>, String> {
        self.files.open(&mut self.calls, extensions)
    }

    fn file_read(&mut self, _node: &str, name: &str) -> Result<PickedFile, String> {
        self.files.read(&mut self.calls, name)
    }

    fn file_saves_in_place(&self, _node: &str) -> bool {
        self.files.in_place
    }

    fn file_save_pick(&mut self, _node: &str, suggested: &str) -> Result<Option<String>, String> {
        self.files.save_pick(&mut self.calls, suggested)
    }

    fn file_write(&mut self, _node: &str, name: &str, bytes: &[u8], check: bool) -> Result<(), String> {
        self.files.write(&mut self.calls, name, bytes, check)
    }

    fn object_url_revoke(&mut self, url: &str) {
        self.files.revoke(&mut self.calls, url);
    }

    fn object_url(&mut self, blob: &Value) -> String {
        let mime = match blob {
            Value::Blob(b) => b.mime.as_str(),
            _ => "",
        };
        self.files.object_url(mime)
    }

    fn ffmpeg_load(&mut self) -> u32 {
        self.ffmpeg.load(&mut self.calls)
    }

    fn ffmpeg_terminate(&mut self, ff: u32) {
        self.ffmpeg.terminate(&mut self.calls, ff);
    }

    fn ffmpeg_write(&mut self, ff: u32, name: &str, data: &latch_core::net::Media) -> Result<(), String> {
        let latch_core::net::Media::Bytes(data) = data else { unreachable!("no page here") };
        self.ffmpeg.write(&mut self.calls, ff, name, data)
    }

    fn ffmpeg_exec(&mut self, ff: u32, args: &[String], _made: &latch_core::net::Made) -> Result<(), String> {
        self.ffmpeg.exec(&mut self.calls, ff, args)
    }

    fn ffmpeg_list(&mut self, ff: u32, path: &str) -> Result<Vec<(String, bool)>, String> {
        self.ffmpeg.list(&mut self.calls, ff, path)
    }

    fn ffmpeg_read(&mut self, ff: u32, name: &str, mime: &str) -> Result<Value, String> {
        self.ffmpeg.read(&mut self.calls, ff, name).map(|b| Value::blob(mime, b))
    }

    fn ffmpeg_delete(&mut self, ff: u32, name: &str) -> Result<(), String> {
        self.ffmpeg.delete(&mut self.calls, ff, name)
    }

    fn ffmpeg_answer(&mut self, ff: u32) -> Option<latch_core::net::FfmpegAnswer> {
        self.ffmpeg.answer(ff)
    }

    fn ffmpeg_progress(&mut self) -> Vec<f64> {
        self.ffmpeg.progress()
    }

    fn ffmpeg_frame_start(&mut self) {
        // A flow's run scripts nothing: what was asked lands as the next frame starts.
        if !self.scripted {
            self.ffmpeg.land();
        }
    }

    fn ffmpeg_date_between_frames(&mut self) -> f64 {
        if !self.scripted {
            return self.flow_date();
        }
        self.ffmpeg.dates.pop_front().expect("recording: a Date.now() between frames that wasn't read")
    }

    fn record_start(&mut self, ask: &latch_core::net::RecordAsk<'_>) -> Result<(Ticket, String), String> {
        if let Some(message) = self.recorder.take_fail() {
            return Err(message);
        }
        let ops = ask.canvas.map(|(c, ..)| self.take_canvas_log(c));
        Ok(self.recorder.start(&mut self.calls, ask.canvas, ops, ask.audio, ask.video_bits))
    }

    fn record_stop(&mut self, take: Ticket, now: bool) -> Ticket {
        let ops = self.recorder.canvas_of(take).map(|c| self.take_canvas_log(c));
        self.recorder.stop(&mut self.calls, take, ops, now)
    }

    /// fakeCanvas's `toBlob`: the canvas read as `toDataURL` reads it, now.
    fn record_png(&mut self, canvas: CanvasId, width: f64, height: f64) -> Ticket {
        let read = if width == 0.0 || height == 0.0 {
            None
        } else {
            self.canvas_read(canvas, Ok([0, 0, width as i64, height as i64])).map(|r| r.id as u32)
        };
        self.recorder.png(read)
    }

    fn record_answer(&mut self, ticket: Ticket) -> Option<Option<std::sync::Arc<latch_value::Blob>>> {
        self.recorder.answer(ticket)
    }

    fn record_frame_start(&mut self, _now_ms: f64) {
        // A flow's run scripts nothing: what was asked lands as the next frame starts.
        if !self.scripted {
            self.recorder.land();
        }
    }

    fn record_date_between_frames(&mut self) -> f64 {
        if !self.scripted {
            return self.flow_date();
        }
        self.recorder.dates.pop_front().expect("recording: a Date.now() between frames that wasn't read")
    }

    /// As the fake logs it (`assetUrl`); answered when the recording says. In a flow, as the
    /// flows recorder answers, at once: a sample's file on the site, nothing for anything else
    /// (its library is empty).
    fn asset_ask(&mut self, id: &str) -> Ticket {
        if self.site.is_some() {
            let url = latch_core::net::sample_file(id).map(|f| format!("/samples/{f}"));
            self.asset_asks.push((id.to_owned(), Some(Some(url))));
            return (self.asset_asks.len() - 1) as Ticket;
        }
        self.calls.push(Value::array(vec!["assetUrl".into(), id.into()]));
        self.asset_asks.push((id.to_owned(), None));
        (self.asset_asks.len() - 1) as Ticket
    }

    fn asset_answer(&mut self, ticket: Ticket) -> Option<Option<String>> {
        // Answered once; then taken (`Some(None)`).
        self.asset_asks.get_mut(ticket as usize).and_then(|(_, state)| state.as_mut().and_then(Option::take))
    }

    /// As the fake logs it (`storeGet`); answered when the recording says. In a flow, a read
    /// fails once the recording says that many have settled.
    fn store_get(&mut self, id: &str) -> Ticket {
        self.call("storeGet", [id.into()]);
        self.store_reads.push((id.to_owned(), None));
        (self.store_reads.len() - 1) as Ticket
    }

    fn store_got(&mut self, ticket: Ticket) -> Option<StoreRead> {
        let settled = self.flow_store_settled.load(std::sync::atomic::Ordering::Relaxed);
        if !self.scripted
            && (ticket as usize) < settled
            && let Some((_, state @ None)) = self.store_reads.get_mut(ticket as usize)
        {
            *state = Some(Some(StoreRead::Failed));
        }
        self.store_reads.get_mut(ticket as usize).and_then(|(_, state)| state.as_mut().and_then(Option::take))
    }

    fn store_put(&mut self, id: &str, value: &Value) {
        self.call("storePut", [id.into(), value.clone()]);
    }

    fn store_delete(&mut self, id: &str) {
        self.call("storeDelete", [id.into()]);
    }

    fn chat(&mut self, reply: Ticket) -> Vec<ChatStep> {
        self.chats.get_mut(reply as usize).map(|(steps, _)| std::mem::take(steps)).unwrap_or_default()
    }

    fn chat_abort(&mut self, reply: Ticket) {
        self.call("chatAbort", [Value::Num(reply as f64)]);
        if let Some((steps, aborted)) = self.chats.get_mut(reply as usize) {
            steps.clear();
            *aborted = true;
        }
    }

    fn socket_open(&mut self, url: &str, protocol: Option<&str>) -> Ticket {
        let n = self.sockets.len();
        self.sockets.push((Vec::new(), false));
        let mut call = vec![Value::Str("socket".into()), Value::Str(url.into()), Value::Num(n as f64)];
        call.extend(protocol.map(|p| Value::Str(p.into())));
        self.calls.push(Value::array(call));
        if let Some(events) = self.held.remove(&n) {
            self.apply_events(&events);
        }
        n as Ticket
    }

    fn clock_between_frames(&mut self) -> Option<f64> {
        self.clock.pop_front()
    }

    fn socket_events(&mut self, socket: Ticket) -> Vec<SocketEvent> {
        self.sockets.get_mut(socket as usize).map(|(e, _)| std::mem::take(e)).unwrap_or_default()
    }

    fn socket_send(&mut self, socket: Ticket, bytes: &[u8]) {
        let bytes = bytes.iter().map(|&b| Value::Num(f64::from(b))).collect();
        self.calls.push(Value::array(vec![
            Value::Str("socketSend".into()),
            Value::Num(socket as f64),
            Value::array(bytes),
        ]));
    }

    fn socket_close(&mut self, socket: Ticket) {
        if let Some((events, closed)) = self.sockets.get_mut(socket as usize) {
            events.clear();
            *closed = true;
        }
        self.calls.push(Value::array(vec![Value::Str("socketClose".into()), Value::Num(socket as f64)]));
    }

    fn midi_supported(&self) -> bool {
        self.midi_on
    }

    fn midi_request(&mut self) {
        self.calls.push(Value::array(vec![Value::Str("midiAccess".into())]));
    }

    fn midi_subscribe(&mut self, _device: Option<&str>) -> (Ticket, Vec<MidiPort>) {
        self.midi_subs.push(Some(Vec::new()));
        ((self.midi_subs.len() - 1) as Ticket, self.midi_ports.clone())
    }

    fn midi_events(&mut self, sub: Ticket) -> Vec<MidiEvent> {
        self.midi_subs.get_mut(sub as usize).and_then(Option::as_mut).map(std::mem::take).unwrap_or_default()
    }

    fn midi_unsubscribe(&mut self, sub: Ticket) {
        if let Some(s) = self.midi_subs.get_mut(sub as usize) {
            *s = None;
        }
    }

    fn audio_new(&mut self, kind: &str, arg: &Value) -> String {
        self.audio_made += 1;
        let name = format!("a{}", self.audio_made);
        let gain = matches!(arg, Value::Object(o) if o.get("normalRange").is_some_and(Value::truthy));
        let reading = match kind {
            // An analyser is read for its waveform (Pitch Detect's); bellows' never is.
            "Waveform" | "analyser" => Reading::Wave,
            "Meter" if gain => Reading::Gain,
            "AmplitudeEnvelope" => Reading::Level,
            _ => Reading::Db,
        };
        self.audio_reading.insert(name.clone(), reading);
        if kind == "worklet" && matches!(&*prop(arg, "processor"), Value::Str(p) if p == "latch-audio-tap") {
            let next_block = (self.audio_time * SAMPLE_RATE / TAP_BLOCK as f64).floor();
            self.taps.insert(name.clone(), Tap { next_block, stopped: false, posted: Vec::new() });
        }
        self.call("audioNew", [name.as_str().into(), kind.into(), arg.clone()]);
        name
    }

    fn audio_connect(&mut self, from: &str, to: &str, output: u32, input: u32) {
        self.audio_feeds.entry(to.to_owned()).or_default().insert(from.to_owned());
        self.call(
            "audioConnect",
            [from.into(), to.into(), Value::Num(f64::from(output)), Value::Num(f64::from(input))],
        );
    }

    fn audio_disconnect(&mut self, from: &str, to: Option<&str>) {
        match to {
            None => self.audio_feeds.values_mut().for_each(|f| {
                f.remove(from);
            }),
            Some(to) => {
                if let Some(f) = self.audio_feeds.get_mut(to) {
                    f.remove(from);
                }
            }
        }
        self.call("audioDisconnect", [from.into(), to.map_or(Value::Null, Value::from)]);
    }

    fn audio_set(&mut self, node: &str, what: &str, value: &Value) {
        self.call("audioSet", [node.into(), what.into(), value.clone()]);
    }

    fn audio_call(&mut self, node: &str, method: &str) {
        self.call("audioCall", [node.into(), method.into()]);
    }

    fn audio_call_with(&mut self, node: &str, method: &str, args: &[Value]) {
        self.call("audioCall", [node.into(), method.into()].into_iter().chain(args.iter().cloned()));
    }

    fn audio_post(&mut self, node: &str, msg: &Value) {
        self.call("audioPost", [node.into(), msg.clone()]);
        // A tap told to stop posts no more.
        if let Some(tap) = self.taps.get_mut(node)
            && matches!(msg, Value::Str(s) if s == "stop")
        {
            tap.stopped = true;
        }
    }

    /// As the recording has it: the fake's worklets' replies (`workletPost`), not a worklet of its
    /// own.
    fn audio_received(&mut self, node: &str) -> Vec<Value> {
        self.worklet_posts.remove(node).unwrap_or_default()
    }

    fn audio_blocks(&mut self, node: &str) -> Vec<(Vec<f32>, Vec<f32>)> {
        self.taps.get_mut(node).map(|t| std::mem::take(&mut t.posted)).unwrap_or_default()
    }

    fn audio_dispose(&mut self, node: &str) {
        self.audio_feeds.values_mut().for_each(|f| {
            f.remove(node);
        });
        self.audio_feeds.remove(node);
        self.call("audioDispose", [node.into()]);
    }

    fn kernel_post(&mut self, msg: &Value) {
        self.call("kernel", [msg.clone()]);
    }

    /// As the fake logs it (`audioDecode` with the bytes' length and FNV-1a, and the rate).
    fn audio_decode(&mut self, bytes: &[u8], rate: f64) -> Ticket {
        let hash = f64::from(latch_core::wav::fnv(bytes));
        self.call("audioDecode", [Value::Num(bytes.len() as f64), Value::Num(hash), Value::Num(rate)]);
        self.decodes.push(Some(latch_core::wav::decode(bytes, rate)));
        (self.decodes.len() - 1) as Ticket
    }

    fn audio_decoded(&mut self, ticket: Ticket) -> Option<Result<DecodedAudio, String>> {
        self.decodes.get_mut(ticket as usize)?.take()
    }

    fn audio_time(&mut self) -> f64 {
        self.audio_time
    }

    /// fakeAudio.ts's `microphones`.
    fn mic_open(&mut self, device: &str) -> Ticket {
        let mic = self.audio_new("UserMedia", &Value::Null);
        let refusal = self.mic_refusal.clone();
        self.call("micOpen", [mic.as_str().into(), device.into(), refusal.clone().map_or(Value::Null, Value::from)]);
        self.mic_answer = Some(match refusal {
            Some(name) => Err(name),
            None => {
                self.mics.insert(device.into(), mic.clone());
                // Tone's UserMedia keeps the stream it opened (`_stream`).
                self.streams.insert(mic.clone());
                Ok(mic)
            }
        });
        0
    }

    fn mic_opened(&mut self, _ticket: Ticket) -> Option<Result<String, String>> {
        self.mic_answer.take()
    }

    fn mic_close(&mut self, device: &str) {
        if self.mics.remove(device).is_some() {
            self.call("micClose", [device.into()]);
        }
    }

    /// fakeAudio.ts `read`: silence when nothing but `silence…` sources feed the node, else noise
    /// seeded by the node, its feeds and the read's count (byte 0 → −∞, b → b/2 − 120; a
    /// waveform's b/128 − 1, a gain's b/256, silence 0 for both).
    fn audio_read(&mut self, node: &str, n: usize) -> Vec<f64> {
        let reading = self.audio_reading.get(node).copied().unwrap_or(Reading::Db);
        self.read_as(node, n, reading)
    }

    fn audio_read_bytes(&mut self, node: &str, n: usize) -> Vec<f64> {
        self.read_as(node, n, Reading::Byte)
    }

    fn midi_send(&mut self, id: &str, bytes: &[u8], at: Option<f64>) {
        let mut call = vec![
            Value::Str("midiSend".into()),
            Value::Str(id.into()),
            Value::array(bytes.iter().map(|b| Value::Num(f64::from(*b))).collect()),
        ];
        call.extend(at.map(Value::Num));
        self.calls.push(Value::array(call));
    }

    fn perf_between_frames(&mut self) -> Option<f64> {
        self.perf.pop_front()
    }

    fn serial_supported(&self) -> bool {
        self.serial_on
    }

    fn ble_supported(&self) -> bool {
        self.ble_on
    }

    fn ble_request(&mut self, options: &Value) -> Reply<BleDevice> {
        Reply::Now(self.ble_requested(options))
    }

    fn ble_get_devices(&mut self) -> Reply<Vec<BleDevice>> {
        Reply::Now(self.ble_known())
    }

    fn ble_device_name(&self, device: &str) -> Option<String> {
        self.ble_names.get(device).cloned().flatten()
    }

    fn ble_services(&mut self, device: &str) -> Reply<Vec<String>> {
        self.gatt(GattOp::Services, vec![Value::from("bleServices"), Value::from(device)]).map(BleValue::services)
    }

    fn ble_characteristics(&mut self, device: &str, service: &str) -> Reply<Vec<(String, Vec<String>)>> {
        let call = vec![Value::from("bleCharacteristics"), Value::from(device), Value::from(service)];
        self.gatt(GattOp::Characteristics, call).map(BleValue::characteristics)
    }

    fn ble_connect(&mut self, device: &str) -> Reply<()> {
        self.gatt(GattOp::Connect(device.to_owned()), vec![Value::from("bleConnect"), Value::from(device)]).map(|_| ())
    }

    fn ble_disconnect(&mut self, device: &str) {
        if self.ble_expected.front().is_some_and(|c| c[0] == "bleDisconnect" && c[1] == device) {
            self.ble_expected.pop_front();
        }
        self.call("bleDisconnect", [Value::from(device)]);
        self.ble_down(device);
    }

    fn ble_service(&mut self, device: &str, name: &Value) -> Reply<String> {
        let call = vec![Value::from("bleService"), Value::from(device), name.clone()];
        self.gatt(GattOp::Service, call).map(BleValue::service)
    }

    fn ble_characteristic(&mut self, device: &str, service: &str, name: &Value) -> Reply<(String, Vec<String>)> {
        let call = vec![Value::from("bleCharacteristic"), Value::from(device), Value::from(service), name.clone()];
        self.gatt(GattOp::Characteristic, call).map(BleValue::characteristic)
    }

    fn ble_notify(&mut self, device: &str, service: &str, characteristic: &str, on: bool) -> Reply<()> {
        let call = if on { "bleNotifyStart" } else { "bleNotifyStop" };
        let call = vec![Value::from(call), Value::from(device), Value::from(service), Value::from(characteristic)];
        let op = GattOp::Notify { device: device.to_owned(), characteristic: characteristic.to_owned(), on };
        self.gatt(op, call).map(|_| ())
    }

    fn ble_write(
        &mut self,
        device: &str,
        service: &str,
        characteristic: &str,
        bytes: &[u8],
        kind: BleWrite,
    ) -> Reply<()> {
        let call = match kind {
            BleWrite::Default => "bleWrite",
            BleWrite::WithResponse => "bleWriteWithResponse",
            BleWrite::WithoutResponse => "bleWriteNoResponse",
        };
        let bytes = Value::array(bytes.iter().map(|b| Value::Num(f64::from(*b))).collect());
        let call =
            vec![Value::from(call), Value::from(device), Value::from(service), Value::from(characteristic), bytes];
        self.gatt(GattOp::Write, call).map(|_| ())
    }

    fn ble_read(&mut self, device: &str, service: &str, characteristic: &str) -> Reply<Vec<u8>> {
        let call = vec![Value::from("bleRead"), Value::from(device), Value::from(service), Value::from(characteristic)];
        self.gatt(GattOp::Read, call).map(BleValue::bytes)
    }

    fn ble_listen(&mut self, device: &str) -> Ticket {
        self.ble_listeners.push(Some((device.to_owned(), Vec::new())));
        (self.ble_listeners.len() - 1) as Ticket
    }

    fn ble_heard(&mut self, listener: Ticket) -> Vec<BleEvent> {
        self.ble_listeners
            .get_mut(listener as usize)
            .and_then(Option::as_mut)
            .map(|(_, heard)| std::mem::take(heard))
            .unwrap_or_default()
    }

    fn ble_unlisten(&mut self, listener: Ticket) {
        if let Some(l) = self.ble_listeners.get_mut(listener as usize) {
            *l = None;
        }
    }

    fn ble_answer(&mut self, ticket: Ticket) -> Option<Result<BleValue, DomError>> {
        self.ble_landed.remove(&ticket)
    }

    /// The frame held while the browser waited: the next answer recorded, which must be one of
    /// these (one that landed between frames first).
    fn ble_wait(&mut self, tickets: &[Ticket]) -> Option<(Ticket, Result<BleValue, DomError>)> {
        if let Some(&n) = tickets.iter().filter(|n| self.ble_landed.contains_key(n)).min() {
            return Some((n, self.ble_landed.remove(&n).unwrap()));
        }
        match self.land() {
            Some((n, landed)) if tickets.contains(&n) => Some((n, landed)),
            Some((n, landed)) => {
                self.ble_landed.insert(n, landed);
                self.calls.push(Value::array(vec![Value::from("bleWait"), "(answered another)".into()]));
                None
            }
            None => {
                self.calls.push(Value::array(vec![Value::from("bleWait"), "(nothing recorded)".into()]));
                None
            }
        }
    }

    fn hid_supported(&self) -> bool {
        self.hid
    }

    fn deck_request(&mut self) -> Option<DeckInfo> {
        self.call("deckRequest", []);
        self.decks.request()
    }

    fn deck_list(&mut self) -> Ticket {
        self.call("deckList", []);
        self.decks.list()
    }

    fn deck_listed(&mut self, ticket: Ticket) -> Option<Vec<DeckInfo>> {
        self.decks.listed(ticket)
    }

    fn deck_events(&mut self, deck: u64) -> Vec<DeckEvent> {
        self.decks.events(deck)
    }

    fn deck_fill_key(&mut self, deck: u64, key: u32, rgb: [f64; 3]) -> Ticket {
        let [r, g, b] = rgb.map(Value::Num);
        self.call("deckKeyColor", [Value::Num(deck as f64), Value::Num(f64::from(key)), r, g, b]);
        self.decks.call()
    }

    fn deck_fill_panel(&mut self, deck: u64, rgba: &[u8]) -> Ticket {
        let hash = latch_gfx::presets::bytes_hash(rgba);
        self.call("deckPanel", [Value::Num(deck as f64), Value::Num(rgba.len() as f64), hash.into()]);
        self.decks.call()
    }

    fn deck_clear(&mut self, deck: u64) -> Ticket {
        self.call("deckClear", [Value::Num(deck as f64)]);
        self.decks.call()
    }

    fn deck_close(&mut self, deck: u64) -> Ticket {
        self.call("deckClose", [Value::Num(deck as f64)]);
        self.decks.close(deck)
    }

    fn deck_done(&mut self, ticket: Ticket) -> Option<Result<(), String>> {
        self.decks.done(ticket)
    }

    fn deck_wait(&mut self, ticket: Ticket) -> Result<(), String> {
        self.decks.wait(ticket)
    }

    fn local_get(&self, key: &str) -> Option<String> {
        self.locals.get(key).cloned()
    }

    fn local_set(&mut self, key: &str, value: &str) {
        self.call("localSet", [Value::from(key), Value::from(value)]);
        self.locals.insert(key.to_owned(), value.to_owned());
    }

    /// The list the recorded call gave (a throw: none, as the node reads it).
    fn gamepads(&mut self) -> Vec<Option<Gamepad>> {
        let Some(c) = self.gamepads_expected.pop_front() else {
            self.calls.push(Value::array(vec![Value::from("getGamepads"), "(not recorded)".into()]));
            return Vec::new();
        };
        let outcome = decode(&c[1]).expect("a recorded list");
        self.calls.push(Value::array(vec![Value::from("getGamepads"), outcome.clone()]));
        let Ok(Value::Array(slots)) = settled(&outcome) else { return Vec::new() };
        let numbers = |v: &Value, key: &str| match prop(v, key).into_owned() {
            Value::Array(a) => a.iter().map(latch_value::number::to_number).collect(),
            _ => Vec::new(),
        };
        slots
            .iter()
            .map(|p| match p {
                Value::Null => None,
                p => Some(Gamepad {
                    id: latch_value::number::to_js_string(&prop(p, "id")),
                    connected: prop(p, "connected").truthy(),
                    buttons: numbers(p, "buttons"),
                    axes: numbers(p, "axes"),
                }),
            })
            .collect()
    }

    fn camera_open(&mut self, ask: &CameraAsk) -> Ticket {
        self.camera_answer = Some(self.open_camera(ask));
        0
    }

    fn camera_opened(&mut self, _ticket: Ticket) -> Option<Result<Camera, (String, String)>> {
        self.camera_answer.take()
    }

    /// As fakeCamera logs it (`displayOpen`): answered as recorded; a flow's run shares nothing
    /// (no one picks).
    fn display_open(&mut self) -> Result<latch_core::net::Display, (String, String)> {
        let Some(c) = self.displays_expected.pop_front() else {
            self.call("displayOpen", ["(not recorded)".into()]);
            return Err(("NotAllowedError".into(), "(not recorded)".into()));
        };
        let outcome = decode(&c[1]).expect("a recorded outcome");
        self.call("displayOpen", [outcome.clone()]);
        match settled(&outcome) {
            Err(e) => Err((e.name, e.message)),
            Ok(Value::Array(a)) => {
                let at = |i: usize| latch_value::number::to_number(&a[i]) as u32;
                self.video_sizes.insert(at(0), (at(1), at(2)));
                self.displays_live.insert(at(0));
                let stream = latch_core::net::Camera { n: at(0), width: at(1), height: at(2) };
                let surface = latch_value::number::to_js_string(&a[3]);
                Ok(latch_core::net::Display { stream, surface, audio: a[4].truthy() })
            }
            Ok(other) => panic!("a recorded share, got {other:?}"),
        }
    }

    fn emulator(&mut self, _node: &str) -> Option<latch_core::net::Emulator> {
        let core = self.emulator.clone()?;
        Some(latch_core::net::Emulator { core, ready: self.emulator_ready })
    }

    fn emulator_call(&mut self, _node: &str, what: &str) {
        self.call("emuCall", [what.into()]);
    }

    fn emulator_input(&mut self, _node: &str, seat: u32, index: u32, value: f64) {
        self.call("emuInput", [Value::Num(seat.into()), Value::Num(index.into()), Value::Num(value)]);
    }

    fn emulator_canvas(&mut self, _node: &str) -> Option<(Value, f64, f64)> {
        let (w, h) = self.emulator_canvas.filter(|_| self.emulator_ready)?;
        Some((Value::Opaque("handle:emulator#1".into()), w, h))
    }

    fn emulator_audio(&mut self, _node: &str) -> Option<String> {
        self.emulator_audio.then(|| "emulator#1".to_owned())
    }

    fn emulator_teardown(&mut self, _node: &str, remove: bool) {
        self.call("emuTeardown", []);
        self.emulator_ready = false;
        if remove {
            self.emulator = None;
        }
    }

    fn video_open(&mut self, url: &str, props: &latch_core::net::VideoProps) -> Option<u32> {
        let n = match self.videos_expected.pop_front() {
            Some(c) => c[1].as_f64().expect("a video's number") as u32,
            None => {
                self.videos_made += 1;
                1000 + self.videos_made
            }
        };
        let logged = obj(vec![
            ("loop", Value::Bool(props.looping)),
            ("playbackRate", Value::Num(props.rate)),
            ("volume", Value::Num(props.volume)),
            ("muted", Value::Bool(props.muted)),
        ]);
        self.call("videoOpen", [Value::Num(n.into()), url.into(), logged]);
        self.videos.insert(n, latch_core::net::VideoFile::LOADING);
        Some(n)
    }

    fn video_close(&mut self, video: u32) {
        if self.videos.remove(&video).is_some() {
            self.call("videoClose", [Value::Num(video.into())]);
        }
    }

    fn video_state(&mut self, video: u32) -> latch_core::net::VideoFile {
        self.videos.get(&video).copied().unwrap_or(latch_core::net::VideoFile::LOADING)
    }

    fn video_play(&mut self, video: u32) {
        if let Some(f) = self.videos.get_mut(&video) {
            f.paused = false;
            self.call("videoCall", [Value::Num(video.into()), "play".into()]);
        }
    }

    fn video_pause(&mut self, video: u32) {
        if let Some(f) = self.videos.get_mut(&video) {
            f.paused = true;
            self.call("videoCall", [Value::Num(video.into()), "pause".into()]);
        }
    }

    fn video_set(&mut self, video: u32, what: &str, value: &Value) {
        if let Some(f) = self.videos.get_mut(&video) {
            if what == "currentTime" {
                f.time = latch_value::number::to_number(value);
            }
            self.call("videoSet", [Value::Num(video.into()), what.into(), value.clone()]);
        }
    }

    fn has_codecs(&mut self) -> bool {
        true
    }

    fn codec_new(&mut self, encoder: bool) -> u32 {
        self.codecs.push(FakeCodec {
            encoder,
            state: CodecState::Unconfigured,
            landed: Vec::new(),
            encoding: VecDeque::new(),
        });
        let n = self.codecs.len() as u32;
        self.call("codecNew", [Value::Num(n.into()), (if encoder { "encoder" } else { "decoder" }).into()]);
        n
    }

    fn codec_configure(&mut self, codec: u32, config: &Value) -> Result<(), String> {
        self.call("codecConfigure", [Value::Num(codec.into()), codec_logged(config)]);
        let c = &mut self.codecs[codec as usize - 1];
        if c.state == CodecState::Closed {
            return Err(codec_invalid("configure", c.state));
        }
        c.state = CodecState::Configured;
        Ok(())
    }

    fn codec_decode(&mut self, codec: u32, key: bool, timestamp: f64, data: &[u8]) -> Result<(), String> {
        let bytes = data.iter().map(|&b| Value::Num(b.into())).collect();
        let kind = if key { "key" } else { "delta" };
        self.call("codecDecode", [Value::Num(codec.into()), kind.into(), Value::Num(timestamp), Value::array(bytes)]);
        let c = &self.codecs[codec as usize - 1];
        if c.state != CodecState::Configured {
            return Err(codec_invalid("decode", c.state));
        }
        Ok(())
    }

    fn codec_encode(&mut self, codec: u32, frame: u32, key_frame: bool) -> Result<(), String> {
        let handle = Value::Opaque(format!("handle:frame#{frame}"));
        self.call("codecEncode", [Value::Num(codec.into()), handle, Value::Bool(key_frame)]);
        let size = self.frame_sizes.get(&frame).copied().unwrap_or((0, 0));
        let c = &mut self.codecs[codec as usize - 1];
        if c.state != CodecState::Configured {
            return Err(codec_invalid("encode", c.state));
        }
        c.encoding.push_back(size);
        Ok(())
    }

    fn codec_reset(&mut self, codec: u32) -> Result<(), String> {
        self.call("codecReset", [Value::Num(codec.into())]);
        let c = &mut self.codecs[codec as usize - 1];
        if c.state == CodecState::Closed {
            return Err(codec_invalid("reset", c.state));
        }
        c.state = CodecState::Unconfigured;
        c.encoding.clear();
        Ok(())
    }

    fn codec_close(&mut self, codec: u32) -> Result<(), String> {
        self.call("codecClose", [Value::Num(codec.into())]);
        let c = &mut self.codecs[codec as usize - 1];
        if c.state == CodecState::Closed {
            return Err(codec_invalid("close", c.state));
        }
        c.state = CodecState::Closed;
        c.encoding.clear();
        Ok(())
    }

    fn codec_state(&mut self, codec: u32) -> CodecState {
        self.codecs[codec as usize - 1].state
    }

    fn codec_take(&mut self, codec: u32) -> Vec<Coded> {
        std::mem::take(&mut self.codecs[codec as usize - 1].landed)
    }

    fn encoder_supported(&mut self, config: &Value) -> Option<bool> {
        self.call("codecSupported", [codec_logged(config)]);
        Some(!self.codec_unsupported)
    }

    fn encode_queue(&mut self, _codec: u32) -> f64 {
        self.encode_queue
    }

    fn canvas_capture(&mut self, _canvas: CanvasId, fps: f64, width: f64, height: f64) -> Option<u32> {
        let n = match self.captures_expected.pop_front() {
            Some(c) => c[1].as_f64().expect("a capture's number") as u32,
            None => {
                self.videos_made += 1;
                1000 + self.videos_made
            }
        };
        self.call("canvasCapture", [Value::Num(n.into()), Value::Num(fps), Value::Num(width), Value::Num(height)]);
        Some(n)
    }

    fn canvas_capture_stop(&mut self, video: u32) {
        self.call("canvasCaptureStop", [Value::Num(video.into())]);
    }

    /// fakeCodecs's `VideoFrame` of a canvas: what was drawn on it since it was last taken, and
    /// the timestamp as a whole number of microseconds.
    fn frame_new(&mut self, canvas: CanvasId, width: f64, height: f64, timestamp: f64) -> Option<u32> {
        let c = self.canvases.get_mut(&canvas).expect("a canvas made here");
        let ops = Value::array(std::mem::take(&mut c.log));
        self.codec_frames += 1;
        let n = self.codec_frames;
        self.frame_sizes.insert(n, (width as u32, height as u32));
        let details = obj(vec![("w", Value::Num(width)), ("h", Value::Num(height)), ("ops", ops)]);
        self.call("frameNew", [Value::Num(n.into()), details, Value::Num(timestamp.trunc() + 0.0)]);
        Some(n)
    }

    fn display_close(&mut self, display: u32) {
        // An ended share's tracks are stopped already: the fake logs nothing.
        if self.displays_live.remove(&display) {
            self.call("displayClose", [Value::Num(display.into())]);
        }
        self.displays_ended.remove(&display);
    }

    /// The story's `displayEnded`: every share live then ended.
    fn display_ended(&mut self, display: u32) -> bool {
        self.displays_ended.remove(&display)
    }

    fn camera_close(&mut self, camera: u32) {
        self.call("camClose", [Value::Num(camera.into())]);
    }

    fn console_log(&mut self, line: &str, value: &Value) {
        self.call("consoleLog", [Value::from(line), value.clone()]);
    }

    fn output_surface(&mut self, id: &str, texture: Option<&Value>) {
        self.call("outputSurface", [Value::from(id), texture.cloned().unwrap_or(Value::Null)]);
    }

    fn share_picture(&mut self, node: &str, ask: Option<(&str, bool)>, texture: Option<&Value>) -> Result<(), String> {
        let said = ask.and_then(|_| self.shares_expected.pop_front()).and_then(|c| c[4].as_str().map(str::to_owned));
        let ask = ask.map_or(Value::Null, |(n, f)| obj(vec![("name", n.into()), ("flip", Value::Bool(f))]));
        let error = said.clone().map_or(Value::Null, Value::from);
        self.call("sharePicture", [node.into(), ask, texture.cloned().unwrap_or(Value::Null), error]);
        said.map_or(Ok(()), Err)
    }

    fn shared_picture(&mut self, node: &str, ask: Option<(&str, bool)>) -> Result<Option<Camera>, String> {
        let said = ask.and_then(|_| self.shares_expected.pop_front()).map_or(J::Null, |c| c[3].clone());
        let ask = ask.map_or(Value::Null, |(s, f)| obj(vec![("source", s.into()), ("flip", Value::Bool(f))]));
        self.call("sharedPicture", [node.into(), ask, decode(&said).expect("a recorded answer")]);
        match &said {
            J::String(e) => Err(e.clone()),
            J::Array(a) => {
                let at = |i: usize| index(&a[i]) as u32;
                Ok(Some(Camera { n: at(0), width: at(1), height: at(2) }))
            }
            _ => Ok(None),
        }
    }

    /// The recorded answer; with none (a flow), no window, as with no window host.
    fn output_window_open(&mut self, id: &str) -> bool {
        let open = self.windows_expected.pop_front().is_some_and(|c| c[2] == true);
        self.call("outputWindowOpen", [Value::from(id), Value::Bool(open)]);
        open
    }

    fn kokoro_agreed(&mut self) -> bool {
        self.kokoro_agreed
    }

    fn voice(&mut self, node: &str, ask: &VoiceAsk<'_>) -> Option<VoiceNow> {
        let m = &ask.manner;
        let mut asked = Map::new();
        for (k, v) in [
            ("engine", Value::from(m.engine.id())),
            ("voice", Value::from(m.voice)),
            ("language", Value::from(m.language)),
            ("mood", Value::from(m.mood)),
            ("rate", Value::Num(m.rate)),
            ("volume", Value::Num(ask.volume)),
            ("stop", Value::Bool(ask.stop)),
            ("say", ask.say.map_or(Value::Null, Value::from)),
        ] {
            asked.insert(k.into(), v);
        }
        self.call("voice", [Value::from(node), Value::object(asked)]);
        let now = &self.voice_now;
        let said = |k: &str| now[k].as_str().unwrap_or_default().to_owned();
        Some(VoiceNow {
            speaking: now["speaking"] == true,
            level: now["level"].as_f64().unwrap_or(0.0),
            status: said("status"),
            spoken: now["spoken"].as_f64().unwrap_or(0.0),
            error: Some(said("error")).filter(|e| !e.is_empty()),
        })
    }

    fn voice_drop(&mut self, node: &str) {
        self.call("voiceDrop", [Value::from(node)]);
    }

    fn voice_clone(&mut self, mono: &[f32]) -> Ticket {
        let (ticket, call) = self.ai.infer("voice", "zonos3-mini", "cloneVoice", &[super::ai::sound_arg(mono)]);
        self.calls.push(call);
        ticket
    }

    fn voice_cloned(&mut self, ticket: Ticket) -> Cloning {
        let ended = self.ai.infer_answer(ticket).map(|r| {
            r.map(|v| match v {
                Value::Array(ns) => ns.iter().map(latch_value::number::to_number).collect(),
                v => panic!("story: a cloned voice answered {v:?}"),
            })
        });
        Cloning { progress: self.ai.infer_progress.remove(&ticket), ended }
    }

    fn screen_awake(&mut self, hold: bool) {
        self.call("screenAwake", [Value::Bool(hold)]);
    }

    fn pointer(&mut self) -> PointerState {
        self.pointer.clone()
    }

    /// A flow's run (flows.test.ts): a file of the site's (public/) answered at once, a missing
    /// one with a 404, another site's never; a story's, logged and answered as recorded.
    fn fetch_file(&mut self, r: Request) -> Ticket {
        let Some(site) = self.site.clone() else { return self.fetch(r) };
        let n = self.fetches.len();
        // A path on the site as given (`fetch('/samples/galaxy.spz')`), or a URL on it.
        let url = match r.url.strip_prefix('/') {
            Some(path) if !path.starts_with('/') => format!("http://localhost:3000/{path}"),
            _ => r.url.clone(),
        };
        let answer = url.strip_prefix("http://localhost:3000/").map(|rest| {
            // The URL's path, percent-decoded (`decodeURIComponent(new URL(url).pathname)`).
            let path = rest.split(['?', '#']).next().unwrap_or_default();
            let (bytes, mut out, mut i) = (path.as_bytes(), Vec::new(), 0);
            while i < bytes.len() {
                let hex =
                    bytes.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok());
                match (bytes[i], hex) {
                    (b'%', Some(b)) => {
                        out.push(b);
                        i += 3;
                    }
                    (b, _) => {
                        out.push(b);
                        i += 1;
                    }
                }
            }
            let path = String::from_utf8_lossy(&out).into_owned();
            match std::fs::read(site.join(path)) {
                Ok(body) => Fetched::Response { status: 200.0, content_type: String::new(), body },
                Err(_) => Fetched::Response { status: 404.0, content_type: String::new(), body: Vec::new() },
            }
        });
        self.fetches.push(answer);
        n as Ticket
    }

    /// The recorder's page (happy-dom's `location`).
    fn page_url(&mut self) -> String {
        "http://localhost:3000/".into()
    }

    fn page_pointer(&mut self) -> PointerState {
        self.page_pointer.clone()
    }

    fn hold_page_pointer(&mut self, hold: bool) {
        self.call("pagePointer", [Value::Bool(hold)]);
    }

    fn key_events(&mut self) -> Vec<KeyEvent> {
        std::mem::take(&mut self.keys)
    }

    fn motion_events(&mut self) -> Vec<MotionEvent> {
        std::mem::take(&mut self.motion)
    }

    fn geo_watch(&mut self, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32> {
        if !self.geo_on {
            return None;
        }
        self.geo_next += 1;
        let id = self.geo_next;
        self.calls.push(Value::array(vec![
            Value::from("geoWatch"),
            Value::Num(f64::from(id)),
            Value::Bool(precise),
            Value::Num(maximum_age),
            Value::Num(timeout),
        ]));
        self.geo_watches.insert(id, Vec::new());
        Some(id)
    }

    fn geo_clear(&mut self, watch: u32) {
        self.calls.push(Value::array(vec![Value::from("geoClear"), Value::Num(f64::from(watch))]));
        self.geo_watches.remove(&watch);
    }

    fn geo_events(&mut self, watch: u32) -> Vec<GeoEvent> {
        self.geo_watches.get_mut(&watch).map(std::mem::take).unwrap_or_default()
    }

    fn serial_open(&mut self, baud: &Value) -> SerialOpen {
        match self.serial_request() {
            Ok(port) => self.serial_open_port(port, baud),
            Err(message) => SerialOpen::Done(Err(message)),
        }
    }

    fn serial_request(&mut self) -> Result<u64, String> {
        self.call("serialRequest", []);
        match self.serial_pick {
            SerialPick::No => Err("No port selected by the user.".into()),
            SerialPick::Chooser => Ok(0),
            SerialPick::Listed(n) => Ok(n),
        }
    }

    fn serial_open_port(&mut self, _port: u64, baud: &Value) -> SerialOpen {
        self.call("serialOpen", [baud.clone()]);
        if let Some(message) = &self.serial_open_fail {
            return SerialOpen::Done(Err(message.clone()));
        }
        // What the fake sent before this open was for it: a CONDUYT board reopens between
        // frames, after the frame's events are played here.
        self.serial_opens += 1;
        SerialOpen::Done(Ok(self.serial_opens))
    }

    fn serial_read(&mut self, port: Ticket) -> Vec<SerialEvent> {
        if port == self.serial_opens { std::mem::take(&mut self.serial_heard) } else { Vec::new() }
    }

    fn serial_write(&mut self, _port: Ticket, bytes: &[u8]) -> SerialIo {
        self.call("serialWrite", [Value::array(bytes.iter().map(|b| Value::Num(f64::from(*b))).collect())]);
        SerialIo::Done(self.serial_write_fail.clone().map_or(Ok(()), Err))
    }

    fn serial_close(&mut self, _port: Ticket) {
        self.call("serialClose", []);
    }

    fn serial_ports(&mut self) -> SerialList {
        let list: Vec<Value> = self
            .serial_listed
            .iter()
            .map(|&n| {
                let p = &self.serial_made[n as usize - 1];
                Value::array(vec![
                    Value::Num(n as f64),
                    p.usb.clone().map_or(Value::Null, Value::from),
                    Value::Bool(p.open),
                ])
            })
            .collect();
        self.call("serialPorts", [Value::array(list)]);
        let info = |&n: &u64| SerialPortInfo { port: n, usb: self.listed(n).usb_ids(), open: self.listed(n).open };
        SerialList::Done(self.serial_listed.iter().map(info).collect())
    }

    fn serial_port_usb(&self, port: u64) -> Option<(u16, u16)> {
        self.listed(port).usb_ids()
    }

    fn serial_port_open(&mut self, port: u64, options: &Value) -> SerialIo {
        self.call("serialPortOpen", [Value::Num(port as f64), options.clone()]);
        let fail = self.serial_open_fails.get(&port).or(self.serial_open_fail.as_ref()).cloned();
        let p = self.listed_mut(port);
        if p.open {
            return SerialIo::Done(Err("Failed to execute 'open' on 'SerialPort': The port is already open.".into()));
        }
        if let Some(message) = fail {
            return SerialIo::Done(Err(message));
        }
        p.open = true;
        SerialIo::Done(Ok(()))
    }

    fn serial_port_has_signals(&self, port: u64) -> bool {
        self.listed(port).signals
    }

    fn serial_port_break(&mut self, port: u64, on: bool) -> Result<(), String> {
        assert!(self.listed(port).signals, "a break on a port without setSignals");
        let signals = latch_value::Map::from_iter([("break".to_owned(), Value::Bool(on))]);
        self.call("serialPortSignals", [Value::Num(port as f64), Value::object(signals)]);
        Ok(())
    }

    fn serial_port_write(&mut self, port: u64, bytes: &[u8]) -> SerialIo {
        let bytes = Value::array(bytes.iter().map(|b| Value::Num(f64::from(*b))).collect());
        self.call("serialPortWrite", [Value::Num(port as f64), bytes]);
        if let Some(message) = &self.serial_write_fail {
            return SerialIo::Done(Err(message.clone()));
        }
        if !self.serial_hang {
            return SerialIo::Done(Ok(()));
        }
        let io = self.serial_io.len() as Ticket;
        self.serial_io.push(None);
        self.listed_mut(port).pending.push(io);
        SerialIo::Pending(io)
    }

    fn serial_port_flush(&mut self, port: u64) -> SerialIo {
        self.call("serialPortFlush", [Value::Num(port as f64)]);
        if self.listed(port).pending.is_empty() {
            return SerialIo::Done(Ok(()));
        }
        let io = self.serial_io.len() as Ticket;
        self.serial_io.push(None);
        self.listed_mut(port).closing = Some(io);
        SerialIo::Pending(io)
    }

    fn serial_port_abort(&mut self, port: u64) {
        self.call("serialPortAbort", [Value::Num(port as f64)]);
        let p = self.listed_mut(port);
        let ended: Vec<Ticket> = p.pending.drain(..).chain(p.closing.take()).collect();
        for io in ended {
            self.serial_io[io as usize] = Some(Err("The writer was aborted.".into()));
        }
    }

    fn serial_port_settled(&mut self, io: Ticket) -> Option<Result<(), String>> {
        self.serial_io.get(io as usize).cloned().flatten()
    }

    fn serial_port_close(&mut self, port: u64) -> SerialIo {
        self.call("serialPortClose", [Value::Num(port as f64)]);
        self.listed_mut(port).open = false;
        SerialIo::Done(Ok(()))
    }

    fn kiosk(&self) -> bool {
        self.kiosk
    }
}

/// What the story's chooser picks (`serialPick`): nothing (cancelled), a port of its own (the
/// read-loop nodes'), or a port it lists.
#[derive(Default, Clone, Copy)]
enum SerialPick {
    #[default]
    No,
    Chooser,
    Listed(u64),
}

/// A port the story lists, as the fake keeps it (tests/helpers/fakeSerial.ts).
struct ListedPort {
    /// `"0403:6001"`, as the story wrote it (and the fake logs it).
    usb: Option<String>,
    signals: bool,
    open: bool,
    /// Writes not finished, and the writer's close waiting on them: an abort fails them all.
    pending: Vec<Ticket>,
    closing: Option<Ticket>,
}

impl ListedPort {
    /// `getInfo()`'s ids.
    fn usb_ids(&self) -> Option<(u16, u16)> {
        let (v, p) = self.usb.as_deref()?.split_once(':')?;
        Some((u16::from_str_radix(v, 16).ok()?, u16::from_str_radix(p, 16).ok()?))
    }
}

impl RecordedNet {
    fn listed(&self, port: u64) -> &ListedPort {
        port.checked_sub(1).and_then(|i| self.serial_made.get(i as usize)).unwrap_or_else(|| {
            panic!("story: a chooser's port has no number (list the port in serialPorts), got {port}")
        })
    }

    fn listed_mut(&mut self, port: u64) -> &mut ListedPort {
        port.checked_sub(1).and_then(|i| self.serial_made.get_mut(i as usize)).unwrap_or_else(|| {
            panic!("story: a chooser's port has no number (list the port in serialPorts), got {port}")
        })
    }
}

impl Http for RecordedNet {
    fn request(&mut self, method: &Value, path: &Value, headers: &Value, body: &Value) -> Ticket {
        let n = self.answers.len();
        self.answers.push(None);
        self.log("request", [method.clone(), path.clone(), headers.clone(), body.clone(), Value::Num(n as f64)]);
        n as Ticket
    }
    fn execute_template(&mut self, template: &Value, params: &Value, opts: &Value) -> Ticket {
        let n = self.answers.len();
        self.answers.push(None);
        self.log("template", [template.clone(), params.clone(), opts.clone(), Value::Num(n as f64)]);
        n as Ticket
    }
}

impl AiEndpoint for RecordedNet {
    fn stream(&mut self, messages: &Value, opts: &Value) -> Ticket {
        let n = self.chats.len();
        self.chats.push((Vec::new(), false));
        self.log("chat", [messages.clone(), opts.clone(), Value::Num(n as f64)]);
        n as Ticket
    }

    fn ask(&mut self, image_url: &str, question: &str, opts: &Value) -> Ticket {
        let n = self.chats.len();
        self.chats.push((Vec::new(), false));
        self.log("ask", [image_url.into(), question.into(), opts.clone(), Value::Num(n as f64)]);
        n as Ticket
    }
}

impl Connection for RecordedNet {
    fn protocol(&self) -> &str {
        &self.conns[self.selected].protocol
    }
    fn status(&self) -> Status {
        self.conns[self.selected].status
    }
    fn can_connect(&self) -> bool {
        self.conns[self.selected].can_connect
    }
    fn dial(&mut self) {
        self.log("dial", []);
    }
    fn config(&self) -> Value {
        self.conns[self.selected].config.clone()
    }
    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        Some(self)
    }
    fn http(&mut self) -> Option<&mut dyn Http> {
        Some(self)
    }
    fn socket(&mut self) -> Option<&mut dyn Socket> {
        Some(self)
    }
    fn ai_endpoint(&mut self) -> Option<&mut dyn AiEndpoint> {
        Some(self)
    }
}

impl Socket for RecordedNet {
    fn listen(&mut self) -> Listener {
        Mqtt::listen(self)
    }
    fn send(&mut self, data: &Value) {
        self.log("send", [data.clone()]);
    }
}

impl Mqtt for RecordedNet {
    fn subscribe(&mut self, topic: &Value, qos: &Value) {
        self.log("subscribe", [topic.clone(), qos.clone()]);
    }
    fn unsubscribe(&mut self, topic: &Value) {
        self.log("unsubscribe", [topic.clone()]);
    }
    fn listen(&mut self) -> Listener {
        let n = self.listeners.len();
        self.listeners.push(Listening { conn: self.selected, live: true, kept: Vec::new() });
        self.log("listen", [Value::Num(n as f64)]);
        n as Listener
    }
    fn publish(&mut self, topic: &Value, data: &Value, qos: &Value) -> Ticket {
        let n = self.publishes.len();
        self.publishes.push(None);
        self.log("publish", [topic.clone(), data.clone(), qos.clone(), Value::Num(n as f64)]);
        n as Ticket
    }
}

/// A recorded characteristic: `[uuid, [property, …]]`.
fn uuid_and_properties(c: &Value) -> (String, Vec<String>) {
    let props = match latch_value::object::get(c, "1").into_owned() {
        Value::Array(p) => p.iter().map(latch_value::number::to_js_string).collect(),
        _ => Vec::new(),
    };
    (latch_value::number::to_js_string(&latch_value::object::get(c, "0")), props)
}

/// A uniform's value as the fake logs it, a sampler's its texture or `null`.
fn logged_value(v: &UniformValue) -> Value {
    match v {
        UniformValue::Num(n) => Value::Num(*n),
        UniformValue::Bool(b) => Value::Bool(*b),
        UniformValue::Nums(ns) => Value::array(ns.iter().map(|n| Value::Num(*n)).collect()),
        UniformValue::Texture(t) => {
            t.clone().filter(|t| latch_core::gfx::texture_name(t).is_some()).unwrap_or(Value::Null)
        }
    }
}

/// A uniform as the fake logs it: `[name, type, value]`.
fn logged(u: &Uniform) -> Value {
    Value::array(vec![u.name.as_str().into(), u.ty.into(), logged_value(&u.value)])
}

impl RecordedNet {
    fn flow_date(&self) -> f64 {
        f64::from_bits(self.flow_date_bits.load(std::sync::atomic::Ordering::Relaxed))
    }

    /// Stop, before the frame: the clock what it set going read (`stopDateNow`), for the
    /// recorder's takes finishing then.
    pub fn stop_dates(&mut self, frame: &J) {
        let before = frame["net"]["before"].as_array().map(Vec::as_slice).unwrap_or_default();
        for e in before {
            // A WAV take made before the Stop (Record Audio's), then what Stop set going.
            if let Some(reads) = e.get("pcmDates").or_else(|| e.get("stopDateNow")).and_then(J::as_array) {
                self.recorder.dates.extend(reads.iter().map(|t| t.as_f64().expect("a reading")));
            }
        }
    }

    /// What was done to `canvas` since it was last taken (fakeCanvas's `takeOps`).
    fn take_canvas_log(&mut self, canvas: CanvasId) -> Value {
        let c = self.canvases.get_mut(&canvas).expect("a canvas made here");
        Value::array(std::mem::take(&mut c.log))
    }
}

fn obj(pairs: Vec<(&str, Value)>) -> Value {
    Value::object(pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}

/// The renderer, as tests/helpers/fakeGfx.ts keeps it: each compile and render answered as
/// recorded (a failure, a lost context), the targets, time and `iFrame` kept here.
impl Gfx for RecordedNet {
    fn set_time(&mut self, t: f64) {
        self.gfx.time = t;
        self.clicked = self.pointer_frame.begin(self.pointer.presses, t);
    }

    fn compile_shader(
        &mut self,
        code: &str,
        vertex: Option<&str>,
        shadertoy: bool,
        defs: &[UniformDef],
    ) -> Result<Shader, String> {
        let hash = latch_gfx::presets::source_hash(code);
        // What else it was given, as the fake logs it.
        let given = obj(vec![
            ("vertex", vertex.map_or(Value::Null, |v| latch_gfx::presets::source_hash(v).into())),
            ("shadertoy", Value::Bool(shadertoy)),
            (
                "defs",
                Value::array(
                    defs.iter()
                        .map(|d| {
                            let count = d.count.map_or(Value::Undefined, Value::Num);
                            Value::array(vec![d.name.as_str().into(), d.ty.as_str().into(), d.default.clone(), count])
                        })
                        .collect(),
                ),
            ),
        ]);
        let recorded = self.gfx_expected.front().filter(|c| c[0] == "gfxCompile").cloned();
        let error = match recorded {
            Some(c) => {
                self.gfx_expected.pop_front();
                c[2].as_str().map(str::to_owned)
            }
            None => None,
        };
        let logged_error = error.clone().map_or(Value::Null, Value::from);
        self.calls.push(Value::array(vec!["gfxCompile".into(), hash.into(), logged_error, given]));
        self.shaders += 1;
        match error {
            Some(e) => Err(e),
            None => Ok(Shader(self.shaders)),
        }
    }

    fn render(
        &mut self,
        shader: Shader,
        uniforms: &[Uniform],
        id: &str,
        width: Option<f64>,
        height: Option<f64>,
    ) -> Option<Value> {
        let gfx = &self.gfx;
        let (w, h) = render_size(width, height, self.effects.u_texture_size(shader, |t| gfx.size(t)));
        let recorded = self.gfx_expected.front().filter(|c| c[0] == "gfxRender").cloned();
        if recorded.is_some() {
            self.gfx_expected.pop_front();
        }
        // An effect material: its uniforms as they stand, the built-ins it declares set first.
        if self.effects.uniforms(shader).is_some() {
            let material = |e: &Effects| {
                Value::object(
                    e.uniforms(shader).unwrap().iter().map(|u| (u.name.clone(), logged_value(&u.value))).collect(),
                )
            };
            if recorded.is_some_and(|c| c[3].is_null()) {
                let details =
                    obj(vec![("w", Value::Num(w)), ("h", Value::Num(h)), ("material", material(&self.effects))]);
                self.calls.push(Value::array(vec!["gfxRender".into(), id.into(), details, Value::Null]));
                return None;
            }
            let (texture, _) = self.gfx.target(id, w, h);
            let mouse = shadertoy_mouse(&self.pointer, self.clicked, w, h);
            self.effects.set_builtins(shader, self.gfx.time, self.gfx.frame, w, h, mouse);
            let details = obj(vec![("w", Value::Num(w)), ("h", Value::Num(h)), ("material", material(&self.effects))]);
            self.calls.push(Value::array(vec!["gfxRender".into(), id.into(), details, texture.clone()]));
            self.gfx.frame += 1.0;
            return Some(texture);
        }
        let uniforms = Value::array(uniforms.iter().map(logged).collect());
        // A lost context: the fake answered null.
        if recorded.is_some_and(|c| c[3].is_null()) {
            let details = obj(vec![("w", Value::Num(w)), ("h", Value::Num(h)), ("uniforms", uniforms)]);
            self.calls.push(Value::array(vec!["gfxRender".into(), id.into(), details, Value::Null]));
            return None;
        }
        let (texture, _) = self.gfx.target(id, w, h);
        let mouse = Value::array(shadertoy_mouse(&self.pointer, self.clicked, w, h).map(Value::Num).to_vec());
        let details = obj(vec![
            ("w", Value::Num(w)),
            ("h", Value::Num(h)),
            ("time", Value::Num(self.gfx.time)),
            ("frame", Value::Num(self.gfx.frame)),
            ("mouse", mouse),
            ("uniforms", uniforms),
        ]);
        self.calls.push(Value::array(vec!["gfxRender".into(), id.into(), details, texture.clone()]));
        self.gfx.frame += 1.0;
        Some(texture)
    }

    fn texture_size(&self, v: &Value) -> Option<(f64, f64)> {
        self.gfx.size(v)
    }

    fn texture_video(&self, v: &Value) -> Option<Value> {
        self.gfx.video_of(v)
    }

    fn effect_canvases(&mut self) -> Option<&mut latch_core::gfx::EffectCanvases> {
        Some(&mut self.gfx.effect_canvases)
    }

    fn canvas_new(&mut self, owner: &str) -> Option<CanvasId> {
        self.canvases_made += 1;
        let id = CanvasId(self.canvases_made);
        let canvas = FakeCanvas {
            owner: owner.to_owned(),
            texture: None,
            log: Vec::new(),
            font: DEFAULT_FONT.to_owned(),
            saved: Vec::new(),
        };
        self.canvases.insert(id, canvas);
        Some(id)
    }

    /// A module's canvas (Mouth Voice's probe), made once a recording's file: its sizing logged
    /// as fakeCanvas logs `canvas.width = w; canvas.height = h`, only where the file hadn't made it
    /// yet.
    fn canvas_module(&mut self, key: &str, width: f64, height: f64) -> Option<CanvasId> {
        if let Some(&id) = self.module_canvases.get(key) {
            return Some(id);
        }
        let id = self.canvas_new(key)?;
        if self.modules_made.insert(key.to_owned()) {
            let c = self.canvases.get_mut(&id).expect("just made");
            for (side, v) in [("width", width), ("height", height)] {
                c.log.push(Value::array(vec![side.into(), Value::Num(v)]));
            }
        }
        self.module_canvases.insert(key.to_owned(), id);
        Some(id)
    }

    /// A module's canvas sized before each use (the AI nodes' scratch canvas): made once a case.
    /// The app's lives for the page, so what was done to it and not read yet waits for a later
    /// case's read; no story leaves any.
    fn canvas_shared(&mut self, key: &str) -> Option<CanvasId> {
        if let Some(&id) = self.module_canvases.get(key) {
            return Some(id);
        }
        let id = self.canvas_new(key)?;
        self.module_canvases.insert(key.to_owned(), id);
        Some(id)
    }

    /// fakeCanvas's `OffscreenCanvas`: made at its size, which it doesn't log.
    fn canvas_new_sized(&mut self, owner: &str, _width: f64, _height: f64) -> Option<CanvasId> {
        self.canvas_new(owner)
    }

    fn canvas_draw(&mut self, canvas: CanvasId, ops: &[Op]) {
        let c = self.canvases.get_mut(&canvas).expect("a canvas made here");
        for op in ops {
            c.apply(op);
        }
    }

    /// A script canvas drawn into another as fakeGfx logs it (`gfxCanvasDrawn`): what was done to
    /// it since it was last taken, if anything.
    fn canvas_drawn(&mut self, canvas: CanvasId, handle: &Value, width: u32, height: u32) {
        let c = self.canvases.get_mut(&canvas).expect("a canvas made here");
        if c.log.is_empty() {
            return;
        }
        let ops = Value::array(std::mem::take(&mut c.log));
        let details =
            obj(vec![("w", Value::Num(f64::from(width))), ("h", Value::Num(f64::from(height))), ("ops", ops)]);
        self.calls.push(Value::array(vec!["gfxCanvasDrawn".into(), handle.clone(), details]));
    }

    fn canvas_measure(&mut self, canvas: CanvasId, text: &str) -> f64 {
        self.canvases[&canvas].measure(text)
    }

    /// An upload as fakeGfx logs it (`gfxCanvas`): the texture, the size, what was done since.
    fn canvas_publish(&mut self, canvas: CanvasId, width: u32, height: u32) -> Option<Value> {
        let c = self.canvases.get_mut(&canvas).expect("a canvas made here");
        let (w, h) = (f64::from(width), f64::from(height));
        let texture = match &c.texture {
            Some(t) => {
                self.gfx.canvas_resized(t, w, h);
                t.clone()
            }
            None => c.texture.insert(self.gfx.canvas(&c.owner, w, h)).clone(),
        };
        let ops = Value::array(std::mem::take(&mut c.log));
        let details = obj(vec![("w", Value::Num(w)), ("h", Value::Num(h)), ("ops", ops)]);
        self.calls.push(Value::array(vec!["gfxCanvas".into(), texture.clone(), details]));
        Some(texture)
    }

    fn canvas_republish(&mut self, canvas: CanvasId, width: u32, height: u32) -> Option<Value> {
        let c = self.canvases.get_mut(&canvas).expect("a canvas made here");
        if let Some(t) = c.texture.take() {
            self.gfx.canvas_freed(&t);
        }
        self.canvas_publish(canvas, width, height)
    }

    /// fakeCanvas's `textureImages`: a canvas's texture draws as itself; a render's, or a story's,
    /// is no picture. (A camera's texture would draw its `<video>`, a picture's its `<img>`: no
    /// story gives a Video Send one.)
    fn texture_image(&mut self, texture: &Value) -> Option<Value> {
        self.canvases.values().find_map(|c| c.texture.as_ref().filter(|t| *t == texture).cloned())
    }

    fn canvas_free(&mut self, canvas: CanvasId) {
        if let Some(t) = self.canvases.remove(&canvas).and_then(|c| c.texture) {
            self.gfx.canvas_freed(&t);
        }
    }

    /// fakeCanvas's tagged `ImageData`'s pixels: noise seeded by the texture and the size.
    fn texture_pixels(&mut self, texture: &Value, width: u32, height: u32) -> Option<ImageData> {
        let Value::Opaque(h) = texture else { return None };
        let name = h.strip_prefix("handle:").unwrap_or(h);
        let rgba = read_noise(&format!("{name}@{width}x{height}"), (width * height * 4) as usize);
        Some(ImageData { id: 0, width, height, rgba: rgba.into() })
    }

    /// As fakeGfx logs it (`gfxDataTexture`): the texture, its size and its pixels' hash.
    fn data_texture(&mut self, owner: &str, width: u32, height: u32, rgba: &[u8]) -> Option<Value> {
        if self.gfx_expected.front().is_some_and(|c| c[0] == "gfxDataTexture") {
            self.gfx_expected.pop_front();
        }
        let (w, h) = (f64::from(width), f64::from(height));
        let texture = self.gfx.data(owner, w, h);
        let details = obj(vec![
            ("w", Value::Num(w)),
            ("h", Value::Num(h)),
            ("pixels", latch_gfx::presets::bytes_hash(rgba).into()),
        ]);
        self.calls.push(Value::array(vec!["gfxDataTexture".into(), texture.clone(), details]));
        Some(texture)
    }

    /// As fakeGfx logs it (`gfxDispose`).
    fn data_texture_free(&mut self, texture: &Value) {
        if self.gfx_expected.front().is_some_and(|c| c[0] == "gfxDispose") {
            self.gfx_expected.pop_front();
        }
        self.gfx.data_freed(texture);
        self.calls.push(Value::array(vec!["gfxDispose".into(), texture.clone()]));
    }

    /// As fakeGfx logs it (`gfxImage`): the texture, its size, and the picture it came from.
    fn image_texture(&mut self, owner: &str, picture: &Picture) -> Option<Value> {
        if self.gfx_expected.front().is_some_and(|c| c[0] == "gfxImage") {
            self.gfx_expected.pop_front();
        }
        let (w, h) = (f64::from(picture.width), f64::from(picture.height));
        let texture = self.gfx.image(owner, w, h);
        let details =
            obj(vec![("w", Value::Num(w)), ("h", Value::Num(h)), ("image", format!("image#{}", picture.n).into())]);
        self.calls.push(Value::array(vec!["gfxImage".into(), texture.clone(), details]));
        Some(texture)
    }

    /// As fakeGfx logs it (`gfxDispose`).
    fn image_texture_free(&mut self, texture: &Value) {
        self.data_texture_free(texture);
    }

    /// As fakeGfx logs it (`gfxVideo`): the texture, its size, and the `<video>` it came from.
    fn video_texture(&mut self, owner: &str, texture: Option<&Value>, camera: &Camera) -> Option<Value> {
        if self.gfx_expected.front().is_some_and(|c| c[0] == "gfxVideo") {
            self.gfx_expected.pop_front();
        }
        let (w, h) = (f64::from(camera.width), f64::from(camera.height));
        let texture = match texture {
            Some(t) => {
                self.gfx.canvas_resized(t, w, h);
                self.gfx.video_uploaded(t, camera.video());
                t.clone()
            }
            None => self.gfx.video(owner, w, h, camera.video()),
        };
        let details =
            obj(vec![("w", Value::Num(w)), ("h", Value::Num(h)), ("video", format!("video#{}", camera.n).into())]);
        self.calls.push(Value::array(vec!["gfxVideo".into(), texture.clone(), details]));
        Some(texture)
    }

    fn video_texture_free(&mut self, texture: &Value) {
        self.gfx.canvas_freed(texture);
    }

    /// A read as fakeGfx logs it (`gfxCanvasRead`): its number, what was done since the canvas was
    /// last taken, and the rectangle or the refusal; noise seeded by the number (`canvasRead`).
    fn canvas_read(&mut self, canvas: CanvasId, rect: Result<[i64; 4], &str>) -> Option<ImageData> {
        let c = self.canvases.get_mut(&canvas).expect("a canvas made here");
        self.canvas_reads += 1;
        let n = self.canvas_reads;
        let ops = Value::array(std::mem::take(&mut c.log));
        let logged = match rect {
            Ok(r) => Value::array(r.iter().map(|&x| Value::Num(x as f64)).collect()),
            Err(e) => e.into(),
        };
        self.calls.push(Value::array(vec!["gfxCanvasRead".into(), Value::Num(n as f64), ops, logged]));
        let r = rect.ok()?;
        let (w, h) = (r[2] as u32, r[3] as u32);
        Some(ImageData {
            id: n,
            width: w,
            height: h,
            rgba: read_noise(&format!("canvas#{n}"), (w * h * 4) as usize).into(),
        })
    }

    /// A read of the whole canvas, named as fakeCanvas names it: the PNG's bytes aren't recorded.
    fn canvas_data_url(&mut self, canvas: CanvasId, width: u32, height: u32) -> Option<String> {
        let read = self.canvas_read(canvas, Ok([0, 0, i64::from(width), i64::from(height)]))?;
        Some(format!("data:image/png;base64,canvas-read-{}", read.id))
    }

    fn canvas_jpeg_url(&mut self, canvas: CanvasId, width: u32, height: u32, _quality: f64) -> Option<String> {
        let read = self.canvas_read(canvas, Ok([0, 0, i64::from(width), i64::from(height)]))?;
        Some(format!("data:image/jpeg;base64,canvas-read-{}", read.id))
    }

    fn texture_version(&self, v: &Value) -> f64 {
        self.gfx.version(v)
    }

    fn is_render_target(&self, v: &Value) -> bool {
        self.gfx.is_render_target(v)
    }

    fn gc_render_targets(&mut self, owned: &dyn Fn(&str) -> bool) {
        for id in self.gfx.gc(owned) {
            self.calls.push(Value::array(vec!["gfxFree".into(), id.into()]));
        }
    }

    fn delete_render_target(&mut self, id: &str) {
        self.calls.push(Value::array(vec!["gfxDelete".into(), id.into()]));
        self.gfx.delete(id);
    }

    fn render_target(&self, id: &str, width: f64, height: f64) -> Option<Value> {
        self.gfx.existing(id, width, height)
    }

    fn reader(&mut self, width: u32, height: u32) -> Reader {
        self.readers.push(ReplayReader { w: width, h: height, started: 0, flight: None });
        let id = self.readers.len() as u64;
        let call = vec!["gfxReader".into(), Value::Num(id as f64), Value::Num(width.into()), Value::Num(height.into())];
        self.calls.push(Value::array(call));
        Reader(id)
    }

    fn reader_read(&mut self, reader: Reader, target: &Value) {
        self.calls.push(Value::array(vec!["gfxRead".into(), Value::Num(reader.0 as f64), target.clone()]));
        let r = &mut self.readers[reader.0 as usize - 1];
        if r.flight.is_none() {
            r.started += 1;
            let seed = format!("{}#{}", texture_name(target).unwrap_or("undefined"), r.started);
            r.flight = Some(read_noise(&seed, (r.w * r.h * 4) as usize));
        }
    }

    /// What landed: the recorded answer when there is one (a story's timing and pixels are facts
    /// of the recording), else the read in flight, at once (the fake's default, as in the flows).
    fn reader_poll(&mut self, reader: Reader) -> Option<Vec<u8>> {
        let r = &mut self.readers[reader.0 as usize - 1];
        let landed = match self.gfx_expected.front().filter(|c| c[0] == "gfxPoll").cloned() {
            Some(c) => {
                self.gfx_expected.pop_front();
                match decode(&c[2]).expect("a recorded poll") {
                    Value::Bytes(b) => {
                        r.flight = None;
                        Some(b.to_vec())
                    }
                    _ => None,
                }
            }
            None => r.flight.take(),
        };
        let logged = landed.clone().map_or(Value::Null, |b| Value::Bytes(std::sync::Arc::new(b)));
        self.calls.push(Value::array(vec!["gfxPoll".into(), Value::Num(reader.0 as f64), logged]));
        landed
    }

    /// A 3D draw as tests/helpers/fakeThree.ts logs it (`threeRender`): the texture it made
    /// (`three-<n>`, numbered by draws in the case), the renderer's state, and the scene and camera
    /// described afresh; then its depth's picture, when it wants one (`threeDepth`).
    fn three_render(&mut self, d: &ThreeDraw<'_>) -> Option<(Value, Option<Value>)> {
        self.three_draws += 1;
        let n = self.three_draws;
        let texture = Value::Opaque(format!("handle:texture#three-{n}"));
        let mut ids = Ids::default();
        let mut m = Map::new();
        m.insert("target".into(), Value::Null);
        m.insert("size".into(), Value::array(d.size.to_vec()));
        m.insert("toneMapping".into(), Value::Num(d.tone_mapping));
        m.insert("exposure".into(), Value::Num(d.exposure));
        m.insert("shadows".into(), Value::array(vec![Value::Bool(true), Value::Num(1.0)]));
        m.insert("colorSpace".into(), Value::Str("srgb".into()));
        m.insert("scene".into(), d.three.describe(d.scene, &mut ids, &mut HashSet::new()));
        m.insert("camera".into(), d.three.describe(d.camera, &mut ids, &mut HashSet::new()));
        if let Some(e) = &d.effects {
            let nums = |xs: &[f64]| Value::array(xs.iter().map(|x| Value::Num(*x)).collect());
            let mut fx = Map::new();
            fx.insert("plan".into(), Value::array(e.plan().into_iter().map(Value::from).collect()));
            fx.insert("size".into(), Value::array(e.size.to_vec()));
            if let Some(a) = &e.ao {
                fx.insert("ao".into(), nums(a));
            }
            if let Some(a) = &e.dof {
                fx.insert("dof".into(), nums(a));
            }
            if let Some(a) = &e.bloom {
                fx.insert("bloom".into(), nums(a));
            }
            if let Some(v) = e.vignette {
                fx.insert("vignette".into(), Value::Num(v));
            }
            m.insert("effects".into(), Value::object(fx));
        }
        self.calls.push(Value::array(vec!["threeRender".into(), texture.clone(), Value::object(m)]));
        // Sized as fakeThree.ts's `named`.
        let [w, h] = [latch_value::number::to_number(&d.size[0]), latch_value::number::to_number(&d.size[1])];
        self.gfx.outside(&format!("three-{n}"), w, h);
        let depth = d.depth.map(|range| {
            self.gfx.outside(&format!("three-{n}-depth"), w, h);
            let depth = Value::Opaque(format!("handle:texture#three-{n}-depth"));
            let mut m = Map::new();
            m.insert("size".into(), Value::array(d.size.to_vec()));
            m.insert("range".into(), Value::Num(range));
            self.calls.push(Value::array(vec!["threeDepth".into(), depth.clone(), Value::object(m)]));
            depth
        });
        Some((texture, depth))
    }

    /// A PMREM as fakeThree.ts logs it (`threeEnv`): numbered from 1 in the case, with what it's
    /// made from, its size and, for a scene, its blur and planes.
    fn three_environment(&mut self, env: &ThreeEnv) -> u64 {
        self.three_envs += 1;
        let mut from = Map::new();
        match &env.from {
            EnvFrom::Room => {
                from.insert("room".into(), Value::Bool(true));
            }
            EnvFrom::Sky { uniforms, scale } => {
                let mut sky = Map::new();
                sky.insert(
                    "uniforms".into(),
                    Value::object(uniforms.iter().map(|(k, v)| ((*k).to_owned(), v.clone())).collect()),
                );
                sky.insert("scale".into(), Value::array(scale.iter().map(|x| Value::Num(*x)).collect()));
                from.insert("sky".into(), Value::object(sky));
            }
            EnvFrom::Equirect(m) => {
                from.insert("equirect".into(), Value::Num(*m as f64));
            }
        }
        let mut m = Map::new();
        m.insert("from".into(), Value::object(from));
        m.insert("size".into(), Value::Num(env.size));
        if let Some([sigma, near, far]) = env.planes {
            m.insert("sigma".into(), Value::Num(sigma));
            m.insert("near".into(), Value::Num(near));
            m.insert("far".into(), Value::Num(far));
        }
        self.calls.push(Value::array(vec!["threeEnv".into(), Value::Num(self.three_envs as f64), Value::object(m)]));
        self.three_envs
    }

    fn three_environment_free(&mut self, env: u64) {
        self.calls.push(Value::array(vec!["threeEnvFree".into(), Value::Num(env as f64)]));
    }

    fn three_hdr_load(&mut self, url: &str) -> u64 {
        let m = self.hdr_loads.len();
        self.hdr_loads.push((None, false));
        self.calls.push(Value::array(vec!["hdrLoad".into(), Value::Str(url.into()), Value::Num(m as f64)]));
        m as u64
    }

    fn three_hdr_loaded(&mut self, load: u64) -> Option<Result<[f64; 2], String>> {
        self.hdr_loads[load as usize].0.clone()
    }

    fn three_hdr_free(&mut self, load: u64) {
        self.calls.push(Value::array(vec!["hdrFree".into(), Value::Num(load as f64)]));
    }

    /// Landed already: disposed now; on its way: disposed as it lands.
    fn three_hdr_forget(&mut self, load: u64) {
        match &self.hdr_loads[load as usize].0 {
            Some(Ok(_)) => self.three_hdr_free(load),
            Some(Err(_)) => {}
            None => self.hdr_loads[load as usize].1 = true,
        }
    }

    fn reader_free(&mut self, reader: Reader) {
        self.readers[reader.0 as usize - 1].flight = None;
        self.calls.push(Value::array(vec!["gfxReaderFree".into(), Value::Num(reader.0 as f64)]));
    }

    fn effect(&mut self, key: &str, code: &str) -> Result<Shader, String> {
        if let Some(s) = self.effects.get(key) {
            return Ok(s);
        }
        let hash = latch_gfx::presets::source_hash(code);
        let recorded = self.gfx_expected.front().filter(|c| c[0] == "gfxEffect").cloned();
        let error = recorded.and_then(|c| {
            self.gfx_expected.pop_front();
            c[3].as_str().map(str::to_owned)
        });
        let logged_error = error.clone().map_or(Value::Null, Value::from);
        self.calls.push(Value::array(vec!["gfxEffect".into(), key.into(), hash.into(), logged_error]));
        if let Some(e) = error {
            return Err(e);
        }
        self.shaders += 1;
        let s = Shader(self.shaders);
        self.effects.insert(key, s, Effects::parse(code));
        Ok(s)
    }

    fn set_uniform(&mut self, shader: Shader, name: &str, v: &[Value]) -> Result<(), String> {
        self.effects.set(shader, name, v)
    }
}

/// Bytes as the fake logs them: an array of numbers.
fn byte_array(bytes: &[u8]) -> Value {
    Value::array(bytes.iter().map(|&b| Value::Num(f64::from(b))).collect())
}
