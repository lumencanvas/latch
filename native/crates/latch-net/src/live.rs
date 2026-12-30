//! Real connections for a host (`latch run --connections`): what the app's connections store and
//! adapters do (services/connections/adapters/MqttAdapter.ts, HttpAdapter.ts), behind [`Net`].
//! MQTT over TCP (`transport: "mqtt"`) or WebSocket (`"ws"`, the app's default), HTTP
//! connections (base URL, headers, templates), WebSocket connections (`ws://`) and AI Endpoints
//! (their chat run by the host's [`ChatHost`], over [`UreqPost`](crate::live_chat::UreqPost)), so
//! one connections file serves the browser and the binary alike. Direct fetches (HTTP Request with a full URL) and nodes' own sockets (OSC's
//! `new WebSocket(url)`) need no connection.
//!
//! Each connection, once dialled, runs its client on a thread of its own. The thread files what
//! arrives (messages, for each listener; publishes settling; status) where the node takes it at
//! the start of its next frame, which is when the TypeScript node would first see it too.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use crate::chat::host::{ChatConnection, ChatHost, NoChat};
use crate::http_conn;
use latch_core::model_file::{ModelFile, ModelFormat, ModelReader};
use latch_core::net::{
    AiEndpoint, ChatStep, Connection, FILE_GONE, Fetched, Http, Listener, Message, Mqtt, Net, NoNet, PickedFile,
    Picture, PictureLoad, Request, Settled, Socket, SocketEvent, Status, StoreRead, Ticket,
};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Value, json};
use rumqttc::{Client, Event, MqttOptions, Outgoing, Packet, QoS, TlsConfiguration, Transport};
use serde_json::Value as J;
use std::sync::mpsc;

/// One MQTT connection's settings: the app's `MqttConnectionConfig`, with its defaults.
#[derive(Debug, Clone, PartialEq)]
pub struct MqttConfig {
    pub id: String,
    pub transport: String,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub client_id: String,
    pub username: String,
    pub password: String,
    pub keep_alive_s: u64,
    pub clean_session: bool,
    pub reconnect_delay_ms: u64,
}

impl MqttConfig {
    /// A config as the app saves it (`defaultConfig` fills what's missing).
    pub fn from_json(j: &J) -> Result<MqttConfig, String> {
        let id = j["id"].as_str().filter(|s| !s.is_empty()).ok_or("a connection needs an id")?.to_owned();
        let text = |k: &str, d: &str| j[k].as_str().unwrap_or(d).to_owned();
        let num = |k: &str, d: u64| j[k].as_u64().unwrap_or(d);
        let port = num("port", 8083);
        Ok(MqttConfig {
            transport: text("transport", "ws"),
            host: text("host", "localhost"),
            port: u16::try_from(port).map_err(|_| format!("{id}: port {port}"))?,
            path: text("path", "/mqtt"),
            client_id: text("clientId", ""),
            username: text("username", ""),
            password: text("password", ""),
            keep_alive_s: num("keepAlive", 60),
            clean_session: j["cleanSession"].as_bool().unwrap_or(true),
            reconnect_delay_ms: num("reconnectDelay", 5000),
            id,
        })
    }

    fn options(&self) -> Result<MqttOptions, String> {
        let client_id = if self.client_id.is_empty() {
            format!("latch_{:08x}", std::process::id() ^ (self.id.len() as u32).rotate_left(16))
        } else {
            self.client_id.clone()
        };
        let path = if self.path.starts_with('/') { self.path.clone() } else { format!("/{}", self.path) };
        let mut o = match self.transport.as_str() {
            "mqtt" => MqttOptions::new(client_id, &self.host, self.port),
            "mqtts" => {
                let mut o = MqttOptions::new(client_id, &self.host, self.port);
                o.set_transport(Transport::tls_with_config(TlsConfiguration::Rustls(tls()?)));
                o
            }
            "ws" => {
                let mut o = MqttOptions::new(client_id, format!("ws://{}:{}{path}", self.host, self.port), self.port);
                o.set_transport(Transport::Ws);
                o
            }
            "wss" => {
                let mut o = MqttOptions::new(client_id, format!("wss://{}:{}{path}", self.host, self.port), self.port);
                o.set_transport(Transport::wss_with_config(TlsConfiguration::Rustls(tls()?)));
                o
            }
            other => return Err(format!("{}: transport {other} isn't one of mqtt, mqtts, ws, wss", self.id)),
        };
        o.set_keep_alive(Duration::from_secs(self.keep_alive_s.max(5)));
        o.set_clean_session(self.clean_session);
        if !self.username.is_empty() {
            o.set_credentials(&self.username, &self.password);
        }
        Ok(o)
    }
}

/// One HTTP connection: the app's `HttpConnectionConfig` as saved, which `http_conn` reads as the
/// adapter does (its fields are read when used, not checked up front).
#[derive(Debug, Clone, PartialEq)]
pub struct HttpConfig {
    pub id: String,
    pub config: Value,
}

/// One WebSocket connection: the app's `WebSocketConnectionConfig`, with its defaults.
#[derive(Debug, Clone, PartialEq)]
pub struct WsConfig {
    pub id: String,
    pub url: String,
    pub protocols: Vec<String>,
    pub auto_reconnect: bool,
    pub reconnect_delay_ms: u64,
}

impl WsConfig {
    pub fn from_json(j: &J) -> Result<WsConfig, String> {
        let id = j["id"].as_str().filter(|s| !s.is_empty()).ok_or("a connection needs an id")?.to_owned();
        let protocols = match &j["protocols"] {
            J::Array(items) => items.iter().filter_map(|p| p.as_str().map(str::to_owned)).collect(),
            _ => Vec::new(),
        };
        Ok(WsConfig {
            url: j["url"].as_str().unwrap_or("ws://localhost:8080").to_owned(),
            protocols,
            auto_reconnect: j["autoReconnect"].as_bool().unwrap_or(true),
            reconnect_delay_ms: j["reconnectDelay"].as_u64().unwrap_or(5000),
            id,
        })
    }
}

/// A connection the host can run.
#[derive(Debug, Clone, PartialEq)]
pub enum LiveConfig {
    Mqtt(MqttConfig),
    Http(HttpConfig),
    WebSocket(WsConfig),
    /// CLASP: the nodes make their own client from it (`latch_net::clasp`); the host only lists it.
    Clasp {
        id: String,
        config: Value,
    },
    /// An AI Endpoint: its config as the app has it (api, baseUrl, model, apiKey).
    AiEndpoint {
        id: String,
        config: Value,
    },
}

impl LiveConfig {
    pub fn id(&self) -> &str {
        match self {
            LiveConfig::Mqtt(c) => &c.id,
            LiveConfig::Http(c) => &c.id,
            LiveConfig::WebSocket(c) => &c.id,
            LiveConfig::Clasp { id, .. } | LiveConfig::AiEndpoint { id, .. } => id,
        }
    }
}

/// Read a connections file: a list of the app's connection configs, or `{ "connections": [...] }`.
/// MQTT, HTTP, WebSocket, CLASP and AI Endpoint ones are kept; the rest are named in the second
/// list.
pub fn read_connections(text: &str) -> Result<(Vec<LiveConfig>, Vec<String>), String> {
    let doc: J = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let list = doc.get("connections").unwrap_or(&doc).as_array().ok_or("expected a list of connections")?;
    let mut kept = Vec::new();
    let mut skipped = Vec::new();
    for c in list {
        match c["protocol"].as_str() {
            Some("mqtt") => kept.push(LiveConfig::Mqtt(MqttConfig::from_json(c)?)),
            Some("websocket") => kept.push(LiveConfig::WebSocket(WsConfig::from_json(c)?)),
            Some(p @ ("http" | "clasp" | "ai-endpoint")) => {
                let id = c["id"].as_str().filter(|s| !s.is_empty()).ok_or("a connection needs an id")?.to_owned();
                let config = json::parse(&c.to_string()).map_err(|e| format!("{id}: {e}"))?;
                kept.push(match p {
                    "http" => LiveConfig::Http(HttpConfig { id, config }),
                    "clasp" => LiveConfig::Clasp { id, config },
                    _ => LiveConfig::AiEndpoint { id, config },
                });
            }
            other => skipped.push(format!("{} ({})", c["id"].as_str().unwrap_or("?"), other.unwrap_or("no protocol"))),
        }
    }
    Ok((kept, skipped))
}

/// What a connection's thread and the nodes share.
#[derive(Default)]
struct Filed {
    status: Option<Status>,
    /// Each live listener's messages, until taken.
    listening: HashMap<Listener, Vec<Message>>,
    /// Topics to subscribe on each connect, as the adapter keeps them.
    subscriptions: Vec<(String, QoS)>,
    /// Publishes handed to the client, waiting for their packet id, in order.
    queued: VecDeque<(Ticket, QoS)>,
    /// QoS 1 and 2 publishes waiting for the broker, by packet id.
    acking: HashMap<u16, Ticket>,
    settled: HashMap<Ticket, Settled>,
}

struct LiveConn {
    config: LiveConfig,
    filed: Arc<Mutex<Filed>>,
    client: Option<Client>,
    thread: Option<JoinHandle<()>>,
    stop: Arc<AtomicBool>,
    /// A WebSocket connection's way to its thread: what the nodes send.
    outgoing: Option<mpsc::Sender<String>>,
    /// An AI Endpoint's chat, made at its first reply.
    chat: Option<Box<dyn ChatConnection>>,
}

fn lock(filed: &Mutex<Filed>) -> MutexGuard<'_, Filed> {
    filed.lock().unwrap_or_else(|e| e.into_inner())
}

impl LiveConn {
    fn status(&self) -> Status {
        lock(&self.filed).status.unwrap_or(Status::Disconnected)
    }
}

/// Where a request's thread files how it ended, for the node to take once.
type Slot<T> = Arc<Mutex<Option<T>>>;

/// A picture decoded (its size and RGBA rows, top first), or not.
type Decoded = Result<(u32, u32, Vec<u8>), ()>;

/// A host's real connections.
pub struct LiveNet {
    conns: Vec<LiveConn>,
    current: HashMap<String, usize>,
    /// Each listener's connection.
    listeners: Vec<usize>,
    /// Each unsettled publish's connection.
    tickets: Tickets<usize>,
    seq: Arc<AtomicU64>,
    /// Each fetch's end, filed by its thread; forgotten once taken or cancelled.
    fetches: Tickets<Slot<Fetched>>,
    /// Nodes' own sockets, until they close.
    own_sockets: Tickets<OwnSocket>,
    /// Each request through an HTTP connection: how it ended, filed by its thread; forgotten once
    /// taken.
    answers: Tickets<Slot<Result<Value, String>>>,
    selected: usize,
    midi: crate::live_midi::LiveMidi,
    serial: crate::live_serial::LiveSerial,
    #[cfg(feature = "ble")]
    ble: crate::live_ble::LiveBle,
    #[cfg(feature = "gamepad")]
    gamepads: crate::live_gamepad::LiveGamepads,
    #[cfg(feature = "hid")]
    decks: crate::live_hid::LiveHid,
    #[cfg(feature = "camera")]
    cameras: crate::live_camera::Cameras,
    #[cfg(feature = "screen")]
    screens: crate::live_screen::Screens,
    geo: crate::live_geo::Geo,
    /// Each node's hold of the display.
    awake: Vec<crate::awake::Awake>,
    /// The Emulator nodes' surfaces, and each one's stream number (its picture's `video#<n>`).
    emulators: Option<Box<dyn latch_core::host::EmulatorHost>>,
    emulator_streams: HashMap<String, u32>,
    #[cfg(feature = "speech")]
    speech: crate::live_speech::Speech,
    /// What makes voices as samples, if the host gave one (`latch-host-voice`), and the nodes' own.
    voice_host: Option<Box<dyn latch_core::host::VoiceHost>>,
    #[cfg(feature = "audio")]
    voices: crate::live_voice::Voices,
    #[cfg(feature = "audio")]
    audio: crate::live_audio::Audio,
    /// Work gone nodes left going (a Bluetooth chain), run on between frames.
    lingering: Vec<latch_core::net::Lingering>,
    /// The shader renderer, if the host gave one.
    gfx: Option<Box<dyn latch_core::gfx::Gfx>>,
    /// The windows' shared state (pointers, keys, open Output Windows), if the host has windows.
    windows: Option<latch_core::window_host::SharedWindowHost>,
    /// What runs AI Endpoints' chats, if the host gave one (none: their replies fail).
    chat_host: Option<Arc<dyn ChatHost>>,
    /// What reads OBJ, FBX and USD models, if the host gave one (none: they fail), and the reads
    /// under way, each on a thread.
    model_reader: Option<Arc<dyn ModelReader>>,
    model_files: Tickets<Slot<Result<ModelFile, String>>>,
    /// The MediaPipe service, if the host gave one (`latch-host-mediapipe`).
    mediapipe: Option<Box<dyn latch_core::host::MediaPipeHost>>,
    /// The AI service, if the host gave one (`latch-host-ai`).
    ai: Option<Box<dyn latch_core::host::AiHost>>,
    live2d: Option<Box<dyn latch_core::host::Live2dHost>>,
    cv: crate::live_cv::Cv,
    /// FFmpeg, if the host gave it (`latch-host-media`).
    ffmpeg: Option<Box<dyn latch_core::host::FfmpegHost>>,
    /// The recorder, if the host gave one (`latch-host-media`).
    recorder: Option<Box<dyn latch_core::host::RecorderHost>>,
    /// Video Player's files, if the host plays them (`latch-host-media`).
    videos: Option<Box<dyn latch_core::host::VideoHost>>,
    /// The `<video>` streams numbered so far: cameras and video files count together, as the
    /// browser's stream registry counts them.
    streams_made: u32,
    /// `--camera <file>`: what every camera shows.
    camera_file: Option<std::path::PathBuf>,
    /// Each reply still coming: its connection.
    replies: Tickets<usize>,
    /// Each `ask` still out: where its request's thread leaves the answer.
    asks: HashMap<Ticket, Slot<Result<String, String>>>,
    /// AI Endpoints dialled this frame: their connect settles as the next frame starts, as
    /// `doConnect`'s promise does in a page.
    settling: Vec<usize>,
    /// Store's table: for as long as the host runs, unless it's given one that lasts.
    store: Box<dyn latch_core::host::StoreHost>,
    memories: Option<Box<dyn latch_core::host::MemoryHost>>,
    /// Pictures shared with other programs (Syphon, Spout), the readers of those shared here, and the
    /// number and size of each that comes from another, by node.
    shares: Option<Box<dyn latch_core::host::ShareHost>>,
    share_readers: HashMap<String, latch_core::gfx::Reader>,
    shared_streams: HashMap<String, latch_core::net::Camera>,
    /// Each read of the table, answered as asked and taken by the next poll (between frames, as
    /// IndexedDB answers after the frame).
    store_reads: Tickets<StoreRead>,
    /// The asset folder (`--assets`) and the URLs handed out for its files.
    assets: crate::assets::Assets,
    downloads: crate::assets::Downloads,
    /// The files picked for nodes (`--pick <node>=<path>`), by node id.
    picks: HashMap<String, std::path::PathBuf>,
    /// Each library ask, answered as asked and taken by the next poll.
    asset_answers: Tickets<Option<String>>,
    assets_added: Tickets<Result<String, String>>,
    /// Cameras asked for, until their node has its answer.
    cameras_asked: Tickets<CameraAsked>,
    /// Each picture loading: its number, and its pixels or failure, filed when decoded.
    pictures: Tickets<(u32, Slot<Decoded>)>,
    pictures_made: u32,
    /// `createImageBitmap` decodes: the pixels or failure, filed when decoded.
    bitmaps: Tickets<Slot<Decoded>>,
    bitmaps_made: u32,
}

