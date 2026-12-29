//! `latch`: play a LATCH flow without the app, or run it headless.
//!
//! ```text
//! latch play [<show>] [run's options]           plays a show, its outputs in windows
//! latch export <show> --to <folder>            makes a show a program of its own
//! latch check <flow.latch>                     what would run, what can't, and why
//! latch run <flow.latch> [--frames N] [--fps F] [--seed N] [--only id,id] [--allow-missing]
//!                         [--realtime] [--connections <file>] [--serial <port>] [--ble <device>]
//!                         [--stream-deck <serial|model|any>] [--assets <dir>] [--out <dir>] [--data <dir>]
//!                         [--pick <node>=<path>] [--png <dir>] [--wav <file>] [--camera <file>]
//!                         [--screen main|<n>] [--press <node>:<button>] [--position <lat>,<lon>]
//!                         [--allow-kokoro]
//!                         [--window [node,...]] [--fullscreen] [--kiosk] [--display <x>,<y>]
//! ```
//!
//! `play` plays a show: a folder with a flow and what it plays with (`show.rs` lists what's in one),
//! or a flow file alone; given none, the show that came with this `latch`: in its app (`packed.rs`), or
//! in a `show/` folder beside it. It shows the
//! flow's Main Output in a window, or the windows its `show.json` names; a flow without one plays
//! with none. It runs on the wall clock until its window closes, a `stop` line comes on stdin, or
//! it's asked to end (Ctrl-C, a system shutdown), and says on stdout what happens, not each frame's
//! outputs (`events.rs`). `run`'s options go after the show, and win over what it says.
//!
//! `export` copies this `latch` with the show beside it, to open and play anywhere with nothing
//! installed: an app on a Mac, a folder on Windows and Linux (`export.rs`). `--player` makes it for
//! another system, from that system's player (`native/stage-player.sh`). It prints what it made.
//!
//! `run` prints one JSON line per frame: `{"frame":1,"t":0.016…,"outputs":{node:{port:value}}}`,
//! values written as `JSON.stringify` would write them, plus `"errors":{node:message}` for nodes
//! that threw that frame. The clock is simulated (frame k runs at k/fps seconds) and random nodes
//! draw from a generator seeded with `--seed` (0 by default), so a run is reproducible. Only
//! natively ported nodes run; `--allow-missing` runs a flow anyway, with the
//! other nodes producing nothing (as a node with no executor does in the app).
//!
//! `--realtime` runs frames at `--fps` on the wall clock instead (`--frames 0`: until stopped),
//! on the real network: HTTP Request fetches its direct URLs, OSC dials its own WebSocket bridge.
//! `--connections` gives the flow its connections, as the app's connections panel does: a JSON
//! list of connection configs in the app's shape (`services/connections/types.ts`), as the app
//! exports them. MQTT, HTTP and WebSocket connections run so far. It implies `--realtime`.
//!
//! `--serial` is the port a Serial Port node opens: a path (`/dev/ttyUSB0`, `COM3`), or a USB
//! interface wherever it's plugged in (`usb:0403:6001`, with `:<serial number>` to tell it from
//! another). In the app the browser asks which; here every Serial Port node gets this one. DMX Out takes it as its
//! interface at its first frame, as if Choose interface… had been clicked (it sends Stop's
//! blackout as the run ends). It implies `--realtime`. MIDI nodes find their ports by the name
//! they saved, as in the app.
//!
//! `--ble` is the Bluetooth device the app's chooser would be asked for, by its name, id or
//! address: the radio scans from the start, every chooser picks it once seen (if the node's
//! filters would show it), and it counts as paired, so a node bound to its id finds it. Ids are
//! the system's (printed when the device is first seen), not the browser's. It implies
//! `--realtime`, and needs a `latch` built with `--features ble`.
//!
//! `--stream-deck` is the Stream Deck the app's chooser would be asked for: its serial number,
//! its model (`Stream Deck MK.2`), or `any`. A Stream Deck node without a deck takes it at its
//! first frame, as if Choose had been clicked, and looks again every few seconds while none is
//! plugged in. It implies `--realtime`, and needs a `latch` built with `--features hid`.
//!
//! `--assets` is the asset library: a folder of `<id>.<ext>` files, the desktop app's own layout
//! (`~/Library/Application Support/LATCH/assets` on a Mac), so a flow made there runs as it is.
//! A node's library asset is that file (Image Loader's picture, LUT FX's `.cube`); without the
//! flag, or the file, the library doesn't have it, as a browser that lacks it. It implies
//! `--realtime`. On the wall clock, pictures load from `data:` and `http(s):` URLs with or
//! without it; frame by frame the flow stays offline, and nothing loads. A node adding a file to
//! the library (MIDI File Recorder's Add to Assets) writes it into the folder as `<id>.<ext>`.
//!
//! `--out` is where downloads go: a file a node would download (MIDI File Recorder's takes) is
//! written there under the name the app gives it, made unique as Chrome makes it (`take (1).mid`).
//! Without it nothing is written, and the run says so. It implies `--realtime`.
//!
//! `--data` is where what outlives a run is kept: Store's values, and what characters remember
//! (`latch-host-data` says how it's laid out). Without it `run` starts afresh each time. `play`
//! keeps a flow's in a folder of its own (`~/Library/Application Support/latch-shows/<flow id>` on a
//! Mac), so a counter goes on where it was. It implies `--realtime`.
//!
//! `--pick <node>=<path>` is the file a node's picker picks, as if clicked at its first frame: File
//! Open reads it (Open file…), Save File writes it in place (Choose file…; the file may be new, in
//! a folder that is there). Only files named this way are read or written: a flow can't name one.
//! Give it once per node. A Save File without one downloads each Save (`--out`), as a browser
//! that can't save in place does. It implies `--realtime`.
//!
//! In a `latch` built with `--features audio`, the audio graph plays through the default output on
//! the wall clock. `--wav <file>` plays it to no device and writes what the master played, a
//! 32-bit float stereo WAV, as the run ends. It implies `--realtime`.
//!
//! On the wall clock, Gamepad nodes read the system's controllers in a `latch` built with
//! `--features gamepad` (frame by frame, or without it, they see none).
//!
//! Webcam nodes open the system's cameras in a `latch` built with `--features camera`. A Mac asks
//! for camera access at the first one, and refuses it until that's given; on Linux and Windows
//! FFmpeg films (`native/fetch-runtime.sh ffmpeg`). A node's `device` is a camera's name, or the id
//! its system has for it. Without the feature they find none and say "Webcam access denied".
//! `--camera <file>` makes every camera a video file instead, looping and muted, in any build: a
//! kiosk, or a check with no camera. It implies `--realtime`.
//!
//! Screen Capture nodes share a screen in a `latch` built with `--features screen`, given
//! `--screen`: `main`, or a screen's number from 1 in the system's order. There's no picker, so
//! each Screen Capture node's Pick screen is pressed at the start. macOS asks for screen recording
//! the first time, and a share is refused until it's given. It implies `--realtime`.
//!
//! Location nodes hear the system's fixes in a `latch` built with `--features location`. macOS gives
//! them to a `latch` inside an app bundle, which asks once; run bare from a terminal, it's refused.
//! Windows has a switch in Settings (Privacy & security, Location). On Linux they're GeoClue's, whose
//! desktop agent asks; without a desktop, `/etc/geoclue/geoclue.conf` has to allow `[latch]`.
//! `--position <lat>,<lon>[,<accuracy m>]` gives every watch that fix instead, in any build.
//! It implies `--realtime`.
//!
//! Text to Speech speaks with the system's voice in a `latch` built with `--features speech`. Its
//! Kokoro voice plays through the audio graph (`--features audio`), and is opt in: it turns text into
//! sounds with eSpeak NG, licensed GPL-3.0-or-later, which `latch` (MIT) doesn't include.
//! `--allow-kokoro` agrees to fetching that (checked against a known fingerprint) and the voice
//! (Apache-2.0, 92 MB), the first time a node speaks with it. It implies `--realtime`.
//!
//! `--press <node>:<button>` presses a node's button at the start, as a click in the editor
//! would (Screen Capture's `pick`, a Trigger's `trigger`). Give it once per press.
//!
//! Emulator nodes run their games natively, each in a helper process (this binary as
//! `latch __retro`), on the libretro core EmulatorJS would pick, from `runtime/retro/<platform>/`
//! (`native/fetch-runtime.sh retro`). The ROM is the node's library asset (`--assets`), loaded when
//! its Start fires; `--pick <node>=<rom>` plays that file instead, loaded at once. Software cores
//! only so far: N64 has none.
//!
//! FFmpeg's nodes, Record Video and Video Player run on an `ffmpeg` binary: `runtime/ffmpeg/
//! <platform>/` (bundled or fetched), else the PATH's. It needs libx264, libvpx and libopus.
//!
//! A `latch` built with `--features gpu` draws visual nodes on the GPU (Metal, Vulkan, GL or
//! DX12), frame by frame or on the wall clock; without it they draw nothing, as after a lost
//! context. A texture prints as nothing in the JSON lines. `--png <dir>` writes every texture
//! output of the last frame as `<dir>/<node>.<port>.png`.
//!
//! `--window` (a `latch` built with `--features window`) shows outputs in windows, on the wall
//! clock, each letterboxed to its shape as the app's output window shows it: the nodes named
//! (`--window a,b`, or the flag again), else the flow's first Main Output. A Main Output's window
//! is the editor's page with its fullscreen view: its keys reach Key Input, `--fullscreen` fills
//! its screen and Escape leaves that. Naming an Output Window is clicking its Open button: its
//! window opens as its controls say (another screen, fullscreen), and closing it closes only it;
//! one opened in a window toggles fullscreen with F or a double-click. A second Main Output named
//! pops out, as its Pop out button does. Closing the first Main Output's window, or the last
//! window, stops the flow; `--frames N` stops it after N frames (0, the default with a window,
//! runs until closed). `window.rs` lists how this differs from the app.
//!
//! `--kiosk` is for an installation: the Main Output fills its screen, and nothing a visitor can
//! press closes it. Holding Ctrl+Shift+Q (⌘⇧Q on a Mac) for two seconds ends it, with exit code 0;
//! any other end is one to start again (a service's `Restart=on-failure`). `--display` is the
//! screen, by a point on it in the desktop's coordinates (`1920,0`), else the main one.
//!
//! Ctrl-C (and a service manager's stop) ends a run as Stop does, so a motor or a strip is switched
//! off; a second one ends it there and then.
//!
//! TLS trusts the system's certificates, or `SSL_CERT_FILE`'s (a private CA).

