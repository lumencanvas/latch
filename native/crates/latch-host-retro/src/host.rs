//! The host's side: each Emulator node's surface, and its game in a helper process
//! ([`crate::helper`]) once it's loaded.

use crate::wire::{Down, Up};
use latch_core::host::{EmulatorHost, EmulatorSurface, Frame, VideoSound, VideoSoundState};
use latch_core::net::Emulator;
use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::SyncSender;
use std::sync::{Arc, Mutex};

/// How many sound blocks wait for the graph (about 85 ms at 48 kHz: 512 frames each).
const SOUND_AHEAD: usize = 8;
const SOUND_BLOCK: usize = 512;

/// `detectCoreFromFilename`: the system for a ROM's extension (`coreMap.ts`'s `extensions`).
pub fn system_for(name: &str) -> Option<&'static str> {
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    let table: &[(&str, &[&str])] = &[
        ("nes", &["nes", "fds"]),
        ("snes", &["sfc", "smc", "swc", "fig"]),
        ("n64", &["n64", "z64", "v64"]),
        ("gb", &["gb", "sgb"]),
        ("gbc", &["gbc"]),
        ("gba", &["gba"]),
        ("genesis", &["md", "gen", "smd"]),
        ("sms", &["sms", "gg"]),
        ("psx", &["iso", "cue", "pbp", "chd"]),
        ("pce", &["pce"]),
        ("atari2600", &["a26"]),
    ];
    table.iter().find(|(_, exts)| exts.contains(&ext.as_str())).map(|(k, _)| *k)
}

/// The libretro core a system runs on: EmulatorJS 4.2.3's default for it. N64's needs a GPU
/// context, which the helper doesn't give, so it has none yet.
pub fn core_for(system: &str) -> Option<&'static str> {
    Some(match system {
        "nes" => "fceumm",
        "snes" => "snes9x",
        "gb" | "gbc" => "gambatte",
        "gba" => "mgba",
        "genesis" => "genesis_plus_gx",
        "sms" => "smsplus",
        "psx" => "pcsx_rearmed",
        "pce" => "mednafen_pce",
        "atari2600" => "stella2014",
        _ => return None,
    })
}

/// A core's library where cores go: `runtime/retro/<platform>/<core>_libretro.<ext>`.
fn core_file(core: &str) -> Option<PathBuf> {
    let ext = if cfg!(target_os = "macos") {
        "dylib"
    } else if cfg!(windows) {
        "dll"
    } else {
        "so"
    };
    latch_cache::runtime_file(&[&format!("retro/{}/{core}_libretro.{ext}", latch_cache::platform())])
}

/// The helper's command line before its core and ROM (`latch __retro`, or a test's binary).
#[derive(Clone, Debug)]
pub struct HelperCommand {
    pub program: PathBuf,
    pub args: Vec<OsString>,
}

/// The game's side the reader thread fills.
#[derive(Default)]
struct Heard {
    started: Option<(f64, f64)>,
    frame: Option<Frame>,
    size: (u32, u32),
    failed: Option<String>,
    ended: bool,
}

/// Where the game's sound goes once the graph asks for it: resampled to the graph's rate.
struct Sink {
    send: SyncSender<(u64, Vec<f32>)>,
    rate: f64,
    /// The resampler's place between the last two input frames, and the last frame.
    phase: f64,
    last: [f32; 2],
    block: Vec<f32>,
}

impl Sink {
    fn push(&mut self, samples: &[i16], from_rate: f64) {
        if from_rate <= 0.0 || self.rate <= 0.0 {
            return;
        }
        let step = from_rate / self.rate;
        for f in samples.chunks_exact(2) {
            let next = [f32::from(f[0]) / 32768.0, f32::from(f[1]) / 32768.0];
            // Linear: every output sample between the last input frame and this one.
            while self.phase < 1.0 {
                let t = self.phase as f32;
                self.block.push(self.last[0] + (next[0] - self.last[0]) * t);
                self.block.push(self.last[1] + (next[1] - self.last[1]) * t);
                self.phase += step;
                if self.block.len() >= SOUND_BLOCK * 2 {
                    // A full queue drops the block (the graph fell behind), as live sound does.
                    let _ = self.send.try_send((1, std::mem::take(&mut self.block)));
                }
            }
            self.phase -= 1.0;
            self.last = next;
        }
    }
}