impl LiveNet {
    pub fn new(configs: Vec<LiveConfig>) -> LiveNet {
        let mut net = LiveNet {
            conns: Vec::new(),
            current: HashMap::new(),
            listeners: Vec::new(),
            tickets: Tickets::default(),
            seq: Arc::default(),
            fetches: Tickets::default(),
            answers: Tickets::default(),
            own_sockets: Tickets::default(),
            selected: 0,
            midi: crate::live_midi::LiveMidi::default(),
            serial: crate::live_serial::LiveSerial::default(),
            #[cfg(feature = "ble")]
            ble: crate::live_ble::LiveBle::default(),
            #[cfg(feature = "gamepad")]
            gamepads: crate::live_gamepad::LiveGamepads::default(),
            #[cfg(feature = "hid")]
            decks: crate::live_hid::LiveHid::default(),
            #[cfg(feature = "camera")]
            cameras: crate::live_camera::Cameras::default(),
            #[cfg(feature = "screen")]
            screens: crate::live_screen::Screens::default(),
            geo: crate::live_geo::Geo::default(),
            awake: Vec::new(),
            emulators: None,
            emulator_streams: HashMap::new(),
            #[cfg(feature = "speech")]
            speech: crate::live_speech::Speech::default(),
            voice_host: None,
            #[cfg(feature = "audio")]
            voices: crate::live_voice::Voices::default(),
            #[cfg(feature = "audio")]
            audio: crate::live_audio::Audio::default(),
            lingering: Vec::new(),
            gfx: None,
            windows: None,
            chat_host: None,
            model_reader: None,
            model_files: Tickets::default(),
            mediapipe: None,
            ai: None,
            cv: Default::default(),
            live2d: None,
            ffmpeg: None,
            recorder: None,
            videos: None,
            streams_made: 0,
            camera_file: None,
            replies: Tickets::default(),
            asks: HashMap::new(),
            settling: Vec::new(),
            store: Box::new(HashMap::<String, Value>::new()),
            memories: None,
            shares: None,
            share_readers: HashMap::new(),
            shared_streams: HashMap::new(),
            store_reads: Tickets::default(),
            assets: crate::assets::Assets::default(),
            downloads: crate::assets::Downloads::default(),
            picks: HashMap::new(),
            asset_answers: Tickets::default(),
            assets_added: Tickets::default(),
            cameras_asked: Tickets::default(),
            pictures: Tickets::default(),
            pictures_made: 0,
            bitmaps: Tickets::default(),
            bitmaps_made: 0,
        };
        for config in configs {
            net.current.insert(config.id().to_owned(), net.conns.len());
            net.conns.push(LiveConn {
                config,
                filed: Arc::default(),
                client: None,
                thread: None,
                stop: Arc::default(),
                outgoing: None,
                chat: None,
            });
        }
        net
    }

    /// The folder of the asset library (`--assets`): `<id>.<ext>` files, the desktop app's layout.
    /// None: no library, as a browser without the assets.
    pub fn with_assets(mut self, dir: Option<std::path::PathBuf>) -> LiveNet {
        self.assets = crate::assets::Assets::new(dir);
        self.give_fetch();
        self
    }

    /// The folder downloads are written to (`--out`). None: nothing is written, as a browser
    /// with downloads blocked.
    pub fn with_out(mut self, dir: Option<std::path::PathBuf>) -> LiveNet {
        self.downloads = crate::assets::Downloads::new(dir);
        self
    }

    /// The file each node's picker picks (`--pick <node>=<path>`): File Open reads it and Save
    /// File writes it in place, at the node's first frame. Other nodes' pickers are cancelled,
    /// and their Save Files download.
    pub fn with_picks(mut self, picks: Vec<(String, std::path::PathBuf)>) -> LiveNet {
        self.picks = picks.into_iter().collect();
        self
    }

    /// A picked file read, with its URL.
    fn read_picked(&mut self, node: &str) -> Result<PickedFile, String> {
        let path = self.picks.get(node).ok_or_else(|| FILE_GONE.to_owned())?.clone();
        let (name, mime, size, bytes) = crate::assets::read_picked(&path)?;
        let url = self.assets.hand_out(&path, &mime);
        Ok(PickedFile { name, mime, size, bytes: Arc::new(bytes), handle: true, url })
    }

    /// The serial port every Serial Port node's chooser picks (the browser asks the user).
    /// What the audio graph plays is written to `path` as a WAV when the run ends, and nothing
    /// plays aloud (`latch run --wav`).
    /// Audio Code's engine (latch-code's QuickJS), for its processors.
    #[cfg(feature = "audio")]
    pub fn with_audio_scripts(mut self, scripts: latch_core::net::AudioScripts) -> LiveNet {
        self.audio.scripts = Some(scripts);
        self
    }

    /// The AI service the nodes' models run on.
    pub fn with_ai(mut self, host: Box<dyn latch_core::host::AiHost>) -> LiveNet {
        self.ai = Some(host);
        self
    }

    /// What makes voices as samples (Text to Speech's Kokoro and Zonos3 mini, Clone Voice).
    pub fn with_voices(mut self, host: Box<dyn latch_core::host::VoiceHost>) -> LiveNet {
        self.voice_host = Some(host);
        self
    }

    /// Where Store's values are kept.
    pub fn with_store(mut self, host: Box<dyn latch_core::host::StoreHost>) -> LiveNet {
        self.store = host;
        self
    }

    /// What Character Chat remembers.
    /// What shares pictures with other programs (none: the nodes say this host can't).
    pub fn with_shares(mut self, host: Option<Box<dyn latch_core::host::ShareHost>>) -> LiveNet {
        self.shares = host;
        self
    }

    pub fn with_memories(mut self, host: Box<dyn latch_core::host::MemoryHost>) -> LiveNet {
        self.memories = Some(host);
        self
    }

    /// The MediaPipe service the vision and audio nodes look through.
    pub fn with_mediapipe(mut self, host: Box<dyn latch_core::host::MediaPipeHost>) -> LiveNet {
        self.mediapipe = Some(host);
        self
    }

    /// The renderer Live2D characters are drawn by.
    pub fn with_live2d(mut self, host: Box<dyn latch_core::host::Live2dHost>) -> LiveNet {
        self.live2d = Some(host);
        self
    }

    /// The FFmpeg the FFmpeg nodes run.
    pub fn with_ffmpeg(mut self, host: Box<dyn latch_core::host::FfmpegHost>) -> LiveNet {
        self.ffmpeg = Some(host);
        self
    }

    /// The recorder Record Video records with.
    pub fn with_recorder(mut self, host: Box<dyn latch_core::host::RecorderHost>) -> LiveNet {
        self.recorder = Some(host);
        self
    }

    /// What plays Video Player's files.
    pub fn with_videos(mut self, host: Box<dyn latch_core::host::VideoHost>) -> LiveNet {
        self.videos = Some(host);
        self
    }

    /// `--screen`: the screen a share gets (counting from 1, in the system's order), or None for
    /// the main one.
    #[cfg(feature = "screen")]
    pub fn with_screen(mut self, which: Option<usize>) -> LiveNet {
        self.screens.which = which;
        self
    }

    pub fn with_emulators(mut self, host: Box<dyn latch_core::host::EmulatorHost>) -> LiveNet {
        self.emulators = Some(host);
        self
    }

    /// Each Emulator node's surface, from its saved controls, as its component mounts in the
    /// app: the ROM its picker holds (an asset of the library), its system and volume. A node
    /// given `--pick <node>=<rom>` plays that file, loaded at once as if Load were clicked.
    pub fn register_emulators<'a>(&mut self, nodes: impl IntoIterator<Item = (&'a str, &'a latch_value::Map)>) {
        let Some(host) = self.emulators.as_mut() else { return };
        for (id, controls) in nodes {
            let text = |k: &str| match controls.get(k) {
                Some(latch_value::Value::Str(s)) => Some(s.clone()),
                _ => None,
            };
            let picked = self.picks.get(id).cloned();
            let file = picked.clone().or_else(|| text("rom").and_then(|a| self.assets.file(&a)));
            let rom = file.and_then(|f| {
                let name = f.file_name()?.to_string_lossy().into_owned();
                Some((name, std::sync::Arc::new(std::fs::read(&f).ok()?)))
            });
            let volume = match controls.get("volume") {
                Some(latch_value::Value::Num(v)) => *v,
                _ => 0.5,
            };
            let core = text("core").unwrap_or_else(|| "auto".into());
            host.register(id, latch_core::host::EmulatorSurface { core, rom, volume });
            if picked.is_some() {
                host.call(id, "start");
            }
        }
    }

    /// `--position`: every position watch's fix.
    pub fn with_position(mut self, fix: Option<latch_core::net::GeoFix>) -> LiveNet {
        self.geo.position = fix;
        self
    }

    /// What films the cameras, where that isn't the system's own API (see `live_camera`).
    #[cfg(feature = "camera")]
    pub fn with_cameras(mut self, host: std::sync::Arc<dyn latch_core::host::CameraHost>) -> LiveNet {
        self.cameras.film_with(host);
        self
    }

    /// Every camera a video file instead, looping and muted (`--camera <file>`): a kiosk or a
    /// check with no camera. It needs the video host.
    pub fn with_camera_file(mut self, file: Option<std::path::PathBuf>) -> LiveNet {
        self.camera_file = file;
        self
    }

    /// A camera from `--camera`'s file: a video that plays from its first picture, which gives
    /// the camera its size, as a camera's first frame does.
    fn file_camera(&mut self, file: std::path::PathBuf) -> Result<latch_core::net::Camera, (String, String)> {
        let unreadable = || ("NotReadableError".to_owned(), "Could not start video source".to_owned());
        let v = self.videos.as_mut().ok_or_else(unreadable)?;
        let n = self.streams_made + 1;
        let props = latch_core::net::VideoProps { looping: true, rate: 1.0, volume: 0.0, muted: true };
        v.open(n, latch_core::host::VideoSource::File(file), &props);
        let Some(first) = v.first_picture(n, std::time::Duration::from_secs(10)) else {
            v.close(n);
            return Err(unreadable());
        };
        v.play(n);
        self.streams_made = n;
        if let Some(g) = self.gfx.as_mut() {
            g.camera_frame(n, first.width, first.height, &first.rgba);
        }
        Ok(latch_core::net::Camera { n, width: first.width, height: first.height })
    }

    /// Where a `<video>`'s `src` is read from: HTTP(S) by the video host itself (it streams and
    /// seeks), anything else (`blob:`, `data:`) read here, as the renderer's own loads are.
    fn video_source(&mut self, url: &str) -> Result<latch_core::host::VideoSource, String> {
        let page = self.page_url();
        let resolved = url::Url::parse(url).or_else(|_| url::Url::parse(&page).and_then(|p| p.join(url)));
        match resolved {
            Ok(u) if matches!(u.scheme(), "http" | "https") => Ok(latch_core::host::VideoSource::Url(u.to_string())),
            _ => file_fetch(page, self.assets.blobs())(url)
                .map(|b| latch_core::host::VideoSource::Bytes(std::sync::Arc::new(b))),
        }
    }

    #[cfg(feature = "audio")]
    pub fn with_wav(mut self, path: Option<std::path::PathBuf>) -> LiveNet {
        self.audio.record_to(path);
        self
    }

    pub fn with_serial(mut self, port: Option<String>) -> LiveNet {
        self.serial.choice = port.map(|p| crate::live_serial::Choice::parse(&p));
        self
    }

    /// The host's windows (none: nothing is ever pressed, and no Output Window is open).
    pub fn with_windows(mut self, windows: Option<latch_core::window_host::SharedWindowHost>) -> LiveNet {
        self.windows = windows;
        self
    }

    /// The windows' state, locked (a panicked holder's state is still the pointers').
    fn windows(&self) -> Option<std::sync::MutexGuard<'_, latch_core::window_host::WindowHost>> {
        self.windows.as_ref().map(|w| w.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// What runs AI Endpoint connections' chats (none: every reply fails, saying the host can't).
    pub fn with_chat(mut self, chat: Option<Arc<dyn ChatHost>>) -> LiveNet {
        self.chat_host = chat;
        self
    }

    /// What reads OBJ, FBX and USD models (none: they fail, saying the player can't).
    pub fn with_models(mut self, reader: Option<Arc<dyn ModelReader>>) -> LiveNet {
        self.model_reader = reader;
        self
    }

    /// The shader renderer visual nodes draw with (none: they draw nothing).
    pub fn with_gfx(mut self, gfx: Option<Box<dyn latch_core::gfx::Gfx>>) -> LiveNet {
        self.gfx = gfx;
        self.give_fetch();
        self
    }

    /// The renderer's fetch for its own loads, reading this host's `blob:` URLs too.
    fn give_fetch(&mut self) {
        let fetch = file_fetch(self.page_url(), self.assets.blobs());
        if let Some(g) = self.gfx.as_deref_mut() {
            g.set_fetch(fetch);
        }
    }

    /// The Bluetooth device every chooser picks (the browser asks the user), by name, id or
    /// address: with one, the radio starts scanning now.
    #[cfg(feature = "ble")]
    pub fn with_ble(mut self, want: Option<String>) -> LiveNet {
        self.ble = crate::live_ble::LiveBle::new(want);
        self
    }

    /// The Stream Deck every chooser picks (the browser asks the user): its serial number, its
    /// model's name, or `any`.
    #[cfg(feature = "hid")]
    pub fn with_stream_deck(mut self, want: Option<String>) -> LiveNet {
        self.decks = crate::live_hid::LiveHid::new(want);
        self
    }

    fn conn(&mut self) -> &mut LiveConn {
        &mut self.conns[self.selected]
    }
}