use latch_core::Rng;
use latch_core::engine::Engine;
use latch_core::flow::Flow;
use latch_net::live;
use latch_value::{Map, Value, json};
use std::path::PathBuf;
use std::process::ExitCode;

mod events;
mod export;
#[cfg(feature = "window")]
mod icon;
#[cfg(feature = "window")]
mod kiosk;
mod notice;
mod packed;
#[cfg(feature = "gpu")]
mod png;
mod share;
mod show;
#[cfg(feature = "window")]
mod window;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const USAGE: &str = "usage:
  latch play [<show folder | flow.latch>] [run's options]
  latch export <show folder | flow.latch> --to <folder> [--name <name>] [--player <folder>]
  latch check <flow.latch> [--nodes <dir>]
  latch run <flow.latch> [--nodes <dir>] [--frames N] [--fps F] [--seed N] [--only id,id] [--allow-missing]
                         [--realtime] [--connections <file>] [--serial <port>] [--ble <device>]
                         [--stream-deck <serial|model|any>] [--assets <dir>] [--out <dir>] [--data <dir>]
                         [--pick <node>=<path>] [--png <dir>] [--wav <file>] [--camera <file>]
                         [--screen main|<n>] [--press <node>:<button>] [--position <lat>,<lon>]
                         [--allow-kokoro]
                         [--window [node,...]] [--fullscreen] [--kiosk] [--display <x>,<y>]";

struct RunArgs {
    frames: u64,
    fps: f64,
    seed: u64,
    only: Option<Vec<String>>,
    allow_missing: bool,
    realtime: bool,
    connections: Option<String>,
    serial: Option<String>,
    ble: Option<String>,
    stream_deck: Option<String>,
    /// `--assets`: the asset library's folder.
    assets: Option<String>,
    /// `--out`: the downloads folder.
    out: Option<String>,
    /// `--data`: what outlives a run.
    data: Option<std::path::PathBuf>,
    /// `--pick`: each node's picked file.
    picks: Vec<(String, std::path::PathBuf)>,
    png: Option<String>,
    /// `--wav`: what the master played, written as the run ends.
    wav: Option<String>,
    /// `--camera`: a video file every camera plays instead.
    camera: Option<std::path::PathBuf>,
    /// `--screen`: the screen shared (None: the main one), when given.
    screen: Option<Option<usize>>,
    /// `--position`: every position watch's fix.
    position: Option<latch_core::net::GeoFix>,
    /// `--allow-kokoro`: what Text to Speech's Kokoro loads was agreed to.
    kokoro: bool,
    /// `--press`: each node's button pressed at the start.
    presses: Vec<(String, String)>,
    /// `--window`: the outputs shown (Main Output and Output Window ids; none for the flow's
    /// first Main Output).
    window: Option<Vec<String>>,
    fullscreen: bool,
    /// Nothing in the window closes it but the way out (`kiosk`).
    kiosk: bool,
    /// A point on the screen a fullscreen Main Output fills.
    #[cfg(feature = "window")]
    display: Option<[f64; 2]>,
    /// `latch play`: say what happens (`events`), not each frame's outputs.
    events: bool,
}

/// Whether the run was asked to end: Ctrl-C, a service manager's stop, or `stop` on stdin.
static STOPPING: AtomicBool = AtomicBool::new(false);

pub(crate) fn stopping() -> bool {
    STOPPING.load(Ordering::Relaxed)
}

/// Ends the run as Stop does when the system asks; asked twice, at once.
fn stop_when_asked() -> Result<(), String> {
    ctrlc::set_handler(|| {
        if STOPPING.swap(true, Ordering::Relaxed) {
            std::process::exit(130);
        }
    })
    .map_err(|e| format!("couldn't listen for Ctrl-C: {e}"))
}

/// `stop` on stdin ends the show, for a program that started it: the one way that works alike on
/// every system. Nothing to read (started from a desktop) is no stop.
fn stop_when_told() {
    std::thread::spawn(|| {
        for line in std::io::stdin().lines() {
            if line.is_ok_and(|l| l.trim() == "stop") {
                STOPPING.store(true, Ordering::Relaxed);
                return;
            }
        }
    });
}

fn main() -> ExitCode {
    // The emulator's helper process: one game, its pictures and sound on stdout (latch-host-retro).
    let raw: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    if let [cmd, core, rom] = raw.as_slice()
        && cmd == "__retro"
    {
        let code = latch_host_retro::helper::main(std::path::Path::new(core), std::path::Path::new(rom));
        return ExitCode::from(u8::try_from(code).unwrap_or(1));
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (show, ended) = if args.is_empty() { opened() } else { (None, run_cli(&args)) };
    ended.unwrap_or_else(|msg| {
        eprintln!("latch: {msg}");
        if let Some(show) = show {
            notice::cant_play(&show, &msg);
        }
        ExitCode::from(2)
    })
}

/// This copy of `latch` opened as a program of its own, given nothing: it plays the show it came with.
/// Which that was, and how it went.
fn opened() -> (Option<PathBuf>, Result<ExitCode, String>) {
    let show = match packed::here() {
        Some(file) => match packed::open(&file, notice::may_play) {
            Ok(Some(show)) => show,
            Ok(None) => return (None, Ok(ExitCode::SUCCESS)),
            Err(e) => return (Some(file), Err(e)),
        },
        None => match show::beside() {
            Some(show) => show,
            None => return (None, Err(USAGE.into())),
        },
    };
    let ended = play(&[show.to_string_lossy().into_owned()]);
    (Some(show), ended)
}

fn run_cli(args: &[String]) -> Result<ExitCode, String> {
    match args.split_first().map(|(cmd, rest)| (cmd.as_str(), rest)) {
        Some(("play", rest)) => return play(rest),
        Some(("export", rest)) => {
            println!("{}", export::export(rest)?.display());
            return Ok(ExitCode::SUCCESS);
        }
        _ => {}
    }
    // The desktop editor's way to Syphon and Spout (`share.rs`).
    if args == ["share"] {
        return share::serve(std::io::stdin(), &mut std::io::stdout().lock()).map(|()| ExitCode::SUCCESS);
    }
    let (Some(cmd), Some(path)) = (args.first(), args.get(1)) else {
        return Err(USAGE.into());
    };
    // Custom nodes first: the flow reads their ports as it loads.
    let rest = load_custom_nodes(&args[2..])?;
    let (flow, subflows) = load(path)?;
    match cmd.as_str() {
        "check" => Ok(check(&flow, &subflows)),
        "run" => run(&flow, &subflows, &parse_run_args(&rest)?),
        _ => Err(USAGE.into()),
    }
}

/// `latch play [<show>] [run's options]`.
fn play(args: &[String]) -> Result<ExitCode, String> {
    let (at, given) = match args.split_first() {
        Some((at, rest)) if !at.starts_with("--") => (PathBuf::from(at), rest),
        // Its own. Whoever typed this has said yes to it.
        _ => {
            let own = packed::here().map(|file| packed::open(&file, |_| true)).transpose()?.flatten();
            (own.or_else(show::beside).ok_or("play what? Give a show's folder or a flow file")?, args)
        }
    };
    let show = show::read(&at)?;
    let rest = load_custom_nodes(&[show.args.as_slice(), given].concat())?;
    let (flow, subflows) = load(&show.flow.to_string_lossy())?;
    let mut args = parse_run_args(&rest)?;
    args.realtime = true;
    args.frames = if rest.iter().any(|a| a == "--frames") { args.frames } else { 0 };
    args.events = true;
    // A node of a type this `latch` hasn't does nothing, as in the app; `prepare` says which.
    args.allow_missing = true;
    if args.out.is_none() {
        args.out = show::downloads().map(|p| p.to_string_lossy().into_owned());
    }
    if args.data.is_none() {
        args.data = latch_host_data::folder_for(&flow.id);
    }
    // The first Main Output unless the show names its windows; with neither, no window.
    if args.window.as_ref().is_none_or(Vec::is_empty) {
        let shows = cfg!(feature = "window") && flow.nodes.iter().any(|n| n.ty == "main-output");
        if args.kiosk && !shows {
            return Err("a kiosk shows the flow's Main Output, and it has none".into());
        }
        args.window = shows.then(Vec::new);
    }
    stop_when_told();
    run(&flow, &subflows, &args)
}

/// The custom nodes `--nodes <dir>` loaded (each folder in it a package, as the app's
/// custom-nodes folder), for every registry [`registry`] makes.
static CUSTOM: std::sync::OnceLock<Vec<latch_custom::Package>> = std::sync::OnceLock::new();

/// Every `--nodes <dir>` loaded and defined; the other arguments, as given. A package that
/// doesn't load is said and skipped, as the app does.
fn load_custom_nodes(args: &[String]) -> Result<Vec<String>, String> {
    let (mut rest, mut packages) = (Vec::new(), Vec::new());
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a != "--nodes" {
            rest.push(a.clone());
            continue;
        }
        let dir = it.next().ok_or("--nodes needs a folder")?;
        let loaded = latch_custom::load(std::path::Path::new(dir))?;
        for (name, e) in &loaded.errors {
            eprintln!("latch: custom node {dir}/{name} not loaded: {e}");
        }
        for p in loaded.packages {
            p.define().map_err(|e| format!("--nodes {dir}/{}: {e}", p.name))?;
            packages.push(p);
        }
    }
    let _ = CUSTOM.set(packages);
    Ok(rest)
}

/// The native nodes and the custom ones.
fn registry() -> latch_core::registry::Registry {
    let mut r = latch_nodes::registry();
    for p in CUSTOM.get().into_iter().flatten() {
        p.add_to(&mut r);
    }
    r
}

/// The flow to run and the subflows saved with it.
fn load(path: &str) -> Result<(Flow, Vec<Flow>), String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let doc = Flow::parse_text(&text).map_err(|e| format!("{path}: {e}"))?;
    Flow::from_file(&doc).map_err(|e| format!("{path}: {e}"))
}