struct Game {
    child: Child,
    stdin: BufWriter<ChildStdin>,
    heard: Arc<Mutex<Heard>>,
    sink: Arc<Mutex<Option<Sink>>>,
    level: Arc<AtomicU32>,
    /// The ROM as a file for the core (deleted with the game).
    rom: PathBuf,
}

impl Drop for Game {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_file(&self.rom);
    }
}

struct Surface {
    spec: EmulatorSurface,
    system: String,
    game: Option<Game>,
}

/// The Emulator nodes' surfaces (an [`EmulatorHost`]).
pub struct Retro {
    helper: HelperCommand,
    surfaces: HashMap<String, Surface>,
    made: u32,
}

impl Retro {
    pub fn new(helper: HelperCommand) -> Retro {
        Retro { helper, surfaces: HashMap::new(), made: 0 }
    }

    fn start(&mut self, node: &str) -> Result<(), String> {
        let Some(s) = self.surfaces.get_mut(node) else { return Ok(()) };
        s.game = None;
        let Some((name, bytes)) = &s.spec.rom else { return Err("Pick a ROM first".into()) };
        let core = core_for(&s.system).ok_or_else(|| format!("no native core for {} yet", s.system))?;
        let library = core_file(core)
            .ok_or_else(|| format!("{core}_libretro isn't installed (native/fetch-runtime.sh retro)"))?;
        self.made += 1;
        let ext = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("bin");
        let rom = std::env::temp_dir().join(format!("latch-retro-{}-{}.{ext}", std::process::id(), self.made));
        std::fs::write(&rom, bytes.as_slice()).map_err(|e| format!("the ROM can't be written: {e}"))?;
        let mut child = Command::new(&self.helper.program)
            .args(&self.helper.args)
            .arg(&library)
            .arg(&rom)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|e| format!("the emulator didn't start: {e}"))?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.kill();
            return Err("the emulator didn't start".into());
        };
        let heard: Arc<Mutex<Heard>> = Arc::default();
        let sink: Arc<Mutex<Option<Sink>>> = Arc::default();
        let (h, k) = (Arc::clone(&heard), Arc::clone(&sink));
        std::thread::Builder::new()
            .name("latch-retro-reader".into())
            .spawn(move || read(BufReader::new(stdout), &h, &k))
            .map_err(|e| format!("the emulator didn't start: {e}"))?;
        let level = Arc::new(AtomicU32::new((s.spec.volume.clamp(0.0, 1.0) as f32).to_bits()));
        s.game = Some(Game { child, stdin: BufWriter::new(stdin), heard, sink, level, rom });
        Ok(())
    }

    fn game(&mut self, node: &str) -> Option<&mut Game> {
        self.surfaces.get_mut(node)?.game.as_mut()
    }

    /// Why the last Load failed, if it did (the surface's error line).
    pub fn error(&mut self, node: &str) -> Option<String> {
        self.game(node)?.heard.lock().unwrap_or_else(|e| e.into_inner()).failed.clone()
    }
}

fn read(mut r: impl std::io::Read, heard: &Mutex<Heard>, sink: &Mutex<Option<Sink>>) {
    let mut rate = 0.0;
    loop {
        let up = Up::read(&mut r);
        let mut h = heard.lock().unwrap_or_else(|e| e.into_inner());
        match up {
            Ok(Up::Started { fps, sample_rate }) => {
                h.started = Some((fps, sample_rate));
                rate = sample_rate;
            }
            Ok(Up::Frame { width, height, rgba }) => {
                h.size = (width, height);
                h.frame = Frame::new(width, height, rgba.as_slice());
            }
            Ok(Up::Sound(s)) => {
                drop(h);
                if let Some(k) = sink.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
                    k.push(&s, rate);
                }
            }
            Ok(Up::Failed(why)) => h.failed = Some(why),
            Err(_) => {
                h.ended = true;
                return;
            }
        }
    }
}