/// What the host keeps for each ticket it handed out, until it's done with it. Tickets count up and
/// are never reused, so a run of weeks keeps only what's still open.
struct Tickets<T> {
    next: Ticket,
    open: HashMap<Ticket, T>,
}

impl<T> Default for Tickets<T> {
    fn default() -> Self {
        Tickets { next: 0, open: HashMap::new() }
    }
}

impl<T> Tickets<T> {
    /// A number for something that may never need keeping.
    fn reserve(&mut self) -> Ticket {
        self.next += 1;
        self.next - 1
    }

    fn keep(&mut self, n: Ticket, t: T) {
        self.open.insert(n, t);
    }

    fn add(&mut self, t: T) -> Ticket {
        let n = self.reserve();
        self.keep(n, t);
        n
    }

    fn get(&self, n: Ticket) -> Option<&T> {
        self.open.get(&n)
    }

    fn remove(&mut self, n: Ticket) -> Option<T> {
        self.open.remove(&n)
    }
}

/// A camera a node asked for.
enum CameraAsked {
    Answered(Result<latch_core::net::Camera, (String, String)>),
    /// The stream it will be, once it's open (`live_camera`).
    #[cfg(feature = "camera")]
    Opening(u32),
}

/// Take what a ticket's thread filed; once there is something, the ticket is done.
fn take_filed<T>(tickets: &mut Tickets<Slot<T>>, n: Ticket) -> Option<T> {
    let filed = tickets.get(n)?.lock().unwrap_or_else(|e| e.into_inner()).take();
    if filed.is_some() {
        tickets.remove(n);
    }
    filed
}

impl Drop for LiveNet {
    fn drop(&mut self) {
        for s in self.own_sockets.open.values() {
            s.closed.store(true, Ordering::Relaxed);
        }
        for c in &mut self.conns {
            c.stop.store(true, Ordering::Relaxed);
            if let Some(client) = &c.client {
                let _ = client.try_disconnect();
            }
        }
        for c in &mut self.conns {
            if let Some(t) = c.thread.take() {
                let _ = t.join();
            }
        }
    }
}

/// A payload as the adapter reads it: text, parsed as JSON when it is JSON.
fn read_payload(bytes: &[u8]) -> Value {
    let text = String::from_utf8_lossy(bytes);
    json::parse(&text).unwrap_or_else(|_| Value::Str(text.into_owned()))
}

/// What the adapter sends: a string as it is, anything else as `JSON.stringify` writes it.
fn write_payload(data: &Value) -> String {
    match data {
        Value::Str(s) => s.clone(),
        other => json::stringify(other).unwrap_or_default(),
    }
}

fn qos(v: &Value) -> QoS {
    match to_number(v) {
        1.0 => QoS::AtLeastOnce,
        2.0 => QoS::ExactlyOnce,
        _ => QoS::AtMostOnce,
    }
}

/// The client's thread: drives the connection, files what arrives, reconnects after a delay.
fn run(
    client: Client,
    mut connection: rumqttc::Connection,
    filed: Arc<Mutex<Filed>>,
    seq: Arc<AtomicU64>,
    stop: Arc<AtomicBool>,
    delay: Duration,
) {
    let settle = |f: &mut Filed, ticket: Ticket, result: Result<(), String>| {
        f.settled.insert(ticket, Settled { seq: seq.fetch_add(1, Ordering::Relaxed), result });
    };
    for event in connection.iter() {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let mut f = lock(&filed);
        match event {
            Ok(Event::Incoming(Packet::ConnAck(_))) => {
                f.status = Some(Status::Connected);
                for (topic, q) in &f.subscriptions {
                    let _ = client.try_subscribe(topic.clone(), *q);
                }
            }
            Ok(Event::Incoming(Packet::Publish(p))) => {
                let message = Message { topic: Some(p.topic.clone()), data: read_payload(&p.payload) };
                for kept in f.listening.values_mut() {
                    kept.push(message.clone());
                }
            }
            Ok(Event::Outgoing(Outgoing::Publish(pkid))) => {
                // A QoS 1/2 publish sent again after a reconnect keeps its id; it's no new one.
                if pkid != 0 && f.acking.contains_key(&pkid) {
                    continue;
                }
                if let Some((ticket, q)) = f.queued.pop_front() {
                    if q == QoS::AtMostOnce {
                        settle(&mut f, ticket, Ok(()));
                    } else {
                        f.acking.insert(pkid, ticket);
                    }
                }
            }
            Ok(Event::Incoming(Packet::PubAck(a))) => {
                if let Some(t) = f.acking.remove(&a.pkid) {
                    settle(&mut f, t, Ok(()));
                }
            }
            Ok(Event::Incoming(Packet::PubComp(c))) => {
                if let Some(t) = f.acking.remove(&c.pkid) {
                    settle(&mut f, t, Ok(()));
                }
            }
            Ok(Event::Incoming(Packet::Disconnect)) => f.status = Some(Status::Reconnecting),
            Ok(_) => {}
            Err(e) => {
                f.status = Some(Status::Reconnecting);
                drop(f);
                if stop.load(Ordering::Relaxed) {
                    break;
                }
                eprintln!("latch: mqtt: {e}; trying again in {}s", delay.as_secs_f64());
                std::thread::sleep(delay);
            }
        }
    }
    lock(&filed).status = Some(Status::Disconnected);
}

/// `fetch`'s method normalization: these six, in any case, are sent upper-cased.
fn method_name(method: &Value) -> String {
    // A request with none (`fetch(url)`: a sample's file, three's loaders) is a GET.
    if matches!(method, Value::Undefined | Value::Null) {
        return "GET".into();
    }
    let m = to_js_string(method);
    let upper = m.to_ascii_uppercase();
    if ["DELETE", "GET", "HEAD", "OPTIONS", "POST", "PUT"].contains(&upper.as_str()) { upper } else { m }
}

/// The node's timeout as `setTimeout` reads it: a number of ms, anything not a positive number 0
/// (at once). A request without one (`undefined`: three's loaders, a sample's file) has no
/// signal, so no limit.
fn timeout_of(timeout: &Value) -> Option<Duration> {
    if *timeout == Value::Undefined {
        return None;
    }
    let ms = to_number(timeout);
    Some(Duration::from_millis(if ms > 0.0 { ms.min(u32::MAX as f64) as u64 } else { 0 }.max(1)))
}

/// The largest answer read. A page has no limit but its memory; ureq's own is 10 MB, which many a
/// model is over.
const LARGEST: u64 = 1 << 31;

/// Send one request, as `fetch` would, and say how it ended.
fn send(r: &Request) -> Fetched {
    // What the browser says for a request that never got a response.
    let failed = || Fetched::Failed("Failed to fetch".into());
    let mut builder = ureq::http::Request::builder().method(method_name(&r.method).as_str()).uri(&r.url);
    if let Value::Object(headers) = &r.headers {
        for (k, v) in headers.iter() {
            builder = builder.header(k.as_str(), to_js_string(v));
        }
    }
    let Ok(request) = builder.body(r.body.clone().unwrap_or_default()) else { return failed() };
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .tls_config(fetch_tls())
        .timeout_global(timeout_of(&r.timeout))
        .build()
        .into();
    match agent.run(request) {
        Ok(mut response) => {
            let status = f64::from(response.status().as_u16());
            let content_type =
                response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
            match response.body_mut().with_config().limit(LARGEST).read_to_vec() {
                Ok(body) => Fetched::Response { status, content_type, body },
                Err(ureq::Error::Timeout(_)) => Fetched::TimedOut,
                Err(_) => failed(),
            }
        }
        Err(ureq::Error::Timeout(_)) => Fetched::TimedOut,
        Err(_) => failed(),
    }
}

/// The renderer's own loads (an HDRI) as three's `FileLoader` fetches them: the URL resolved
/// against `page`; a `data:` URL read in place, and a `blob:` URL this host handed out (the
/// library's, a picked file's); HTTP(S) a 2xx response's body, else three's `HttpError` message.
fn file_fetch(page: String, blobs: crate::assets::Blobs) -> latch_core::gfx::Fetch {
    std::sync::Arc::new(move |given: &str| {
        let failed = || "Failed to fetch".to_owned();
        let url = url::Url::parse(given).or_else(|_| url::Url::parse(&page).and_then(|p| p.join(given)));
        let url = url.map_err(|_| failed())?;
        match url.scheme() {
            "data" => crate::data_url::data_url(url.as_str()).map(|(_, bytes)| bytes).ok_or_else(failed),
            "blob" => blobs.read(url.as_str()),
            "http" | "https" => {
                let agent: ureq::Agent =
                    ureq::Agent::config_builder().http_status_as_error(false).tls_config(fetch_tls()).build().into();
                let mut response = agent.get(url.as_str()).call().map_err(|_| failed())?;
                let status = response.status();
                if !status.is_success() {
                    return Err(format!(
                        "fetch for \"{url}\" responded with {}: {}",
                        status.as_u16(),
                        status.canonical_reason().unwrap_or("")
                    ));
                }
                response.body_mut().with_config().limit(LARGEST).read_to_vec().map_err(|_| failed())
            }
            _ => Err(failed()),
        }
    })
}

/// A picture's bytes over HTTP(S): a 2xx response's body, else nothing (the `error` event).
fn get_bytes(url: &str) -> Result<Vec<u8>, String> {
    let agent: ureq::Agent =
        ureq::Agent::config_builder().http_status_as_error(true).tls_config(fetch_tls()).build().into();
    let mut response = agent.get(url).call().map_err(|e| e.to_string())?;
    response.body_mut().with_config().limit(256 * 1024 * 1024).read_to_vec().map_err(|e| e.to_string())
}

impl Net for LiveNet {
    fn pointer(&mut self) -> latch_core::input::PointerState {
        self.windows().map(|w| w.pointers.output.state.clone()).unwrap_or_default()
    }

    fn page_pointer(&mut self) -> latch_core::input::PointerState {
        self.windows().map(|w| w.pointers.page.state.clone()).unwrap_or_default()
    }

    fn hold_page_pointer(&mut self, hold: bool) {
        if let Some(mut w) = self.windows() {
            w.hold_page(hold);
        }
    }

    fn key_events(&mut self) -> Vec<latch_core::input::KeyEvent> {
        self.windows().map(|mut w| w.take_keys()).unwrap_or_default()
    }

    fn output_window_open(&mut self, id: &str) -> bool {
        self.windows().is_some_and(|w| w.output_window_open(id))
    }

    fn connection(&mut self, id: &str) -> Option<&mut dyn Connection> {
        self.selected = *self.current.get(id)?;
        Some(self)
    }

    fn listener_connection(&mut self, listener: Listener) -> Option<&mut dyn Connection> {
        self.selected = *self.listeners.get(listener as usize)?;
        Some(self)
    }

    fn take(&mut self, listener: Listener) -> Vec<Message> {
        let Some(&c) = self.listeners.get(listener as usize) else { return Vec::new() };
        lock(&self.conns[c].filed).listening.get_mut(&listener).map(std::mem::take).unwrap_or_default()
    }

    fn unlisten(&mut self, listener: Listener) {
        if let Some(&c) = self.listeners.get(listener as usize) {
            lock(&self.conns[c].filed).listening.remove(&listener);
        }
    }

    fn settled(&mut self, ticket: Ticket) -> Option<Settled> {
        let c = *self.tickets.get(ticket)?;
        let settled = lock(&self.conns[c].filed).settled.remove(&ticket);
        if settled.is_some() {
            self.tickets.remove(ticket);
        }
        settled
    }

    fn fetch(&mut self, request: Request) -> Ticket {
        let slot = Arc::new(Mutex::new(None));
        let ticket = self.fetches.add(slot.clone());
        // A `data:` URL or the library's file: read now, there by the next poll.
        if let Some(bytes) = self.assets.local(&request.url) {
            *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(match bytes {
                Ok(bytes) => {
                    Fetched::Response { status: 200.0, content_type: self.assets.mime(&request.url), body: bytes }
                }
                Err(message) => Fetched::Failed(message),
            });
            return ticket;
        }
        // `fetch` resolves a relative URL against the page (`new Request(url)`): `/samples/…` is
        // the site's.
        let mut request = request;
        if url::Url::parse(&request.url).is_err()
            && let Ok(u) = url::Url::parse(&self.page_url()).and_then(|p| p.join(&request.url))
        {
            request.url = u.to_string();
        }
        std::thread::spawn(move || {
            let fetched = send(&request);
            *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(fetched);
        });
        ticket
    }

    fn fetched(&mut self, ticket: Ticket) -> Option<Fetched> {
        take_filed(&mut self.fetches, ticket)
    }

    /// The request runs on to its end on its thread, which files it where no one looks.
    fn cancel(&mut self, ticket: Ticket) {
        self.fetches.remove(ticket);
    }

    fn answered(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        take_filed(&mut self.answers, ticket)
    }

    fn socket_open(&mut self, url: &str, protocol: Option<&str>) -> Ticket {
        let (tx, rx) = mpsc::channel();
        let socket = OwnSocket { events: Arc::default(), closed: Arc::default(), outgoing: tx };
        let (url, events, closed) = (url.to_owned(), socket.events.clone(), socket.closed.clone());
        let protocols: Vec<String> = protocol.into_iter().map(str::to_owned).collect();
        std::thread::spawn(move || run_own_socket(&url, &protocols, &events, &closed, &rx));
        self.own_sockets.add(socket)
    }