fn parse_run_args(rest: &[String]) -> Result<RunArgs, String> {
    let mut out = RunArgs {
        frames: 60,
        fps: 60.0,
        seed: 0,
        only: None,
        allow_missing: false,
        realtime: false,
        connections: None,
        serial: None,
        ble: None,
        stream_deck: None,
        assets: None,
        out: None,
        data: None,
        picks: Vec::new(),
        png: None,
        wav: None,
        camera: None,
        screen: None,
        position: None,
        kokoro: false,
        presses: Vec::new(),
        window: None,
        fullscreen: false,
        kiosk: false,
        #[cfg(feature = "window")]
        display: None,
        events: false,
    };
    let mut frames_given = false;
    let mut it = rest.iter();
    while let Some(flag) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("{flag} needs a value"));
        match flag.as_str() {
            "--frames" => {
                out.frames = value()?.parse().map_err(|_| "--frames takes a whole number")?;
                frames_given = true;
            }
            "--fps" => {
                out.fps = value()?.parse().map_err(|_| "--fps takes a number")?;
                if !(out.fps.is_finite() && out.fps > 0.0) {
                    return Err("--fps must be above 0".into());
                }
            }
            "--seed" => out.seed = value()?.parse().map_err(|_| "--seed takes a whole number")?,
            "--only" => out.only = Some(value()?.split(',').map(str::to_owned).collect()),
            "--allow-missing" => out.allow_missing = true,
            "--realtime" => out.realtime = true,
            "--connections" => {
                out.connections = Some(value()?.clone());
                out.realtime = true;
            }
            "--serial" => {
                out.serial = Some(value()?.clone());
                out.realtime = true;
            }
            "--ble" => {
                if !cfg!(feature = "ble") {
                    return Err("--ble needs a latch built with Bluetooth (cargo build --features ble)".into());
                }
                out.ble = Some(value()?.clone());
                out.realtime = true;
            }
            "--stream-deck" => {
                if !cfg!(feature = "hid") {
                    return Err("--stream-deck needs a latch built with USB HID (cargo build --features hid)".into());
                }
                out.stream_deck = Some(value()?.clone());
                out.realtime = true;
            }
            "--assets" => {
                let dir = value()?.clone();
                if !std::path::Path::new(&dir).is_dir() {
                    return Err(format!("--assets {dir}: not a folder"));
                }
                out.assets = Some(dir);
                out.realtime = true;
            }
            "--out" => {
                let dir = value()?.clone();
                if !std::path::Path::new(&dir).is_dir() {
                    return Err(format!("--out {dir}: not a folder"));
                }
                out.out = Some(dir);
                out.realtime = true;
            }
            "--data" => {
                let dir = std::path::PathBuf::from(value()?);
                if dir.exists() && !dir.is_dir() {
                    return Err(format!("--data {}: not a folder", dir.display()));
                }
                out.data = Some(dir);
                out.realtime = true;
            }
            "--pick" => {
                let v = value()?.clone();
                let (node, path) = v
                    .split_once('=')
                    .filter(|(n, p)| !n.is_empty() && !p.is_empty())
                    .ok_or_else(|| format!("--pick {v}: give it as <node>=<path>"))?;
                let path = std::path::PathBuf::from(path);
                if path.is_dir() {
                    return Err(format!("--pick {v}: a folder, not a file"));
                }
                let dir = path.parent().filter(|d| !d.as_os_str().is_empty()).unwrap_or(std::path::Path::new("."));
                if !dir.is_dir() {
                    return Err(format!("--pick {v}: {}: not a folder", dir.display()));
                }
                if out.picks.iter().any(|(n, _)| n == node) {
                    return Err(format!("--pick {v}: {node} already has a file"));
                }
                out.picks.push((node.to_owned(), path));
                out.realtime = true;
            }
            "--wav" => {
                if !cfg!(feature = "audio") {
                    return Err("--wav needs a latch built to play audio (cargo build --features audio)".into());
                }
                out.wav = Some(value()?.clone());
                out.realtime = true;
            }
            "--camera" => {
                let file = std::path::PathBuf::from(value()?);
                if !file.is_file() {
                    return Err(format!("--camera {}: no such file", file.display()));
                }
                out.camera = Some(file);
                out.realtime = true;
            }
            "--screen" => {
                if !cfg!(feature = "screen") {
                    return Err("--screen needs a latch built to share screens (cargo build --features screen)".into());
                }
                let v = value()?;
                out.screen = Some(match v.as_str() {
                    "main" => None,
                    n => match n.parse::<usize>() {
                        Ok(n) if n >= 1 => Some(n),
                        _ => return Err(format!("--screen {n}: main, or a screen's number from 1")),
                    },
                });
                out.realtime = true;
            }
            "--position" => {
                let v = value()?;
                let Some(fix) = latch_net::live_geo::parse_position(v) else {
                    return Err(format!("--position {v}: <latitude>,<longitude>[,<accuracy in metres>]"));
                };
                out.position = Some(fix);
                out.realtime = true;
            }
            "--allow-kokoro" => {
                out.kokoro = true;
                out.realtime = true;
            }
            "--press" => {
                let v = value()?;
                let Some((node, button)) = v.split_once(':').filter(|(n, b)| !n.is_empty() && !b.is_empty()) else {
                    return Err(format!("--press {v}: <node>:<button>"));
                };
                out.presses.push((node.to_owned(), button.to_owned()));
            }
            "--png" => {
                if !cfg!(feature = "gpu") {
                    return Err("--png needs a latch built to draw (cargo build --features gpu)".into());
                }
                out.png = Some(value()?.clone());
            }
            "--window" | "--fullscreen" | "--kiosk" => {
                if !cfg!(feature = "window") {
                    return Err(format!("{flag} needs a latch built with a window (cargo build --features window)"));
                }
                // Optional node ids after --window, comma-separated; the flag again adds more.
                let shown = out.window.get_or_insert_with(Vec::new);
                if flag == "--window" {
                    if let Some(ids) = it.clone().next().filter(|v| !v.starts_with("--")).cloned() {
                        it.next();
                        for id in ids.split(',').map(str::trim).filter(|id| !id.is_empty()) {
                            if !shown.iter().any(|s| s == id) {
                                shown.push(id.to_owned());
                            }
                        }
                    }
                } else {
                    out.fullscreen = true;
                    out.kiosk |= flag == "--kiosk";
                }
                out.realtime = true;
            }
            #[cfg(feature = "window")]
            "--display" => {
                let v = value()?;
                out.display = Some(kiosk::parse_point(v).ok_or_else(|| format!("--display {v}: <x>,<y>"))?);
            }
            other => return Err(format!("unknown option {other}\n{USAGE}")),
        }
    }
    // A window runs until it's closed.
    if out.window.is_some() && !frames_given {
        out.frames = 0;
    }
    if out.frames == 0 && !out.realtime {
        return Err("--frames 0 (until stopped) needs --realtime".into());
    }
    Ok(out)
}