impl EmulatorHost for Retro {
    fn register(&mut self, node: &str, surface: EmulatorSurface) {
        let system = if surface.core == "auto" {
            surface.rom.as_ref().and_then(|(n, _)| system_for(n)).unwrap_or("nes").to_owned()
        } else {
            surface.core.clone()
        };
        self.surfaces.insert(node.to_owned(), Surface { spec: surface, system, game: None });
    }

    fn state(&mut self, node: &str) -> Option<Emulator> {
        let s = self.surfaces.get(node)?;
        let ready = s.game.as_ref().is_some_and(|g| {
            let h = g.heard.lock().unwrap_or_else(|e| e.into_inner());
            h.started.is_some() && !h.ended && h.failed.is_none()
        });
        Some(Emulator { core: s.system.clone(), ready })
    }

    fn call(&mut self, node: &str, what: &str) {
        match what {
            "start" => {
                if let Err(e) = self.start(node) {
                    eprintln!("latch: emulator {node}: {e}");
                }
            }
            "stop" => {
                if let Some(s) = self.surfaces.get_mut(node) {
                    s.game = None;
                }
            }
            "reset" => {
                if let Some(g) = self.game(node) {
                    let _ = Down::Reset.write(&mut g.stdin).and_then(|()| g.stdin.flush());
                }
            }
            _ => {}
        }
    }

    fn input(&mut self, node: &str, seat: u32, index: u32, value: f64) {
        let (Ok(seat), Ok(index)) = (u8::try_from(seat), u8::try_from(index)) else { return };
        if seat > 3 || index > 23 {
            return;
        }
        let value = if value.is_finite() { value.clamp(0.0, 32767.0) as i16 } else { 0 };
        if let Some(g) = self.game(node) {
            let _ = Down::Input { seat, index, value }.write(&mut g.stdin).and_then(|()| g.stdin.flush());
        }
    }

    fn picture(&mut self, node: &str) -> Option<Frame> {
        self.game(node)?.heard.lock().unwrap_or_else(|e| e.into_inner()).frame.take()
    }

    fn size(&mut self, node: &str) -> (u32, u32) {
        self.game(node).map_or((0, 0), |g| g.heard.lock().unwrap_or_else(|e| e.into_inner()).size)
    }

    fn sound(&mut self, node: &str, sample_rate: f64) -> Option<VideoSound> {
        let g = self.game(node)?;
        let (send, blocks) = std::sync::mpsc::sync_channel(SOUND_AHEAD);
        let state = Arc::new(VideoSoundState::default());
        state.playing.store(true, Ordering::Relaxed);
        state.run.store(1, Ordering::Relaxed);
        state.ready.store(1, Ordering::Relaxed);
        state.level.store(g.level.load(Ordering::Relaxed), Ordering::Relaxed);
        *g.sink.lock().unwrap_or_else(|e| e.into_inner()) = Some(Sink {
            send,
            rate: sample_rate,
            phase: 0.0,
            last: [0.0; 2],
            block: Vec::with_capacity(SOUND_BLOCK * 2),
        });
        Some(VideoSound { blocks, state })
    }

    fn teardown(&mut self, node: &str, remove: bool) {
        if remove {
            self.surfaces.remove(node);
        } else if let Some(s) = self.surfaces.get_mut(node) {
            s.game = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rom_names_its_system_and_core() {
        assert_eq!(system_for("Game.NES"), Some("nes"));
        assert_eq!(system_for("x.gbc"), Some("gbc"));
        assert_eq!(system_for("x.zip"), None);
        assert_eq!(core_for("gbc"), Some("gambatte"));
        assert_eq!(core_for("n64"), None);
    }

    #[test]
    fn sound_is_resampled_to_the_graphs_rate() {
        let (send, blocks) = std::sync::mpsc::sync_channel(256);
        let mut k = Sink { send, rate: 48000.0, phase: 0.0, last: [0.0; 2], block: Vec::new() };
        // One second at 32 kHz becomes about one at 48 kHz.
        let tone: Vec<i16> = (0..32000).flat_map(|i| [(i % 100) as i16 * 300; 2]).collect();
        k.push(&tone, 32000.0);
        let mut frames = k.block.len() / 2;
        while let Ok((run, b)) = blocks.try_recv() {
            assert_eq!(run, 1);
            frames += b.len() / 2;
        }
        assert!((47_990..=48_010).contains(&frames), "{frames} frames");
    }
}