    fn socket_wait(&mut self, socket: Ticket, timeout_ms: f64) -> Vec<SocketEvent> {
        let until = std::time::Instant::now() + Duration::from_secs_f64(timeout_ms.max(0.0) / 1000.0);
        loop {
            let events = self.socket_events(socket);
            if !events.is_empty() || std::time::Instant::now() >= until || self.own_sockets.get(socket).is_none() {
                return events;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    /// A socket that closed is forgotten with its last events (its thread has ended).
    fn socket_events(&mut self, socket: Ticket) -> Vec<SocketEvent> {
        let Some(s) = self.own_sockets.get(socket) else { return Vec::new() };
        let events = std::mem::take(&mut *s.events.lock().unwrap_or_else(|e| e.into_inner()));
        if events.iter().any(|e| matches!(e, SocketEvent::Close)) {
            self.own_sockets.remove(socket);
        }
        events
    }

    fn socket_send(&mut self, socket: Ticket, bytes: &[u8]) {
        if let Some(s) = self.own_sockets.get(socket) {
            let _ = s.outgoing.send(bytes.to_vec());
        }
    }

    /// Its thread sees the flag within a read slice, closes and ends.
    fn socket_close(&mut self, socket: Ticket) {
        if let Some(s) = self.own_sockets.remove(socket) {
            s.closed.store(true, Ordering::Release);
        }
    }

    fn frame(&mut self, now_ms: f64) {
        #[cfg(feature = "speech")]
        {
            self.speech.now_ms = now_ms;
        }
        self.settle_ai_endpoints();
        self.midi.frame(now_ms);
        if let Some(memories) = &mut self.memories {
            memories.frame_start(match &mut self.ai {
                Some(ai) => Some(ai.as_mut()),
                None => None,
            });
        }
        // (a window's event loop hears them itself, and mustn't be run inside itself)
        if let (Some(s), None) = (self.shares.as_mut(), &self.windows) {
            s.pump();
        }
        // The renderer's `iMouse` reads the output pointer as the frame starts: events land
        // between frames, as a browser's handlers run between animation frames.
        if let (Some(g), Some(w)) = (self.gfx.as_mut(), self.windows.as_ref()) {
            g.set_pointer(&w.lock().unwrap_or_else(|e| e.into_inner()).pointers.output.state);
        }
        // The cameras' newest frames, for the Webcam textures this frame draws.
        #[cfg(feature = "camera")]
        if let Some(g) = self.gfx.as_mut() {
            self.cameras.fresh(|n, w, h, rgba| g.camera_frame(n, w, h, rgba));
        }
        #[cfg(feature = "screen")]
        if let Some(g) = self.gfx.as_mut() {
            self.screens.fresh(|n, w, h, rgba| g.camera_frame(n, w, h, rgba));
        }
        // The video files' clocks move on, and their new pictures go the same way.
        if let Some(v) = self.videos.as_mut() {
            let mut gfx = self.gfx.as_mut();
            v.frame_start(now_ms, &mut |n, f| {
                if let Some(g) = gfx.as_mut() {
                    g.camera_frame(n, f.width, f.height, &f.rgba);
                }
            });
        }
    }

    fn midi_supported(&self) -> bool {
        true
    }

    fn midi_request(&mut self) {
        self.midi.request();
    }

    fn midi_subscribe(&mut self, _device: Option<&str>) -> (Ticket, Vec<latch_core::net::MidiPort>) {
        self.midi.subscribe()
    }

    fn midi_events(&mut self, sub: Ticket) -> Vec<latch_core::net::MidiEvent> {
        self.midi.events(sub)
    }

    fn midi_unsubscribe(&mut self, sub: Ticket) {
        self.midi.unsubscribe(sub);
    }

    fn midi_send(&mut self, id: &str, bytes: &[u8], at: Option<f64>) {
        self.midi.send(id, bytes, at);
    }

    fn serial_supported(&self) -> bool {
        true
    }

    fn serial_open(&mut self, baud: &Value) -> latch_core::net::SerialOpen {
        latch_core::net::SerialOpen::Done(self.serial.open(latch_value::number::to_number(baud)))
    }

    fn serial_request(&mut self) -> Result<u64, String> {
        match self.serial.choice {
            Some(_) => Ok(0),
            None => Err("No port selected by the user.".into()),
        }
    }

    fn serial_open_port(&mut self, _port: u64, baud: &Value) -> latch_core::net::SerialOpen {
        self.serial_open(baud)
    }

    fn serial_read(&mut self, port: Ticket) -> Vec<latch_core::net::SerialEvent> {
        self.serial.read(port)
    }

    fn serial_write(&mut self, port: Ticket, bytes: &[u8]) -> latch_core::net::SerialIo {
        latch_core::net::SerialIo::Done(self.serial.write(port, bytes))
    }

    fn serial_close(&mut self, port: Ticket) {
        self.serial.close(port);
    }

    fn serial_ports(&mut self) -> latch_core::net::SerialList {
        latch_core::net::SerialList::Done(self.serial.listed())
    }

    fn serial_port_usb(&self, port: u64) -> Option<(u16, u16)> {
        self.serial.usb(port)
    }

    fn serial_port_open(&mut self, port: u64, options: &Value) -> latch_core::net::SerialIo {
        latch_core::net::SerialIo::Done(self.serial.open_held(port, options))
    }

    fn serial_port_has_signals(&self, port: u64) -> bool {
        port == 0
    }

    fn serial_port_break(&mut self, port: u64, on: bool) -> Result<(), String> {
        self.serial.set_break(port, on)
    }

    fn serial_port_write(&mut self, port: u64, bytes: &[u8]) -> latch_core::net::SerialIo {
        latch_core::net::SerialIo::Done(self.serial.write_held(port, bytes))
    }

    fn serial_port_flush(&mut self, port: u64) -> latch_core::net::SerialIo {
        latch_core::net::SerialIo::Done(self.serial.flush_held(port))
    }

    fn serial_port_close(&mut self, port: u64) -> latch_core::net::SerialIo {
        self.serial.close_held(port);
        latch_core::net::SerialIo::Done(Ok(()))
    }

    /// `--serial` answers the chooser: a node that asks only on a click asks at once.
    fn serial_chosen_up_front(&self) -> bool {
        self.serial.choice.is_some()
    }

    #[cfg(feature = "hid")]
    fn hid_supported(&self) -> bool {
        true
    }

    #[cfg(feature = "hid")]
    fn deck_request(&mut self) -> Option<latch_core::net::DeckInfo> {
        self.decks.request()
    }

    #[cfg(feature = "hid")]
    fn deck_list(&mut self) -> Ticket {
        self.decks.list()
    }

    #[cfg(feature = "hid")]
    fn deck_listed(&mut self, ticket: Ticket) -> Option<Vec<latch_core::net::DeckInfo>> {
        self.decks.listed(ticket)
    }

    #[cfg(feature = "hid")]
    fn deck_events(&mut self, deck: u64) -> Vec<latch_core::net::DeckEvent> {
        self.decks.events(deck)
    }

    #[cfg(feature = "hid")]
    fn deck_fill_key(&mut self, deck: u64, key: u32, rgb: [f64; 3]) -> Ticket {
        self.decks.fill_key(deck, key, rgb)
    }

    #[cfg(feature = "hid")]
    fn deck_fill_panel(&mut self, deck: u64, rgba: &[u8]) -> Ticket {
        self.decks.fill_panel(deck, rgba)
    }

    #[cfg(feature = "hid")]
    fn deck_clear(&mut self, deck: u64) -> Ticket {
        self.decks.clear(deck)
    }

    #[cfg(feature = "hid")]
    fn deck_close(&mut self, deck: u64) -> Ticket {
        self.decks.close(deck)
    }

    #[cfg(feature = "hid")]
    fn deck_done(&mut self, ticket: Ticket) -> Option<Result<(), String>> {
        self.decks.done(ticket)
    }

    #[cfg(feature = "hid")]
    fn deck_wait(&mut self, ticket: Ticket) -> Result<(), String> {
        self.decks.wait(ticket)
    }

    /// `--stream-deck` answers the chooser: a Stream Deck node asks without a click.
    #[cfg(feature = "hid")]
    fn deck_chosen_up_front(&self) -> bool {
        self.decks.chosen_up_front()
    }

    fn linger(&mut self, work: latch_core::net::Lingering) {
        self.lingering.push(work);
    }

    fn chat(&mut self, reply: Ticket) -> Vec<ChatStep> {
        if let Some(slot) = self.asks.get(&reply) {
            let Some(answer) = slot.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take() else {
                return Vec::new();
            };
            self.asks.remove(&reply);
            self.replies.remove(reply);
            return match answer {
                Ok(text) => vec![ChatStep::Text(text), ChatStep::End],
                Err(why) => vec![ChatStep::Failed(why)],
            };
        }
        let Some(&i) = self.replies.get(reply) else { return Vec::new() };
        let steps = self.conns[i].chat.as_mut().map(|c| c.take(reply)).unwrap_or_default();
        if steps.iter().any(|s| !matches!(s, ChatStep::Text(_))) {
            self.replies.remove(reply);
        }
        steps
    }

    fn chat_abort(&mut self, reply: Ticket) {
        // An ask's request runs to its end; what it brings is dropped.
        if self.asks.remove(&reply).is_some() {
            self.replies.remove(reply);
            return;
        }
        if let Some(i) = self.replies.remove(reply)
            && let Some(c) = self.conns[i].chat.as_mut()
        {
            c.abort(reply);
        }
    }

    #[cfg(feature = "audio")]
    fn audio_new(&mut self, kind: &str, arg: &latch_value::Value) -> String {
        // A video's sound comes from the video host, at the graph's rate.
        if kind == "MediaElementSource"
            && let latch_value::Value::Str(handle) = arg
            && let Some(n) = handle.strip_prefix("video#").and_then(|n| n.parse::<u32>().ok())
            && self.videos.is_some()
            && let Some(rate) = self.audio.rate_now()
            && let Some(sound) = self.videos.as_mut().and_then(|v| v.sound(n, rate))
        {
            return self.audio.element_source(sound);
        }
        // An emulator's sound comes from its game.
        if kind == "MediaStreamSource"
            && let latch_value::Value::Str(handle) = arg
            && let Some(n) = handle.strip_prefix("emulator#").and_then(|n| n.parse::<u32>().ok())
            && let Some(node) = self.emulator_streams.iter().find(|(_, m)| **m == n).map(|(k, _)| k.clone())
            && let Some(rate) = self.audio.rate_now()
            && let Some(sound) = self.emulators.as_mut().and_then(|h| h.sound(&node, rate))
        {
            return self.audio.element_source(sound);
        }
        self.audio.new_node(kind, arg)
    }

    #[cfg(feature = "audio")]
    fn audio_feed(&mut self, destination: &str) -> Option<latch_core::host::AudioFeed> {
        self.audio.feed(destination)
    }

    #[cfg(feature = "audio")]
    fn audio_connect(&mut self, from: &str, to: &str, output: u32, input: u32) {
        self.audio.connect(from, to, output, input);
    }

    #[cfg(feature = "audio")]
    fn audio_disconnect(&mut self, from: &str, to: Option<&str>) {
        self.audio.disconnect(from, to);
    }

    #[cfg(feature = "audio")]
    fn audio_set(&mut self, node: &str, what: &str, value: &latch_value::Value) {
        self.audio.set(node, what, value);
    }

    #[cfg(feature = "audio")]
    fn audio_call(&mut self, node: &str, method: &str) {
        self.audio.call(node, method);
    }

    #[cfg(feature = "audio")]
    fn audio_dispose(&mut self, node: &str) {
        self.audio.dispose(node);
    }

    #[cfg(feature = "audio")]
    fn audio_call_with(&mut self, node: &str, method: &str, args: &[latch_value::Value]) {
        self.audio.call_with(node, method, args);
    }

    #[cfg(feature = "audio")]
    fn audio_decode(&mut self, bytes: &[u8], rate: f64) -> latch_core::net::Ticket {
        self.audio.decode(bytes, rate)
    }

    #[cfg(feature = "audio")]
    fn audio_decoded(
        &mut self,
        ticket: latch_core::net::Ticket,
    ) -> Option<Result<latch_core::net::DecodedAudio, String>> {
        self.audio.decoded(ticket)
    }

    #[cfg(feature = "audio")]
    fn audio_post(&mut self, node: &str, msg: &latch_value::Value) {
        self.audio.post(node, msg);
    }

    #[cfg(feature = "audio")]
    fn audio_blocks(&mut self, node: &str) -> Vec<(Vec<f32>, Vec<f32>)> {
        self.audio.blocks(node)
    }

    #[cfg(feature = "audio")]
    fn audio_received(&mut self, node: &str) -> Vec<latch_value::Value> {
        self.audio.received(node)
    }

    #[cfg(feature = "audio")]
    fn kernel_post(&mut self, msg: &latch_value::Value) {
        self.audio.kernel_post(msg);
    }

    #[cfg(feature = "audio")]
    fn mic_open(&mut self, device: &str) -> Ticket {
        self.audio.mic_open(device)
    }

    #[cfg(feature = "audio")]
    fn mic_opened(&mut self, ticket: Ticket) -> Option<Result<String, String>> {
        self.audio.mic_opened(ticket)
    }

    #[cfg(feature = "audio")]
    fn mic_close(&mut self, device: &str) {
        self.audio.mic_close(device);
    }

    #[cfg(feature = "audio")]
    fn audio_has_stream(&mut self, node: &str) -> bool {
        self.audio.has_stream(node)
    }

    #[cfg(feature = "audio")]
    fn capture_new(&mut self) -> Result<(latch_core::net::Ticket, f64), String> {
        self.audio.capture_new()
    }

    #[cfg(feature = "audio")]
    fn capture_source(&mut self, capture: latch_core::net::Ticket, stream: &str) {
        self.audio.capture_source(capture, stream);
    }

    #[cfg(feature = "audio")]
    fn capture_chunks(&mut self, capture: latch_core::net::Ticket) -> Vec<Vec<f32>> {
        self.audio.capture_chunks(capture)
    }

    #[cfg(feature = "audio")]
    fn capture_close(&mut self, capture: latch_core::net::Ticket) {
        self.audio.capture_close(capture);
    }

    #[cfg(feature = "audio")]
    fn audio_time(&mut self) -> f64 {
        self.audio.time()
    }

    #[cfg(feature = "audio")]
    fn audio_sample_rate(&mut self) -> f64 {
        self.audio.sample_rate()
    }

    #[cfg(feature = "audio")]
    fn audio_read(&mut self, node: &str, n: usize) -> Vec<f64> {
        self.audio.read(node, n)
    }

    #[cfg(feature = "audio")]
    fn audio_read_bytes(&mut self, node: &str, n: usize) -> Vec<f64> {
        self.audio.read_bytes(node, n)
    }

    #[cfg(feature = "speech")]
    fn speech_supported(&mut self) -> bool {
        self.speech.supported()
    }

    #[cfg(feature = "speech")]
    fn speech_speak(&mut self, text: &str, opts: &latch_core::net::SpeechOptions) -> Option<u64> {
        self.speech.speak(text, opts)
    }

    #[cfg(feature = "speech")]
    fn speech_cancel(&mut self) {
        self.speech.cancel();
    }

    #[cfg(feature = "speech")]
    fn speech_events(&mut self, id: u64) -> Vec<latch_core::net::SpeechEvent> {
        self.speech.events(id)
    }

    fn kokoro_agreed(&mut self) -> bool {
        self.voice_host.as_mut().is_some_and(|h| h.kokoro_agreed())
    }

    #[cfg(feature = "audio")]
    fn voice(&mut self, node: &str, ask: &latch_core::net::VoiceAsk<'_>) -> Option<latch_core::net::VoiceNow> {
        self.voices.frame(node, ask, self.voice_host.as_mut()?.as_mut(), &mut self.audio)
    }

    #[cfg(feature = "audio")]
    fn voice_drop(&mut self, node: &str) {
        if let Some(host) = &mut self.voice_host {
            self.voices.drop_node(node, host.as_mut());
        }
    }

    fn voice_clone(&mut self, mono: &[f32]) -> Ticket {
        self.voice_host.as_mut().map_or(0, |h| h.clone_voice(mono))
    }

    fn voice_cloned(&mut self, ticket: Ticket) -> latch_core::net::Cloning {
        match &mut self.voice_host {
            Some(h) => h.cloned(ticket),
            None => latch_core::net::Cloning {
                progress: None,
                ended: Some(Err("this build has no voices of its own".into())),
            },
        }
    }

    fn share_picture(&mut self, node: &str, ask: Option<(&str, bool)>, texture: Option<&Value>) -> Result<(), String> {
        let Some(host) = self.shares.as_mut() else {
            return ask.map_or(Ok(()), |_| Err(latch_core::net::NO_SHARING.into()));
        };
        let Some((name, flip)) = ask else {
            host.let_go(node);
            if let (Some(r), Some(g)) = (self.share_readers.remove(node), self.gfx.as_mut()) {
                g.reader_free(r);
            }
            return Ok(());
        };
        let looking = host.share(node, name)?;
        let (Some(texture), Some(g), true) = (texture, self.gfx.as_mut(), looking) else { return Ok(()) };
        let Some((w, h)) = g.texture_size(texture) else { return Ok(()) };
        let (width, height) = (w as u32, h as u32);
        let reader = *self.share_readers.entry(node.to_owned()).or_insert_with(|| g.reader(width, height));
        g.reader_read(reader, texture);
        if let Some(rgba) = g.reader_poll(reader)
            && rgba.len() == width as usize * height as usize * 4
        {
            // The renderer reads rows bottom first.
            host.picture(node, latch_core::host::Frame { width, height, rgba: rgba.into() }, !flip);
        }
        Ok(())
    }

    fn shared_picture(
        &mut self,
        node: &str,
        ask: Option<(&str, bool)>,
    ) -> Result<Option<latch_core::net::Camera>, String> {
        let Some(host) = self.shares.as_mut() else {
            return ask.map_or(Ok(None), |_| Err(latch_core::net::NO_SHARING.into()));
        };
        let now = match ask {
            Some((source, flip)) => host.receive(node, source, flip)?,
            None => {
                host.let_go(node);
                latch_core::host::Shared::default()
            }
        };
        if !now.here {
            if let (Some(c), Some(g)) = (self.shared_streams.remove(node), self.gfx.as_mut()) {
                g.camera_gone(c.n);
            }
            return Ok(None);
        }
        if let Some(f) = now.fresh {
            let stream = self.shared_streams.entry(node.to_owned()).or_insert_with(|| {
                self.streams_made += 1;
                latch_core::net::Camera { n: self.streams_made, width: 0, height: 0 }
            });
            (stream.width, stream.height) = (f.width, f.height);
            if let Some(g) = self.gfx.as_mut() {
                g.camera_frame(stream.n, f.width, f.height, &f.rgba);
            }
        }
        Ok(self.shared_streams.get(node).copied())
    }

    fn between_frames(&mut self, now_ms: f64) {
        let mut work = std::mem::take(&mut self.lingering);
        work.retain_mut(|w| w(self, now_ms));
        work.append(&mut self.lingering);
        self.lingering = work;
    }

    /// At once: a camera here opens without a prompt of the host's own.
    /// With `--camera <file>`, every camera is that file, looping.
    fn camera_open(&mut self, ask: &latch_core::net::CameraAsk) -> Ticket {
        if let Some(file) = self.camera_file.clone() {
            let opened = self.file_camera(file);
            return self.cameras_asked.add(CameraAsked::Answered(opened));
        }
        #[cfg(feature = "camera")]
        let asked = {
            self.streams_made += 1;
            self.cameras.open(ask, self.streams_made);
            CameraAsked::Opening(self.streams_made)
        };
        #[cfg(not(feature = "camera"))]
        let asked = {
            let _ = ask;
            CameraAsked::Answered(Err(("NotFoundError".into(), "Requested device not found".into())))
        };
        self.cameras_asked.add(asked)
    }

    /// The camera's first frame goes to the renderer with the answer: the node draws it at once, as
    /// the browser's `<video>` has a picture once `play()` resolves.
    fn camera_opened(&mut self, ticket: Ticket) -> Option<Result<latch_core::net::Camera, (String, String)>> {
        #[cfg(feature = "camera")]
        if let CameraAsked::Opening(n) = *self.cameras_asked.get(ticket)? {
            let opened = self.cameras.opened(n)?;
            self.cameras_asked.remove(ticket);
            if let Some(g) = self.gfx.as_mut() {
                self.cameras.fresh(|n, w, h, rgba| g.camera_frame(n, w, h, rgba));
            }
            return Some(opened);
        }
        match self.cameras_asked.remove(ticket)? {
            CameraAsked::Answered(opened) => Some(opened),
            #[cfg(feature = "camera")]
            CameraAsked::Opening(_) => None,
        }
    }

    fn camera_forget(&mut self, ticket: Ticket) {
        match self.cameras_asked.remove(ticket) {
            Some(CameraAsked::Answered(Ok(c))) => self.camera_close(c.n),
            #[cfg(feature = "camera")]
            Some(CameraAsked::Opening(n)) => self.cameras.close(n),
            _ => {}
        }
    }

    fn video_size(&mut self, video: &latch_value::Value) -> Option<(f64, f64)> {
        let n = latch_core::net::video_number(video)?;
        if let Some(s) = self.videos.as_mut().map(|v| v.state(n)).filter(|s| s.ready >= 1) {
            return Some((f64::from(s.width), f64::from(s.height)));
        }
        #[cfg(feature = "camera")]
        if let Some((w, h)) = self.cameras.size(n) {
            return Some((f64::from(w), f64::from(h)));
        }
        #[cfg(feature = "screen")]
        if let Some((w, h)) = self.screens.size(n) {
            return Some((f64::from(w), f64::from(h)));
        }
        None
    }

    fn video_frame(&mut self, video: &latch_value::Value) -> Option<latch_core::host::Frame> {
        let n = latch_core::net::video_number(video)?;
        if let Some(f) = self.videos.as_mut().and_then(|v| v.frame(n)) {
            return Some(f);
        }
        #[cfg(feature = "camera")]
        if let Some(f) = self.cameras.frame(n) {
            return Some(f);
        }
        #[cfg(feature = "screen")]
        if let Some(f) = self.screens.frame(n) {
            return Some(f);
        }
        None
    }

    fn video_time(&mut self, video: &latch_value::Value) -> Option<f64> {
        let n = latch_core::net::video_number(video)?;
        if let Some(s) = self.videos.as_mut().map(|v| v.state(n)).filter(|s| s.ready >= 1) {
            return Some(s.time);
        }
        #[cfg(feature = "camera")]
        if let Some(t) = self.cameras.time(n) {
            return Some(t);
        }
        #[cfg(feature = "screen")]
        if let Some(t) = self.screens.time(n) {
            return Some(t);
        }
        None
    }

    fn video_open(&mut self, url: &str, props: &latch_core::net::VideoProps) -> Option<u32> {
        self.videos.as_ref()?;
        self.streams_made += 1;
        let n = self.streams_made;
        // A `src` that can't be read is a `<video>` that never loads.
        match self.video_source(url) {
            Ok(source) => self.videos.as_mut()?.open(n, source, props),
            Err(e) => eprintln!("latch: video {url}: {e}"),
        }
        Some(n)
    }

    fn video_close(&mut self, video: u32) {
        if let Some(v) = self.videos.as_mut() {
            v.close(video);
        }
        if let Some(g) = self.gfx.as_mut() {
            g.camera_gone(video);
        }
    }

    fn video_state(&mut self, video: u32) -> latch_core::net::VideoFile {
        self.videos.as_mut().map_or(latch_core::net::VideoFile::LOADING, |v| v.state(video))
    }

    fn video_play(&mut self, video: u32) {
        if let Some(v) = self.videos.as_mut() {
            v.play(video);
        }
    }

    fn video_pause(&mut self, video: u32) {
        if let Some(v) = self.videos.as_mut() {
            v.pause(video);
        }
    }

    fn video_set(&mut self, video: u32, what: &str, value: &latch_value::Value) {
        if let Some(v) = self.videos.as_mut() {
            v.set(video, what, value);
        }
    }

    fn mediapipe_host(&mut self) -> Option<&mut dyn latch_core::host::MediaPipeHost> {
        match &mut self.mediapipe {
            Some(h) => Some(h.as_mut()),
            None => None,
        }
    }

    fn ai_host(&mut self) -> Option<&mut dyn latch_core::host::AiHost> {
        match &mut self.ai {
            Some(h) => Some(h.as_mut()),
            None => None,
        }
    }

    fn cv_status(&mut self) -> latch_core::net::CvStatus {
        latch_core::net::CvStatus::Ready
    }

    fn cv_process(&mut self, node: &str, op: &str, params: &Value, source: &Value, w: u32, h: u32) -> Ticket {
        self.cv.process(self.gfx.as_deref_mut(), node, (op, params), source, (w, h))
    }

    fn cv_answer(&mut self, ticket: Ticket) -> Option<Result<latch_core::net::CvAnswer, String>> {
        self.cv.answer(ticket)
    }

    fn cv_frame_start(&mut self) {
        self.cv.frame_start(self.gfx.as_deref_mut());
    }

    fn cv_dispose(&mut self, node: &str) {
        self.cv.dispose(self.gfx.as_deref_mut(), node);
    }

    fn cv_dispose_all(&mut self) {
        self.cv.dispose_all(self.gfx.as_deref_mut());
    }

    fn memory_host(&mut self) -> Option<&mut dyn latch_core::host::MemoryHost> {
        match &mut self.memories {
            Some(h) => Some(h.as_mut()),
            None => None,
        }
    }

    fn live2d_host(&mut self) -> Option<&mut dyn latch_core::host::Live2dHost> {
        match &mut self.live2d {
            Some(h) => Some(h.as_mut()),
            None => None,
        }
    }

    fn ffmpeg_host(&mut self) -> Option<&mut dyn latch_core::host::FfmpegHost> {
        match &mut self.ffmpeg {
            Some(h) => Some(h.as_mut()),
            None => None,
        }
    }

    fn recorder_host(&mut self) -> Option<&mut dyn latch_core::host::RecorderHost> {
        match &mut self.recorder {
            Some(h) => Some(h.as_mut()),
            None => None,
        }
    }

    fn emulator(&mut self, node: &str) -> Option<latch_core::net::Emulator> {
        self.emulators.as_mut()?.state(node)
    }

    fn emulator_call(&mut self, node: &str, what: &str) {
        if let Some(h) = self.emulators.as_mut() {
            h.call(node, what);
        }
    }

    fn emulator_input(&mut self, node: &str, seat: u32, index: u32, value: f64) {
        if let Some(h) = self.emulators.as_mut() {
            h.input(node, seat, index, value);
        }
    }

    /// The game's picture is a stream numbered with the cameras, its newest frame handed to the
    /// renderer as a camera's, drawn from its `video#<n>`.
    fn emulator_canvas(&mut self, node: &str) -> Option<(latch_value::Value, f64, f64)> {
        let h = self.emulators.as_mut()?;
        let n = match self.emulator_streams.get(node) {
            Some(&n) => n,
            None => {
                self.streams_made += 1;
                self.emulator_streams.insert(node.to_owned(), self.streams_made);
                self.streams_made
            }
        };
        if let (Some(f), Some(g)) = (h.picture(node), self.gfx.as_mut()) {
            g.camera_frame(n, f.width, f.height, &f.rgba);
        }
        let (w, h) = h.size(node);
        (w > 0 && h > 0).then(|| {
            let video = latch_core::net::Camera { n, width: w, height: h }.video();
            (video, f64::from(w), f64::from(h))
        })
    }

    fn emulator_audio(&mut self, node: &str) -> Option<String> {
        if !cfg!(feature = "audio") {
            return None;
        }
        self.emulator_streams.get(node).map(|n| format!("emulator#{n}"))
    }

    fn emulator_teardown(&mut self, node: &str, remove: bool) {
        if let Some(h) = self.emulators.as_mut() {
            h.teardown(node, remove);
        }
        if let Some(n) = self.emulator_streams.remove(node)
            && let Some(g) = self.gfx.as_mut()
        {
            g.camera_gone(n);
        }
    }

    fn screen_awake(&mut self, hold: bool) {
        if hold {
            self.awake.push(crate::awake::Awake::hold());
        } else {
            self.awake.pop();
        }
    }

    fn geo_watch(&mut self, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32> {
        self.geo.watch(precise, maximum_age, timeout)
    }

    fn geo_clear(&mut self, watch: u32) {
        self.geo.clear(watch);
    }

    fn geo_events(&mut self, watch: u32) -> Vec<latch_core::net::GeoEvent> {
        self.geo.events(watch)
    }

    /// The share's first frame goes to the renderer at once, as a camera's does.
    fn display_open(&mut self) -> Result<latch_core::net::Display, (String, String)> {
        #[cfg(feature = "screen")]
        {
            let stream = self.screens.open(self.streams_made + 1)?;
            self.streams_made = stream.n;
            if let Some(g) = self.gfx.as_mut() {
                self.screens.fresh(|n, w, h, rgba| g.camera_frame(n, w, h, rgba));
            }
            // A whole screen, without its sound (capturing the system's sound is not built yet).
            Ok(latch_core::net::Display { stream, surface: "monitor".into(), audio: false })
        }
        #[cfg(not(feature = "screen"))]
        Err(("Error".into(), "This browser can't share the screen".into()))
    }

    fn display_ended(&mut self, display: u32) -> bool {
        #[cfg(feature = "screen")]
        {
            self.screens.take_ended(display)
        }
        #[cfg(not(feature = "screen"))]
        {
            let _ = display;
            false
        }
    }

    fn display_close(&mut self, display: u32) {
        #[cfg(feature = "screen")]
        self.screens.close(display);
        if let Some(g) = self.gfx.as_mut() {
            g.camera_gone(display);
        }
    }

    fn camera_close(&mut self, camera: u32) {
        #[cfg(feature = "camera")]
        self.cameras.close(camera);
        // A camera from a file is a video.
        if let Some(v) = self.videos.as_mut() {
            v.close(camera);
        }
        if let Some(g) = self.gfx.as_mut() {
            g.camera_gone(camera);
        }
    }

    fn gfx(&mut self) -> Option<&mut dyn latch_core::gfx::Gfx> {
        match &mut self.gfx {
            Some(g) => Some(g.as_mut()),
            None => None,
        }
    }

    fn busy(&self) -> bool {
        !self.lingering.is_empty()
    }

    /// Into the folder, at once.
    fn asset_add(&mut self, name: &str, _mime: &str, bytes: &[u8]) -> Ticket {
        let added = self.assets.add(name, bytes);
        self.assets_added.add(added)
    }

    fn asset_added(&mut self, ticket: Ticket) -> Option<Result<String, String>> {
        self.assets_added.remove(ticket)
    }

    fn save_file(&mut self, name: &str, bytes: &[u8]) {
        self.downloads.save(name, bytes);
    }

    fn file_picked_up_front(&self, node: &str) -> bool {
        self.picks.contains_key(node)
    }

    /// The node's `--pick`, read; none, the picker is cancelled. A file that can't be read is
    /// said once on stderr too: nothing on the node shows it (the app shows it on the button).
    fn file_open(&mut self, node: &str, _extensions: &[String]) -> Result<Option<PickedFile>, String> {
        if !self.picks.contains_key(node) {
            return Ok(None);
        }
        self.read_picked(node).map(Some).inspect_err(|e| eprintln!("latch: --pick {node}: {e}"))
    }

    fn file_read(&mut self, node: &str, _name: &str) -> Result<PickedFile, String> {
        self.read_picked(node)
    }

    /// In place where the node has a `--pick`; elsewhere each Save downloads (`--out`).
    fn file_saves_in_place(&self, node: &str) -> bool {
        self.picks.contains_key(node)
    }

    fn file_save_pick(&mut self, node: &str, _suggested: &str) -> Result<Option<String>, String> {
        match self.picks.get(node) {
            Some(path) => {
                crate::assets::create_picked(path).map(Some).inspect_err(|e| eprintln!("latch: --pick {node}: {e}"))
            }
            None => Ok(None),
        }
    }

    fn file_write(&mut self, node: &str, _name: &str, bytes: &[u8], check: bool) -> Result<(), String> {
        let path = self.picks.get(node).ok_or_else(|| FILE_GONE.to_owned())?;
        crate::assets::write_picked(path, bytes, check)
    }

    fn object_url(&mut self, blob: &Value) -> String {
        match blob {
            Value::Blob(b) => self.assets.hold(b),
            _ => String::new(),
        }
    }

    fn object_url_revoke(&mut self, url: &str) {
        self.assets.revoke(url);
    }

    /// The folder's file, answered at once and taken by the node's next poll.
    fn asset_ask(&mut self, id: &str) -> Ticket {
        let url = self.assets.url(id);
        self.asset_answers.add(url)
    }

    fn asset_answer(&mut self, ticket: Ticket) -> Option<Option<String>> {
        self.asset_answers.remove(ticket)
    }

    fn asset_name(&mut self, id: &str) -> Option<String> {
        match self.assets.file(id) {
            Some(path) => Some(path.file_name()?.to_string_lossy().into_owned()),
            None => latch_core::net::sample_file(id).map(str::to_owned),
        }
    }

    fn aside(&mut self, work: Box<dyn FnOnce() + Send>) {
        latch_workers::run(work);
    }

    fn model_parse(&mut self, format: ModelFormat, file: Vec<u8>, path: &str) -> Ticket {
        let slot: Slot<Result<ModelFile, String>> = Arc::default();
        let ticket = self.model_files.add(slot.clone());
        let Some(reader) = self.model_reader.clone() else {
            *slot.lock().unwrap_or_else(|e| e.into_inner()) = NoNet.model_parsed(0);
            return ticket;
        };
        let path = path.to_owned();
        let read = {
            let slot = slot.clone();
            move || {
                let model = reader.read(format, &file, &path);
                *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(model);
            }
        };
        // (The loaders walk a deep scene, and a script engine's stack is the thread's.)
        let thread = std::thread::Builder::new().name("latch-model".into()).stack_size(8 << 20).spawn(read);
        if let Err(e) = thread {
            *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(Err(e.to_string()));
        }
        ticket
    }

    fn model_parsed(&mut self, ticket: Ticket) -> Option<Result<ModelFile, String>> {
        take_filed(&mut self.model_files, ticket)
    }

    /// Decoded beside the frame: a `data:` URL or the library's file by the workers, a network picture on
    /// a thread of its own, which waits. Cross Origin isn't checked: a native host has no origin.
    fn image_load(&mut self, url: &str, _cross_origin: Option<&str>) -> Ticket {
        self.pictures_made += 1;
        let slot: Slot<Decoded> = Arc::new(Mutex::new(None));
        let ticket = self.pictures.add((self.pictures_made, slot.clone()));
        let decode =
            |bytes: Result<Vec<u8>, String>| bytes.ok().and_then(|b| crate::assets::decode_picture(&b).ok()).ok_or(());
        // (A picture named without its site is on the page's, as the app's samples are.)
        let absolute = url::Url::parse(&self.page_url()).and_then(|page| page.join(url)).map(String::from);
        match (self.assets.local(url), absolute) {
            (Some(bytes), _) => latch_workers::run(move || {
                let picture = decode(bytes);
                *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(picture);
            }),
            (None, Ok(absolute)) if !url.is_empty() && absolute.starts_with("http") => {
                std::thread::spawn(move || {
                    let picture = decode(get_bytes(&absolute));
                    *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(picture);
                });
            }
            // An empty URL, or one no host here serves: the `error` event.
            _ => *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(Err(())),
        }
        ticket
    }

    fn image_loaded(&mut self, ticket: Ticket) -> Option<PictureLoad> {
        let (n, slot) = self.pictures.get(ticket)?;
        let n = *n;
        let filed = slot.lock().unwrap_or_else(|e| e.into_inner()).take()?;
        self.pictures.remove(ticket);
        Some(match filed {
            Ok((width, height, rgba)) => {
                if let Some(g) = self.gfx.as_deref_mut() {
                    g.picture_pixels(n, width, height, rgba);
                }
                PictureLoad::Loaded(Picture { n, width, height })
            }
            Err(()) => PictureLoad::Failed,
        })
    }

    /// The thread runs on to its end and files it where no one looks.
    fn image_cancel(&mut self, ticket: Ticket) {
        self.pictures.remove(ticket);
    }

    /// By the workers (the type isn't looked at: Chrome goes by the bytes).
    fn bitmap_decode(&mut self, _kind: &str, bytes: &[u8]) -> Ticket {
        let slot: Slot<Decoded> = Arc::default();
        let (bytes, filed) = (bytes.to_vec(), slot.clone());
        latch_workers::run(move || {
            let picture = crate::assets::decode_picture(&bytes).map_err(drop);
            *filed.lock().unwrap_or_else(|e| e.into_inner()) = Some(picture);
        });
        self.bitmaps.add(slot)
    }

    fn bitmap_decoded(&mut self, ticket: Ticket) -> Option<Option<Picture>> {
        let picture = take_filed(&mut self.bitmaps, ticket)?.ok().map(|(width, height, rgba)| {
            self.bitmaps_made += 1;
            let n = self.bitmaps_made;
            if let Some(g) = self.gfx.as_deref_mut() {
                g.bitmap_pixels(n, width, height, rgba);
            }
            Picture { n, width, height }
        });
        Some(picture)
    }

    fn store_get(&mut self, id: &str) -> Ticket {
        let read = self.store.get(id).map_or(StoreRead::Missing, StoreRead::Row);
        self.store_reads.add(read)
    }

    fn store_got(&mut self, ticket: Ticket) -> Option<StoreRead> {
        self.store_reads.remove(ticket)
    }

    fn store_put(&mut self, id: &str, value: &Value) {
        self.store.put(id, value);
    }

    fn store_delete(&mut self, id: &str) {
        self.store.delete(id);
    }

    #[cfg(feature = "gamepad")]
    fn gamepads(&mut self) -> Vec<Option<latch_core::net::Gamepad>> {
        self.gamepads.list()
    }

    /// No controllers without the feature (as a page without the Gamepad API), said once.
    #[cfg(not(feature = "gamepad"))]
    fn gamepads(&mut self) -> Vec<Option<latch_core::net::Gamepad>> {
        static SAID: std::sync::Once = std::sync::Once::new();
        SAID.call_once(|| eprintln!("latch: this latch was built without gamepads (cargo build --features gamepad)"));
        Vec::new()
    }

    #[cfg(feature = "ble")]
    fn ble_supported(&self) -> bool {
        true
    }

    #[cfg(feature = "ble")]
    fn ble_request(&mut self, options: &Value) -> latch_core::net::Reply<latch_core::net::BleDevice> {
        latch_core::net::Reply::Now(self.ble.request(options))
    }

    #[cfg(feature = "ble")]
    fn ble_get_devices(&mut self) -> latch_core::net::Reply<Vec<latch_core::net::BleDevice>> {
        latch_core::net::Reply::Now(Ok(self.ble.get_devices()))
    }

    #[cfg(feature = "ble")]
    fn ble_device_name(&self, device: &str) -> Option<String> {
        self.ble.device_name(device)
    }

    #[cfg(feature = "ble")]
    fn ble_connect(&mut self, device: &str) -> latch_core::net::Reply<()> {
        self.ble.connect(device)
    }

    #[cfg(feature = "ble")]
    fn ble_disconnect(&mut self, device: &str) {
        self.ble.disconnect(device);
    }

    #[cfg(feature = "ble")]
    fn ble_service(&mut self, device: &str, name: &Value) -> latch_core::net::Reply<String> {
        self.ble.service(device, name)
    }

    #[cfg(feature = "ble")]
    fn ble_services(&mut self, device: &str) -> latch_core::net::Reply<Vec<String>> {
        self.ble.services(device)
    }

    #[cfg(feature = "ble")]
    fn ble_characteristics(
        &mut self,
        device: &str,
        service: &str,
    ) -> latch_core::net::Reply<Vec<(String, Vec<String>)>> {
        self.ble.characteristics(device, service)
    }

    #[cfg(feature = "ble")]
    fn ble_characteristic(
        &mut self,
        device: &str,
        service: &str,
        name: &Value,
    ) -> latch_core::net::Reply<(String, Vec<String>)> {
        self.ble.characteristic(device, service, name)
    }

    #[cfg(feature = "ble")]
    fn ble_notify(
        &mut self,
        device: &str,
        service: &str,
        characteristic: &str,
        on: bool,
    ) -> latch_core::net::Reply<()> {
        self.ble.notify(device, service, characteristic, on)
    }

    #[cfg(feature = "ble")]
    fn ble_write(
        &mut self,
        device: &str,
        service: &str,
        characteristic: &str,
        bytes: &[u8],
        kind: latch_core::net::BleWrite,
    ) -> latch_core::net::Reply<()> {
        self.ble.write(device, service, characteristic, bytes, kind)
    }

    #[cfg(feature = "ble")]
    fn ble_read(&mut self, device: &str, service: &str, characteristic: &str) -> latch_core::net::Reply<Vec<u8>> {
        self.ble.read(device, service, characteristic)
    }

    #[cfg(feature = "ble")]
    fn ble_listen(&mut self, device: &str) -> Ticket {
        self.ble.listen(device)
    }

    #[cfg(feature = "ble")]
    fn ble_heard(&mut self, listener: Ticket) -> Vec<latch_core::net::BleEvent> {
        self.ble.heard(listener)
    }

    #[cfg(feature = "ble")]
    fn ble_unlisten(&mut self, listener: Ticket) {
        self.ble.unlisten(listener);
    }

    #[cfg(feature = "ble")]
    fn ble_answer(&mut self, ticket: Ticket) -> Option<Result<latch_core::net::BleValue, latch_core::net::DomError>> {
        self.ble.answer(ticket)
    }

    #[cfg(feature = "ble")]
    fn ble_wait(
        &mut self,
        tickets: &[Ticket],
    ) -> Option<(Ticket, Result<latch_core::net::BleValue, latch_core::net::DomError>)> {
        self.ble.wait(tickets)
    }
}

impl Connection for LiveNet {
    fn protocol(&self) -> &str {
        match self.conns[self.selected].config {
            LiveConfig::Mqtt(_) => "mqtt",
            LiveConfig::Http(_) => "http",
            LiveConfig::WebSocket(_) => "websocket",
            LiveConfig::Clasp { .. } => "clasp",
            LiveConfig::AiEndpoint { .. } => "ai-endpoint",
        }
    }

    fn config(&self) -> Value {
        match &self.conns[self.selected].config {
            LiveConfig::Clasp { config, .. }
            | LiveConfig::Http(HttpConfig { config, .. })
            | LiveConfig::AiEndpoint { config, .. } => config.clone(),
            _ => Value::Undefined,
        }
    }

    fn status(&self) -> Status {
        self.conns[self.selected].status()
    }

    /// The adapter's state machine takes a connect only from disconnected or error.
    fn can_connect(&self) -> bool {
        matches!(self.status(), Status::Disconnected | Status::Error)
    }

    fn dial(&mut self) {
        let seq = self.seq.clone();
        let c = self.conn();
        if c.thread.as_ref().is_some_and(|t| !t.is_finished()) {
            return; // its thread reconnects on its own
        }
        let config = match &c.config {
            LiveConfig::Clasp { .. } => return,
            LiveConfig::AiEndpoint { .. } => {
                // `doConnect`: nothing to hold open; it checks the config, settling next frame.
                lock(&c.filed).status = Some(Status::Connecting);
                let i = self.selected;
                self.settling.push(i);
                return;
            }
            LiveConfig::WebSocket(w) => {
                lock(&c.filed).status = Some(Status::Connecting);
                let (tx, rx) = mpsc::channel();
                let (config, filed, stop) = (w.clone(), c.filed.clone(), c.stop.clone());
                c.outgoing = Some(tx);
                c.thread = Some(std::thread::spawn(move || run_ws(&config, &filed, &rx, &stop)));
                return;
            }
            LiveConfig::Mqtt(m) => m.clone(),
            LiveConfig::Http(h) => {
                // `doConnect`: a HEAD to the base URL, connected however it ends.
                lock(&c.filed).status = Some(Status::Connecting);
                let (filed, config) = (c.filed.clone(), h.config.clone());
                std::thread::spawn(move || {
                    let get = |k: &str| latch_value::object::get(&config, k).into_owned();
                    let timeout = match get("timeout") {
                        v if v.is_nullish() => Value::Num(10000.0),
                        v => v,
                    };
                    let head = Request {
                        url: to_js_string(&get("baseUrl")),
                        method: Value::Str("HEAD".into()),
                        headers: get("headers"),
                        body: None,
                        timeout,
                    };
                    if let Fetched::Failed(e) = send(&head) {
                        eprintln!("latch: [HTTP] HEAD check failed for {}, but proceeding: {e}", head.url);
                    }
                    lock(&filed).status = Some(Status::Connected);
                });
                return;
            }
        };
        let options = match config.options() {
            Ok(o) => o,
            Err(e) => {
                eprintln!("latch: {e}");
                lock(&c.filed).status = Some(Status::Error);
                return;
            }
        };
        let (client, connection) = Client::new(options, 64);
        lock(&c.filed).status = Some(Status::Connecting);
        let (filed, stop, delay) =
            (c.filed.clone(), c.stop.clone(), Duration::from_millis(config.reconnect_delay_ms.max(100)));
        let thread_client = client.clone();
        c.client = Some(client);
        c.thread = Some(std::thread::spawn(move || run(thread_client, connection, filed, seq, stop, delay)));
    }

    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        matches!(self.conns[self.selected].config, LiveConfig::Mqtt(_)).then_some(self as &mut dyn Mqtt)
    }

    fn http(&mut self) -> Option<&mut dyn Http> {
        matches!(self.conns[self.selected].config, LiveConfig::Http(_)).then_some(self as &mut dyn Http)
    }

    fn socket(&mut self) -> Option<&mut dyn Socket> {
        matches!(self.conns[self.selected].config, LiveConfig::WebSocket(_)).then_some(self as &mut dyn Socket)
    }

    fn ai_endpoint(&mut self) -> Option<&mut dyn AiEndpoint> {
        matches!(self.conns[self.selected].config, LiveConfig::AiEndpoint { .. }).then_some(self as &mut dyn AiEndpoint)
    }
}

impl LiveNet {
    /// AiEndpointAdapter's `doConnect` settling: connected once it has a URL and a model, an error
    /// (its message logged, as the connections store does) without.
    fn settle_ai_endpoints(&mut self) {
        for i in std::mem::take(&mut self.settling) {
            let c = &self.conns[i];
            let LiveConfig::AiEndpoint { id, config } = &c.config else { continue };
            let set = |k: &str| latch_value::object::get(config, k).truthy();
            let missing = if !set("baseUrl") {
                Some("Set the endpoint URL")
            } else if !set("model") {
                Some("Set the model name")
            } else {
                None
            };
            if let Some(why) = missing {
                eprintln!("latch: [AI Endpoint] {id}: {why}");
            }
            lock(&c.filed).status = Some(if missing.is_some() { Status::Error } else { Status::Connected });
        }
    }
}

/// AiEndpointAdapter's `stream`: the connection's chat, made at its first reply, starts it.
impl AiEndpoint for LiveNet {
    fn stream(&mut self, messages: &Value, opts: &Value) -> Ticket {
        let i = self.selected;
        let reply = self.replies.add(i);
        let host = self.chat_host.clone();
        let c = &mut self.conns[i];
        let LiveConfig::AiEndpoint { config, .. } = &c.config else {
            unreachable!("ai_endpoint() hands out AI Endpoints only")
        };
        let chat = c.chat.get_or_insert_with(|| match host {
            Some(h) => h.connect(config, Arc::new(crate::live_chat::UreqPost)),
            None => Box::new(NoChat::default()),
        });
        chat.stream(reply, messages, opts);
        reply
    }

    /// The adapter's `ask`, on a thread of its own (it waits for the whole answer).
    fn ask(&mut self, image_url: &str, question: &str, opts: &Value) -> Ticket {
        let i = self.selected;
        let reply = self.replies.add(i);
        let LiveConfig::AiEndpoint { config, .. } = &self.conns[i].config else {
            unreachable!("ai_endpoint() hands out AI Endpoints only")
        };
        let slot = Arc::new(Mutex::new(None));
        self.asks.insert(reply, slot.clone());
        if self.chat_host.is_none() {
            // As a stream on a host that gave no chat: it fails, nothing sent.
            *slot.lock().unwrap_or_else(std::sync::PoisonError::into_inner) =
                Some(Err(crate::chat::host::NO_CHAT.into()));
            return reply;
        }
        let (config, url, question, opts) = (config.clone(), image_url.to_owned(), question.to_owned(), opts.clone());
        let spawned = std::thread::Builder::new().name("latch-ai-ask".into()).spawn(move || {
            let answer = crate::chat::host::ask(&config, &crate::live_chat::UreqPost, &url, &question, &opts);
            *slot.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(answer);
        });
        if spawned.is_err()
            && let Some(slot) = self.asks.get(&reply)
        {
            *slot.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(Err("Failed to fetch".into()));
        }
        reply
    }
}

impl Socket for LiveNet {
    fn listen(&mut self) -> Listener {
        Mqtt::listen(self)
    }

    /// Not connected, the adapter throws and the node logs it: nothing is sent.
    fn send(&mut self, data: &Value) {
        let c = self.conn();
        if lock(&c.filed).status == Some(Status::Connected)
            && let Some(tx) = &c.outgoing
        {
            let _ = tx.send(write_payload(data));
        }
    }
}

/// A WebSocket connection's thread: connects (10 s at most, as the adapter waits), files text
/// messages as the adapter reads them, writes what the nodes send, and after a drop tries again
/// as `scheduleReconnect` does (`reconnectDelay` × the attempt, at most × 5), or stays in error
/// without `autoReconnect`.
fn run_ws(config: &WsConfig, filed: &Mutex<Filed>, outgoing: &mpsc::Receiver<String>, stop: &AtomicBool) {
    let mut attempts: u64 = 0;
    let mut told_binary = false;
    while !stop.load(Ordering::Relaxed) {
        let opened = open_ws(&config.url, &config.protocols);
        let mut ws = match opened {
            Ok(ws) => ws,
            Err(e) => {
                eprintln!("latch: websocket {}: {e}", config.id);
                lock(filed).status = Some(Status::Error);
                if !config.auto_reconnect {
                    return;
                }
                attempts += 1;
                lock(filed).status = Some(Status::Reconnecting);
                sleep_unless_stopped(Duration::from_millis(config.reconnect_delay_ms * attempts.min(5)), stop);
                continue;
            }
        };
        attempts = 0;
        // Whatever the nodes sent while it was down was refused then; none of it goes now.
        while outgoing.try_recv().is_ok() {}
        lock(filed).status = Some(Status::Connected);
        loop {
            if stop.load(Ordering::Relaxed) {
                let _ = ws.close(None);
                let _ = ws.flush();
                return;
            }
            while let Ok(text) = outgoing.try_recv() {
                let _ = ws.send(tungstenite::Message::text(text));
            }
            match ws.read() {
                Ok(tungstenite::Message::Text(t)) => {
                    let message = Message { topic: None, data: read_payload(t.as_bytes()) };
                    for kept in lock(filed).listening.values_mut() {
                        kept.push(message.clone());
                    }
                }
                Ok(tungstenite::Message::Binary(_)) => {
                    if !told_binary {
                        eprintln!(
                            "latch: websocket {}: binary messages (a Blob in the browser) are skipped",
                            config.id
                        );
                        told_binary = true;
                    }
                }
                Ok(_) => {}
                Err(e) if idle(&e) => {}
                Err(_) => break,
            }
        }
        if !config.auto_reconnect {
            lock(filed).status = Some(Status::Error);
            return;
        }
        attempts += 1;
        lock(filed).status = Some(Status::Reconnecting);
        sleep_unless_stopped(Duration::from_millis(config.reconnect_delay_ms * attempts.min(5)), stop);
    }
}

/// The certificates every TLS connection trusts: the system's, as the browser's are; with
/// `SSL_CERT_FILE` (or `SSL_CERT_DIR`) set, those instead (`rustls-native-certs` reads them), for
/// a private CA. Read once.
fn native_roots() -> &'static [rustls::pki_types::CertificateDer<'static>] {
    static ROOTS: std::sync::OnceLock<Vec<rustls::pki_types::CertificateDer<'static>>> = std::sync::OnceLock::new();
    ROOTS.get_or_init(|| rustls_native_certs::load_native_certs().certs)
}

/// The same roots for HTTP fetches (ureq would bring Mozilla's own), or ureq's when the system
/// gave none.
pub(crate) fn fetch_tls() -> ureq::tls::TlsConfig {
    static ROOTS: std::sync::OnceLock<Option<Arc<Vec<ureq::tls::Certificate<'static>>>>> = std::sync::OnceLock::new();
    let roots = ROOTS.get_or_init(|| {
        let certs: Vec<_> =
            native_roots().iter().map(|c| ureq::tls::Certificate::from_der(c.as_ref()).to_owned()).collect();
        (!certs.is_empty()).then(|| Arc::new(certs))
    });
    match roots {
        Some(certs) => {
            ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::Specific(certs.clone())).build()
        }
        None => ureq::tls::TlsConfig::default(),
    }
}

/// The TLS settings every secure connection shares (`mqtts`, MQTT over `wss`, `wss://` sockets),
/// on [`native_roots`]. Built once.
fn tls() -> Result<Arc<rustls::ClientConfig>, String> {
    static CONFIG: std::sync::OnceLock<Result<Arc<rustls::ClientConfig>, String>> = std::sync::OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let mut roots = rustls::RootCertStore::empty();
            let (added, _) = roots.add_parsable_certificates(native_roots().iter().cloned());
            if added == 0 {
                return Err("no trusted certificates to check a TLS server with (SSL_CERT_FILE?)".into());
            }
            // The provider named outright: with more than one in the build, rustls won't pick.
            let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
            let config = rustls::ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .map_err(|e| e.to_string())?
                .with_root_certificates(roots)
                .with_no_client_auth();
            Ok(Arc::new(config))
        })
        .clone()
}