/// Every texture among `ids`' outputs, as `<dir>/<node>.<port>.png`.
#[cfg(feature = "gpu")]
fn write_pngs(engine: &mut Engine, ids: &[String], dir: &str) -> Result<(), String> {
    let safe = |s: &str| {
        s.chars().map(|c| if c.is_ascii_alphanumeric() || "-_".contains(c) { c } else { '_' }).collect::<String>()
    };
    std::fs::create_dir_all(dir).map_err(|e| format!("{dir}: {e}"))?;
    for id in ids {
        let Some(outputs) = engine.outputs(id).cloned() else { continue };
        for (port, v) in outputs.iter() {
            if latch_core::gfx::texture_name(v).is_none() {
                continue;
            }
            let Some(px) = engine.net().gfx().and_then(|g| g.pixels(v)) else { continue };
            let path = std::path::Path::new(dir).join(format!("{}.{}.png", safe(id), safe(port)));
            std::fs::write(&path, png::encode(&px)).map_err(|e| format!("{}: {e}", path.display()))?;
            eprintln!("latch: wrote {} ({}×{})", path.display(), px.width, px.height);
        }
    }
    Ok(())
}

fn check(flow: &Flow, subflows: &[Flow]) -> ExitCode {
    println!("{} ({}): {} nodes, {} wires", flow.name, flow.id, flow.nodes.len(), flow.edges.len());
    for s in subflows {
        println!("  subflow {} ({}): {} nodes, {} wires", s.name, s.id, s.nodes.len(), s.edges.len());
    }
    if !flow.dropped_edges.is_empty() {
        println!("  dropped wires (an end names no node): {}", flow.dropped_edges.join(", "));
    }
    let unknown: Vec<&str> = flow.node_types().into_iter().filter(|t| latch_defs::get(t).is_none()).collect();
    if !unknown.is_empty() {
        println!("  unknown node types: {}", unknown.join(", "));
    }
    let engine = match Engine::with_subflows(flow, subflows, registry()) {
        Ok(e) => e,
        Err(e) => {
            println!("  can't run: {e}");
            return ExitCode::FAILURE;
        }
    };
    let missing = engine.missing_executors();
    let looped = engine.on_a_loop();
    if !looped.is_empty() {
        println!("  never run (on a wiring loop, or after one): {}", looped.join(", "));
    }
    if missing.is_empty() {
        println!("  every node type runs natively");
        ExitCode::SUCCESS
    } else {
        println!("  not ported yet: {}", missing.join(", "));
        ExitCode::FAILURE
    }
}