type Ws = tungstenite::WebSocket<tungstenite::stream::MaybeTlsStream<std::net::TcpStream>>;

/// Open a `ws://` or `wss://` socket (10 s at most to connect), reading in short slices
/// afterwards so the same thread can write.
fn open_ws(url: &str, protocols: &[String]) -> Result<Ws, String> {
    use tungstenite::client::IntoClientRequest;
    use tungstenite::stream::MaybeTlsStream;
    let secure = url.starts_with("wss://");
    if !secure && !url.starts_with("ws://") {
        return Err(format!("{url}: not a ws:// or wss:// URL"));
    }
    let mut request = url.into_client_request().map_err(|e| e.to_string())?;
    if !protocols.is_empty() {
        let value = protocols.join(", ").parse().map_err(|_| "bad subprotocols".to_owned())?;
        request.headers_mut().insert("Sec-WebSocket-Protocol", value);
    }
    let uri = request.uri();
    let default_port = if secure { 443 } else { 80 };
    let addr = format!("{}:{}", uri.host().unwrap_or("localhost"), uri.port_u16().unwrap_or(default_port));
    let addrs = std::net::ToSocketAddrs::to_socket_addrs(&addr).map_err(|e| e.to_string())?;
    let tcp = addrs
        .into_iter()
        .find_map(|a| std::net::TcpStream::connect_timeout(&a, Duration::from_secs(10)).ok())
        .ok_or_else(|| format!("{addr}: can't connect"))?;
    tcp.set_read_timeout(Some(Duration::from_secs(10))).map_err(|e| e.to_string())?;
    let (ws, _) = if secure {
        let connector = tungstenite::Connector::Rustls(tls()?);
        tungstenite::client_tls_with_config(request, tcp, None, Some(connector)).map_err(|e| e.to_string())?
    } else {
        tungstenite::client(request, MaybeTlsStream::Plain(tcp)).map_err(|e| e.to_string())?
    };
    let tcp = match ws.get_ref() {
        MaybeTlsStream::Plain(s) => s,
        MaybeTlsStream::Rustls(s) => s.get_ref(),
        _ => unreachable!("only plain and rustls streams are made"),
    };
    tcp.set_read_timeout(Some(Duration::from_millis(20))).map_err(|e| e.to_string())?;
    Ok(ws)
}

/// A read that found nothing yet (the short timeout), rather than a failure.
fn idle(e: &tungstenite::Error) -> bool {
    matches!(e, tungstenite::Error::Io(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut))
}

/// A node's own socket (OSC's `new WebSocket(url)`): its thread files the events its handlers
/// would get; once the node closes it, nothing more.
struct OwnSocket {
    events: Arc<Mutex<Vec<SocketEvent>>>,
    closed: Arc<AtomicBool>,
    outgoing: mpsc::Sender<Vec<u8>>,
}

fn run_own_socket(
    url: &str,
    protocols: &[String],
    events: &Mutex<Vec<SocketEvent>>,
    closed: &AtomicBool,
    outgoing: &mpsc::Receiver<Vec<u8>>,
) {
    let file = |e: SocketEvent| {
        if !closed.load(Ordering::Relaxed) {
            events.lock().unwrap_or_else(|e| e.into_inner()).push(e);
        }
    };
    let mut ws = match open_ws(url, protocols) {
        Ok(ws) => ws,
        Err(e) => {
            eprintln!("latch: websocket {url}: {e}");
            file(SocketEvent::Error);
            file(SocketEvent::Close);
            return;
        }
    };
    file(SocketEvent::Open);
    let mut told_text = false;
    loop {
        // Read before what's outgoing: what was sent before the close still goes, as in a browser.
        let closing = closed.load(Ordering::Acquire);
        while let Ok(bytes) = outgoing.try_recv() {
            let _ = ws.send(tungstenite::Message::binary(bytes));
        }
        if closing {
            let _ = ws.close(None);
            let _ = ws.flush();
            return;
        }
        match ws.read() {
            Ok(tungstenite::Message::Binary(b)) => file(SocketEvent::Message(b.to_vec())),
            Ok(tungstenite::Message::Text(_)) => {
                if !told_text {
                    eprintln!("latch: websocket {url}: text messages are skipped (the node reads binary frames)");
                    told_text = true;
                }
            }
            Ok(tungstenite::Message::Close(_)) | Err(tungstenite::Error::ConnectionClosed) => {
                file(SocketEvent::Close);
                return;
            }
            Ok(_) => {}
            Err(e) if idle(&e) => {}
            Err(_) => {
                file(SocketEvent::Error);
                file(SocketEvent::Close);
                return;
            }
        }
    }
}