/// A flow ready to run: its engine (the clock not started) and the nodes whose outputs print.
/// The emulator's helper: this binary again (`latch __retro <core> <rom>`).
fn retro_helper() -> latch_host_retro::HelperCommand {
    let program = std::env::current_exe().unwrap_or_else(|_| "latch".into());
    latch_host_retro::HelperCommand { program, args: vec!["__retro".into()] }
}

pub(crate) struct Prepared {
    engine: Engine,
    ids: Vec<String>,
    /// What's said of the show (`latch play`), in place of each frame's outputs.
    events: Option<events::Events>,
}

/// Whether a Text to Speech node in it is set to Kokoro.
fn speaks_with_kokoro(flow: &Flow) -> bool {
    let kokoro = latch_value::Value::from("kokoro");
    flow.nodes.iter().any(|n| n.ty == "text-to-speech" && n.controls.get("engine") == Some(&kokoro))
}

fn prepare(
    flow: &Flow,
    subflows: &[Flow],
    args: &RunArgs,
    gfx: Option<Box<dyn latch_core::gfx::Gfx>>,
    windows: Option<latch_core::window_host::SharedWindowHost>,
) -> Result<Prepared, String> {
    let mut engine = Engine::with_subflows(flow, subflows, registry())?;
    engine.set_random(Box::new(Rng::new(args.seed)));
    // On the wall clock the flow talks to the real network (direct URLs need no connections file);
    // frame by frame it stays offline, so a run is the same every time.
    if args.realtime {
        let mut configs = Vec::new();
        if let Some(path) = &args.connections {
            let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
            let skipped;
            (configs, skipped) = live::read_connections(&text).map_err(|e| format!("{path}: {e}"))?;
            if !skipped.is_empty() {
                eprintln!(
                    "latch: only MQTT, HTTP, WebSocket, CLASP and AI Endpoint connections run natively so far; skipped {}",
                    skipped.join(", ")
                );
            }
        }
        if !args.kokoro && std::iter::once(flow).chain(subflows).any(speaks_with_kokoro) {
            eprintln!("latch: this flow speaks with Kokoro, which is opt in: --allow-kokoro");
        }
        let net = live::LiveNet::new(configs)
            .with_serial(args.serial.clone())
            .with_assets(args.assets.as_ref().map(std::path::PathBuf::from))
            .with_out(args.out.as_ref().map(std::path::PathBuf::from))
            .with_store(latch_host_data::values(args.data.as_deref()))
            .with_voices(Box::new(latch_host_voice::Voices::new(args.kokoro)))
            .with_memories(Box::new(latch_host_data::Memories::new(args.data.clone())))
            .with_shares(latch_host_share::Shares::new().map(|s| Box::new(s) as Box<dyn latch_core::host::ShareHost>))
            .with_picks(args.picks.clone())
            .with_gfx(gfx)
            .with_windows(windows)
            .with_chat(Some(std::sync::Arc::new(latch_code::ai_endpoint::QuickJsChat)))
            .with_models(Some(std::sync::Arc::new(latch_code::model_files::QuickJsModels)))
            .with_mediapipe(Box::new(latch_host_mediapipe::MediaPipe::new()))
            // No editor to load a model from: each loads when a node needs it.
            .with_ai(Box::new(latch_host_ai::AiService::new(true)))
            .with_ffmpeg(Box::new(latch_host_media::ffmpeg::FfmpegService::new()))
            .with_recorder(Box::new(latch_host_media::record::Recorder::new()))
            .with_videos(Box::new(latch_host_media::video::Videos::new()))
            .with_emulators(Box::new(latch_host_retro::Retro::new(retro_helper())))
            .with_camera_file(args.camera.clone())
            .with_position(args.position.clone());
        // A Mac's cameras are the system's own (`latch-net`'s `live_camera`).
        #[cfg(all(feature = "camera", any(target_os = "linux", windows)))]
        let net = net.with_cameras(std::sync::Arc::new(latch_host_media::camera::FfmpegCameras));
        #[cfg(feature = "screen")]
        let net = net.with_screen(args.screen.flatten());
        #[cfg(feature = "gpu")]
        let net = net.with_live2d(Box::new(latch_host_live2d::Live2dService::new()));
        #[cfg(feature = "ble")]
        let net = net.with_ble(args.ble.clone());
        #[cfg(feature = "hid")]
        let net = net.with_stream_deck(args.stream_deck.clone());
        #[cfg(feature = "audio")]
        let net = net
            .with_wav(args.wav.as_ref().map(std::path::PathBuf::from))
            .with_audio_scripts(latch_code::audio_code::scripts());
        let mut net = net;
        net.register_emulators(flow.nodes.iter().filter(|n| n.ty == "emulator").map(|n| (n.id.as_str(), &n.controls)));
        engine.set_net(Box::new(net));
    } else if let Some(gfx) = gfx {
        engine.set_net(Box::new(latch_core::net::Offline(gfx)));
    }
    let missing = engine.missing_executors();
    if !missing.is_empty() {
        let missing = missing.join(", ");
        if !args.allow_missing {
            return Err(format!("these node types aren't ported yet: {missing} (--allow-missing runs the rest)"));
        }
        if args.events {
            eprintln!("latch: these nodes do nothing, for this latch has none of their type: {missing}");
        }
    }
    if let Some(only) = &args.only
        && let Some(bad) = only.iter().find(|id| engine.visible().all(|n| n != id.as_str()))
    {
        return Err(format!("--only: no node {bad} in the flow"));
    }
    // With no editor, a share's picker is `--screen`, and every Screen Capture picks at the start.
    let mut presses = args.presses.clone();
    if args.screen.is_some() {
        let screens = engine.nodes().filter(|(_, ty)| *ty == "screen-capture").map(|(id, _)| id.to_owned());
        presses.extend(screens.map(|id| (id, "pick".to_owned())).collect::<Vec<_>>());
    }
    for (node, button) in &presses {
        if !engine.press(node, button) {
            return Err(format!("--press: no node {node} in the flow"));
        }
    }
    let ids: Vec<String> =
        engine.visible().map(str::to_owned).filter(|id| args.only.as_ref().is_none_or(|o| o.contains(id))).collect();
    Ok(Prepared { engine, ids, events: args.events.then(events::Events::default) })
}