fn sleep_unless_stopped(total: Duration, stop: &AtomicBool) {
    let began = std::time::Instant::now();
    while began.elapsed() < total && !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(20));
    }
}

impl LiveNet {
    /// Send what `http_conn` built (or file what it threw) as request `ticket`'s answer.
    fn answer(&mut self, built: Result<Request, String>) -> Ticket {
        let slot = Arc::new(Mutex::new(None));
        let ticket = self.answers.add(slot.clone());
        match built {
            Ok(request) => {
                std::thread::spawn(move || {
                    let answer = http_conn::reply(send(&request));
                    *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(answer);
                });
            }
            Err(e) => *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(Err(e)),
        }
        ticket
    }

    /// The selected HTTP connection's config, and whether it is connected.
    fn http_config(&self) -> Value {
        let c = &self.conns[self.selected];
        let LiveConfig::Http(h) = &c.config else { unreachable!("http() hands out HTTP connections only") };
        h.config.clone()
    }
}

impl Http for LiveNet {
    fn request(&mut self, method: &Value, path: &Value, headers: &Value, body: &Value) -> Ticket {
        let config = self.http_config();
        self.answer(http_conn::request(&config, method, path, headers, body))
    }

    fn execute_template(&mut self, template: &Value, params: &Value, opts: &Value) -> Ticket {
        let config = self.http_config();
        self.answer(http_conn::execute_template(&config, template, params, opts))
    }
}

/// A topic as the adapter would pass it on: a string. Anything else mqtt.js refuses.
fn topic_text(topic: &Value) -> Option<&str> {
    match topic {
        Value::Str(s) if !s.is_empty() => Some(s),
        _ => None,
    }
}

impl Mqtt for LiveNet {
    fn subscribe(&mut self, topic: &Value, q: &Value) {
        let Some(topic) = topic_text(topic) else { return };
        let q = qos(q);
        let c = self.conn();
        let mut f = lock(&c.filed);
        f.subscriptions.retain(|(t, _)| t != topic);
        f.subscriptions.push((topic.to_owned(), q));
        if f.status == Some(Status::Connected)
            && let Some(client) = &c.client
        {
            let _ = client.try_subscribe(topic, q);
        }
    }

    fn unsubscribe(&mut self, topic: &Value) {
        let Some(topic) = topic_text(topic) else { return };
        let c = self.conn();
        let mut f = lock(&c.filed);
        f.subscriptions.retain(|(t, _)| t != topic);
        if f.status == Some(Status::Connected)
            && let Some(client) = &c.client
        {
            let _ = client.try_unsubscribe(topic);
        }
    }

    fn listen(&mut self) -> Listener {
        let n = self.listeners.len() as Listener;
        self.listeners.push(self.selected);
        lock(&self.conn().filed).listening.insert(n, Vec::new());
        n
    }

    /// Not connected, the adapter throws and the node logs it: the ticket then never settles.
    fn publish(&mut self, topic: &Value, data: &Value, q: &Value) -> Ticket {
        // A publish that can't go out never settles, so only one that does is kept (a node
        // publishing every frame to a broker that's down would otherwise pile them up).
        let ticket = self.tickets.reserve();
        let seq = self.seq.clone();
        let c = &self.conns[self.selected];
        let mut f = lock(&c.filed);
        let (Some(topic), Some(client), Some(Status::Connected)) = (topic_text(topic), &c.client, f.status) else {
            return ticket;
        };
        self.tickets.keep(ticket, self.selected);
        let q = qos(q);
        // Queued before the request, so the thread can't see the packet before the ticket.
        f.queued.push_back((ticket, q));
        if let Err(e) = client.try_publish(topic, q, false, write_payload(data)) {
            f.queued.pop_back();
            f.settled.insert(ticket, Settled { seq: seq.fetch_add(1, Ordering::Relaxed), result: Err(e.to_string()) });
        }
        ticket
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    /// `ws.send(...); ws.close()`: what was sent goes before the close (a CLASP sender's goodbye).
    #[test]
    fn a_closed_socket_sends_what_it_was_given_first() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut ws = tungstenite::accept(listener.accept().unwrap().0).unwrap();
            std::iter::from_fn(|| ws.read().ok()).filter(|m| m.is_binary()).map(|m| m.into_data().to_vec()).collect()
        });
        let (tx, rx) = mpsc::channel();
        tx.send(b"goodbye".to_vec()).unwrap();
        run_own_socket(&url, &[], &Mutex::default(), &AtomicBool::new(true), &rx);
        let heard: Vec<Vec<u8>> = server.join().unwrap();
        assert_eq!(heard, [b"goodbye".to_vec()]);
    }

    /// AI Endpoints are kept from a connections file; one dialled is connecting until the next
    /// frame starts, then connected with a URL and a model or an error without (`doConnect`).
    /// Without a chat host, a reply fails saying so, once, and is forgotten.
    #[test]
    fn a_fetch_takes_a_file_of_any_size() {
        const SIZE: usize = 11 << 20;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/big.glb", listener.local_addr().unwrap());
        let served = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut client, _) = listener.accept().unwrap();
            let _ = client.read(&mut [0; 4096]).unwrap();
            write!(client, "HTTP/1.1 200 OK\r\nContent-Length: {SIZE}\r\n\r\n").unwrap();
            client.write_all(&vec![7; SIZE]).unwrap();
        });
        let request = Request {
            url,
            method: Value::Undefined,
            headers: Value::object(latch_value::Map::new()),
            body: None,
            timeout: Value::Undefined,
        };
        let Fetched::Response { status, body, .. } = send(&request) else { panic!("no answer") };
        assert_eq!((status, body.len()), (200.0, SIZE));
        served.join().unwrap();
    }

    #[test]
    fn an_ai_endpoint_connects_as_the_adapter_does() {
        let file = r#"[
            {"id": "ai", "protocol": "ai-endpoint", "api": "openai", "baseUrl": "http://localhost:11434/v1", "model": "m"},
            {"id": "no-url", "protocol": "ai-endpoint", "api": "openai", "baseUrl": "", "model": "m"},
            {"id": "no-model", "protocol": "ai-endpoint", "api": "openai", "baseUrl": "http://x", "model": ""}
        ]"#;
        let (configs, skipped) = read_connections(file).unwrap();
        assert!(skipped.is_empty());
        let mut net = LiveNet::new(configs);
        for id in ["ai", "no-url", "no-model"] {
            let c = net.connection(id).unwrap();
            assert_eq!((c.protocol(), c.status()), ("ai-endpoint", Status::Disconnected));
            assert!(c.ai_endpoint().is_some() && c.http().is_none());
            c.dial();
            assert_eq!(c.status(), Status::Connecting);
        }
        net.frame(0.0);
        let status = |net: &mut LiveNet, id: &str| net.connection(id).unwrap().status();
        assert_eq!(status(&mut net, "ai"), Status::Connected);
        assert_eq!(status(&mut net, "no-url"), Status::Error);
        assert_eq!(status(&mut net, "no-model"), Status::Error);
        let none = Value::Undefined;
        let reply = net.connection("ai").unwrap().ai_endpoint().unwrap().stream(&none, &none);
        assert_eq!(net.chat(reply), vec![ChatStep::Failed(crate::chat::host::NO_CHAT.into())]);
        assert_eq!(net.chat(reply), Vec::new());
        assert!(net.replies.get(reply).is_none());
        // Replies are numbered apart: a second one is another number; aborting it forgets it.
        let next = net.connection("ai").unwrap().ai_endpoint().unwrap().stream(&none, &none);
        assert_ne!(next, reply);
        net.chat_abort(next);
        assert!(net.replies.get(next).is_none());
        assert_eq!(net.chat(next), Vec::new());
    }

    #[test]
    fn stores_table_keeps_rows_for_the_run() {
        let mut net = LiveNet::new(Vec::new());
        let missing = net.store_get("*\u{1f}k");
        net.store_put("*\u{1f}k", &Value::Num(3.0));
        let found = net.store_get("*\u{1f}k");
        net.store_delete("*\u{1f}k");
        let gone = net.store_get("*\u{1f}k");
        // Each read is the row as it stood when asked, taken once.
        assert_eq!(net.store_got(missing), Some(StoreRead::Missing));
        assert_eq!(net.store_got(found), Some(StoreRead::Row(Value::Num(3.0))));
        assert_eq!(net.store_got(found), None);
        assert_eq!(net.store_got(gone), Some(StoreRead::Missing));
    }

    #[test]
    fn a_username_goes_to_the_broker_and_none_sends_no_login() {
        let config = |user: &str| {
            let j = serde_json::json!({ "id": "m", "transport": "mqtt", "host": "h", "port": 1883, "username": user, "password": "pw" });
            MqttConfig::from_json(&j).unwrap().options().unwrap()
        };
        let login = config("ada").credentials().unwrap();
        assert_eq!((login.username.as_str(), login.password.as_str()), ("ada", "pw"));
        assert!(config("").credentials().is_none());
    }

    #[test]
    fn lingering_work_runs_between_frames_until_done() {
        let mut net = LiveNet::new(Vec::new());
        assert!(!net.busy());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s = seen.clone();
        net.linger(Box::new(move |_, now| {
            s.lock().unwrap().push(now);
            now < 32.0
        }));
        assert!(net.busy(), "a Stop's drain waits for it");
        net.between_frames(16.0);
        net.between_frames(32.0);
        assert!(!net.busy());
        net.between_frames(48.0);
        assert_eq!(*seen.lock().unwrap(), [16.0, 32.0], "done: not run again");
    }

    #[test]
    fn a_request_without_a_method_is_a_get() {
        assert_eq!(method_name(&Value::Undefined), "GET");
        assert_eq!(method_name(&Value::Str("post".into())), "POST");
        assert_eq!(method_name(&Value::Str("Patch".into())), "Patch");
    }

    #[test]
    fn tickets_count_up_and_forget_what_is_done() {
        let mut t = Tickets::default();
        assert_eq!((t.add('a'), t.reserve(), t.add('c')), (0, 1, 2));
        assert_eq!(t.get(1), None, "a reserved number keeps nothing");
        assert_eq!(t.remove(0), Some('a'));
        assert_eq!(t.add('d'), 3, "numbers aren't reused");
        assert_eq!(t.open.len(), 2);
    }

    #[test]
    fn a_filed_end_is_taken_once_then_forgotten() {
        let mut t: Tickets<Slot<u8>> = Tickets::default();
        let slot: Slot<u8> = Arc::default();
        let n = t.add(slot.clone());
        assert_eq!(take_filed(&mut t, n), None);
        assert_eq!(t.open.len(), 1, "kept while it runs");
        *slot.lock().unwrap() = Some(7);
        assert_eq!(take_filed(&mut t, n), Some(7));
        assert!(t.open.is_empty());
        assert_eq!(take_filed(&mut t, n), None);
    }

    #[test]
    fn the_host_keeps_nothing_once_its_done() {
        let mqtt = MqttConfig::from_json(&serde_json::json!({ "id": "m", "host": "127.0.0.1", "port": 1 })).unwrap();
        let mut net = LiveNet::new(vec![LiveConfig::Mqtt(mqtt)]);

        // A socket that can't connect ends with an error and a close, and is forgotten with them.
        let s = net.socket_open("ws://127.0.0.1:1", None);
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut seen = Vec::new();
        while !seen.iter().any(|e| matches!(e, SocketEvent::Close)) {
            assert!(Instant::now() < deadline, "no close; saw {} events", seen.len());
            seen.extend(net.socket_events(s));
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(matches!(seen[..], [SocketEvent::Error, SocketEvent::Close]));
        assert!(net.own_sockets.open.is_empty());

        // One the node closes, at once.
        let s = net.socket_open("ws://127.0.0.1:1", None);
        net.socket_close(s);
        assert!(net.own_sockets.open.is_empty());
        assert!(net.socket_events(s).is_empty());

        // A fetch without a timeout waits for a slow answer; one with a timeout gives up first.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                std::thread::spawn(move || {
                    use std::io::{Read, Write};
                    let mut stream = stream;
                    let mut buf = [0; 1024];
                    let _ = stream.read(&mut buf);
                    std::thread::sleep(Duration::from_millis(300));
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
                });
            }
        });
        let slow = |timeout| Request {
            url: format!("http://127.0.0.1:{port}/"),
            method: Value::Str("GET".into()),
            headers: Value::Null,
            body: None,
            timeout,
        };
        assert!(matches!(send(&slow(Value::Undefined)), Fetched::Response { status: 200.0, .. }));
        assert_eq!(send(&slow(Value::Num(50.0))), Fetched::TimedOut);
        assert_eq!(timeout_of(&Value::Num(0.0)), Some(Duration::from_millis(1)));

        // A cancelled fetch.
        let f = net.fetch(Request {
            url: "http://127.0.0.1:1/".into(),
            method: Value::Str("GET".into()),
            headers: Value::Null,
            body: None,
            timeout: Value::Null,
        });
        net.cancel(f);
        assert!(net.fetches.open.is_empty());

        // A publish on a connection that isn't up never settles, so isn't kept.
        let topic = Value::Str("t".into());
        let mqtt = net.connection("m").unwrap().mqtt().unwrap();
        let tickets = [0; 3].map(|_| mqtt.publish(&topic, &Value::Num(1.0), &Value::Num(0.0)));
        assert_eq!(tickets, [0, 1, 2]);
        assert!(net.tickets.open.is_empty());
    }
}