/// Starts the flow; the clock runs from what it returns.
fn begin(p: &mut Prepared, flow: &Flow) -> Instant {
    p.engine.start(0.0);
    if let Some(events) = &p.events {
        // Nobody reading ends the run at its first beat.
        events.playing(&flow.name, p.ids.len(), &mut std::io::stdout().lock());
    }
    Instant::now()
}

/// Frame `k` at `now_ms`, and its JSON line (or what happened in it); false when the reader went
/// away (`| head`).
fn step(p: &mut Prepared, k: u64, now_ms: f64, out: &mut impl std::io::Write) -> bool {
    let engine = &mut p.engine;
    engine.frame(now_ms);
    if let Some(events) = &mut p.events {
        return events.frame(engine, &p.ids, k, now_ms, out);
    }
    let mut outputs = Map::new();
    let mut errors = Map::new();
    for id in &p.ids {
        if let Some(o) = engine.outputs(id) {
            outputs.insert(id.clone(), Value::object(o.clone()));
        }
        if let Some(e) = engine.last_error(id) {
            errors.insert(id.clone(), Value::from(e));
        }
    }
    let mut line = Map::new();
    line.insert("frame".into(), Value::Num(k as f64));
    line.insert("t".into(), Value::Num(now_ms / 1000.0));
    line.insert("outputs".into(), Value::object(outputs));
    if !errors.is_empty() {
        line.insert("errors".into(), Value::object(errors));
    }
    let text = json::stringify(&Value::object(line)).expect("an object always stringifies");
    writeln!(out, "{text}").is_ok()
}

/// After the last frame: the PNGs, then Stop, and on the wall clock a few seconds for hardware
/// to finish its cleanup.
fn finish(p: &mut Prepared, args: &RunArgs, began: Instant) -> Result<(), String> {
    // Before Stop, which frees the render targets.
    #[cfg(feature = "gpu")]
    if let Some(dir) = &args.png {
        write_pngs(&mut p.engine, &p.ids, dir)?;
    }
    // Stop, as the editor's Stop button: hardware gets its cleanup (a stepper stopped, a strip
    // switched off) before the ports close.
    p.engine.stop();
    if args.realtime {
        let until = Instant::now() + Duration::from_secs(3);
        while p.engine.busy() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(1));
            p.engine.between_frames(began.elapsed().as_secs_f64() * 1000.0);
        }
    }
    Ok(())
}

/// 3D materials' programs are kept with what else LATCH fetches or makes once. A run in real time goes on while a new
/// one is built; one that takes each frame's time as it comes waits, so its frames are the same every run.
#[cfg(feature = "gpu")]
fn three_programs(realtime: bool) -> latch_gfx::gpu::Programs {
    latch_gfx::gpu::Programs { keep: Some(latch_cache::cache_dir().join("programs")), background: realtime }
}

fn run(flow: &Flow, subflows: &[Flow], args: &RunArgs) -> Result<ExitCode, String> {
    stop_when_asked()?;
    #[cfg(feature = "window")]
    if args.window.is_some() {
        return window::run(flow, subflows, args);
    }
    // The GPU opens when a node first compiles a shader.
    #[cfg(feature = "gpu")]
    let gfx: Option<Box<dyn latch_core::gfx::Gfx>> = Some(Box::new({
        let mut renderer = latch_gfx::gpu::Renderer::default();
        renderer.three_programs(three_programs(args.realtime));
        renderer
    }));
    #[cfg(not(feature = "gpu"))]
    let gfx: Option<Box<dyn latch_core::gfx::Gfx>> = None;
    let mut p = prepare(flow, subflows, args, gfx, None)?;
    let began = begin(&mut p, flow);
    let period = Duration::from_secs_f64(1.0 / args.fps);
    for k in (1..).take_while(|&k| !stopping() && (args.frames == 0 || k <= args.frames)) {
        let now_ms = if args.realtime {
            // Until the frame is due, hand what arrives to the flow (a board's replies), as the
            // browser does between frames.
            let due = began + period.mul_f64(k as f64);
            while let Some(wait) = due.checked_duration_since(Instant::now()).filter(|_| !stopping()) {
                std::thread::sleep(wait.min(Duration::from_millis(1)));
                p.engine.between_frames(began.elapsed().as_secs_f64() * 1000.0);
            }
            began.elapsed().as_secs_f64() * 1000.0
        } else {
            k as f64 * 1000.0 / args.fps
        };
        if !step(&mut p, k, now_ms, &mut std::io::stdout().lock()) {
            break;
        }
    }
    finish(&mut p, args, began)?;
    Ok(ExitCode::SUCCESS)
}
