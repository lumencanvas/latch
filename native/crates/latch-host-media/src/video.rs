//! Video files: Video Player's `<video>` played by FFmpeg.
//!
//! Each video is probed first (`ffmpeg -i`'s description of it: length, size, frame rate,
//! rotation), which is `readyState` 1. A decoder process then turns it into raw RGBA from where
//! it is, at its own frame rate, behind a two-picture queue, so FFmpeg waits once it's ahead.
//! The frame clock moves `currentTime` while it plays, scaled by `playbackRate`, and each frame
//! shows the newest picture whose time has come. A seek starts a new decoder there. At the end
//! it starts again if it loops, else it pauses at its length, as the HTML spec has it. A
//! `play()` after the end starts from the beginning.
//!
//! Its sound, once the audio graph asks for it (`createMediaElementSource`, [`VideoHost::sound`]),
//! is a third FFmpeg decoding the audio track from the same point, at the graph's rate, behind a
//! short queue. The graph plays it while the video plays, at the element's volume. A seek starts
//! a new run, whose blocks replace what's queued. A rate other than 1 goes through `atempo`,
//! which keeps the pitch, as a browser's `preservesPitch` does by default.

use latch_core::host::{Frame, VideoHost, VideoSound, VideoSoundState, VideoSource};
use latch_core::net::{VideoFile, VideoProps};
use latch_value::Value;
use latch_value::number::to_number;
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::sync::atomic::Ordering;
use std::sync::mpsc::{Receiver, SyncSender, TryRecvError, channel, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};

/// Pictures decoded ahead of the one showing.
const AHEAD: usize = 2;
/// Frames in each block of sound, and the blocks decoded ahead of the graph (about 170 ms).
const SOUND_BLOCK: usize = 1024;
const SOUND_AHEAD: usize = 8;

/// What `ffmpeg -i` says of a video.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Meta {
    /// Seconds: NaN where it doesn't say, infinite for a stream with no end.
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    /// It has an audio track.
    pub sound: bool,
}

/// The description `ffmpeg -hide_banner -i <file>` writes of its input, read as a `<video>`'s
/// metadata. `None` if it found no video in it.
pub fn describe(log: &str) -> Option<Meta> {
    let mut duration = f64::NAN;
    let mut video: Option<(u32, u32, f64)> = None;
    let mut turned = false;
    let mut sound = false;
    for line in log.lines() {
        let l = line.trim();
        if let Some(rest) = l.strip_prefix("Duration: ") {
            let d = rest.split(',').next().unwrap_or("");
            duration = if d == "N/A" { f64::INFINITY } else { crate::ffmpeg::clock(d).unwrap_or(f64::NAN) };
        } else if l.starts_with("Stream #") && l.contains(": Audio: ") {
            sound = true;
        } else if l.starts_with("Stream #") && video.is_none() {
            let Some(at) = l.find(": Video: ") else { continue };
            let parts: Vec<&str> = l[at + 9..].split(", ").collect();
            let size = parts.iter().find_map(|p| {
                let (w, h) = p.split_whitespace().next()?.split_once('x')?;
                Some((w.parse::<u32>().ok()?, h.parse::<u32>().ok()?))
            });
            let rate = |unit: &str| {
                parts.iter().find_map(|p| p.trim().strip_suffix(unit).and_then(|n| n.trim().parse::<f64>().ok()))
            };
            let fps = rate(" fps").or_else(|| rate(" tbr")).filter(|f| *f > 0.0 && f.is_finite()).unwrap_or(30.0);
            if let Some((w, h)) = size.filter(|&(w, h)| w > 0 && h > 0) {
                video = Some((w, h, fps));
            }
        } else if let Some(r) = l.strip_prefix("displaymatrix: rotation of ") {
            // FFmpeg turns such a video upright as it decodes; a quarter turn swaps its sides.
            let deg: f64 = r.split_whitespace().next().and_then(|d| d.parse().ok()).unwrap_or(0.0);
            turned = (deg.abs() - 90.0).abs() < 1.0 || (deg.abs() - 270.0).abs() < 1.0;
        }
    }
    let (w, h, fps) = video?;
    let (width, height) = if turned { (h, w) } else { (w, h) };
    Some(Meta { duration, width, height, fps: fps.min(240.0), sound })
}

/// FFmpeg's filter for playing at `speed` with the pitch kept: `atempo`, chained below its
/// least, 0.5. None at 1.
pub fn tempo(speed: f64) -> Option<String> {
    if (speed - 1.0).abs() < 1e-9 {
        return None;
    }
    let mut parts = Vec::new();
    let mut left = speed;
    while left < 0.5 {
        parts.push("atempo=0.5".to_owned());
        left /= 0.5;
    }
    parts.push(format!("atempo={}", left.min(100.0)));
    Some(parts.join(","))
}

/// A process killed when it's let go of.
struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Reads until `buf` is full or the input ends: how much it read.
fn read_full(from: &mut impl Read, buf: &mut [u8]) -> usize {
    let mut got = 0;
    while got < buf.len() {
        match from.read(&mut buf[got..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => got += k,
        }
    }
    got
}

/// A video's sound for the audio graph: the queue the graph reads, what it shares with it, the
/// graph's rate, and the decoder's current run.
struct Speaker {
    send: SyncSender<(u64, Vec<f32>)>,
    state: Arc<VideoSoundState>,
    rate: f64,
    running: Option<Running>,
}

impl Speaker {
    /// A new run of the decoder, from `at` at `speed`: the old one stopped, its queued blocks
    /// left for the graph to drop.
    fn start(&mut self, input: &Input, at: f64, speed: f64) {
        self.running = None;
        let run = self.state.run.fetch_add(1, Ordering::SeqCst) + 1;
        // Nothing to wait for from a run that gives no sound.
        let none = |state: &VideoSoundState| state.ready.fetch_max(run, Ordering::SeqCst);
        // A rate of 0 (or not a number) plays nothing.
        if !(speed > 0.0 && speed.is_finite()) {
            none(&self.state);
            return;
        }
        let Ok(binary) = crate::binary() else {
            none(&self.state);
            return;
        };
        let mut cmd = latch_cache::command(binary);
        cmd.args(["-nostdin", "-hide_banner", "-loglevel", "error"]);
        if at > 0.0 {
            cmd.args(["-ss", &format!("{at:.6}")]);
        }
        cmd.args(["-i", &input.arg, "-map", "0:a:0", "-vn"]);
        if let Some(f) = tempo(speed) {
            cmd.args(["-af", &f]);
        }
        cmd.args(["-f", "f32le", "-ac", "2", "-ar"])
            .arg(format!("{}", self.rate.round() as u64))
            .arg("pipe:1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                eprintln!("latch: video: couldn't start FFmpeg for its sound: {e}");
                none(&self.state);
                return;
            }
        };
        let Some(mut out) = child.stdout.take() else {
            none(&self.state);
            return;
        };
        let send = self.send.clone();
        let state = Arc::clone(&self.state);
        std::thread::spawn(move || {
            let mut bytes = vec![0u8; SOUND_BLOCK * 2 * 4];
            loop {
                let got = read_full(&mut out, &mut bytes);
                let block: Vec<f32> = bytes[..got - got % 4]
                    .chunks_exact(4)
                    .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                    .collect();
                // Waits while the graph is full: FFmpeg waits with it.
                let sent = !block.is_empty() && send.send((run, block)).is_ok();
                // Its first block is queued, or it has none to give: the video needn't wait.
                state.ready.fetch_max(run, Ordering::SeqCst);
                if !sent || got < bytes.len() {
                    return;
                }
            }
        });
        self.running = Some(Running(child));
    }
}

/// Where FFmpeg reads a video from, and the temp file to remove after, if it made one.
struct Input {
    arg: String,
    temp: Option<PathBuf>,
}

impl Drop for Input {
    fn drop(&mut self) {
        if let Some(t) = &self.temp {
            let _ = std::fs::remove_file(t);
        }
    }
}

/// A decoder run from a time: its pictures, each with its time, then `None` at the end.
struct Decoder {
    pictures: Receiver<Option<(f64, Vec<u8>)>>,
    child: Arc<Mutex<Option<Child>>>,
    /// The next picture, taken from the queue but not yet due.
    next: Option<(f64, Vec<u8>)>,
    ended: bool,
    /// Pictures it has given.
    gave: u64,
}

impl Decoder {
    fn start(input: &Input, from: f64, meta: Meta) -> Result<Decoder, String> {
        let binary = crate::binary()?;
        let mut cmd = latch_cache::command(binary);
        cmd.args(["-nostdin", "-hide_banner", "-loglevel", "error"]);
        if from > 0.0 {
            cmd.args(["-ss", &format!("{from:.6}")]);
        }
        cmd.args(["-i", &input.arg, "-map", "0:v:0", "-vf"])
            .arg(format!("fps={},scale={}:{}", meta.fps, meta.width, meta.height))
            .args(["-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = cmd.spawn().map_err(|e| format!("couldn't start FFmpeg: {e}"))?;
        let mut out = child.stdout.take().ok_or("FFmpeg gave no output")?;
        let (send, pictures) = sync_channel(AHEAD);
        let size = meta.width as usize * meta.height as usize * 4;
        let fps = meta.fps;
        std::thread::spawn(move || {
            for k in 0u64.. {
                let mut rgba = vec![0u8; size];
                if out.read_exact(&mut rgba).is_err() {
                    break;
                }
                if send.send(Some((from + k as f64 / fps, rgba))).is_err() {
                    return;
                }
            }
            let _ = send.send(None);
        });
        Ok(Decoder { pictures, child: Arc::new(Mutex::new(Some(child))), next: None, ended: false, gave: 0 })
    }

    /// The next picture, if one is decoded.
    fn peek(&mut self) -> Option<&(f64, Vec<u8>)> {
        if self.next.is_none() && !self.ended {
            match self.pictures.try_recv() {
                Ok(Some(p)) => self.next = Some(p),
                Ok(None) | Err(TryRecvError::Disconnected) => self.ended = true,
                Err(TryRecvError::Empty) => {}
            }
        }
        self.next.as_ref()
    }

    /// Ended, with nothing left to show.
    fn done(&mut self) -> bool {
        self.peek().is_none() && self.ended
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        if let Some(mut c) = self.child.lock().unwrap_or_else(PoisonError::into_inner).take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

struct Video {
    input: Arc<Input>,
    props: VideoProps,
    probe: Option<Receiver<Result<Meta, String>>>,
    meta: Option<Meta>,
    paused: bool,
    time: f64,
    /// While playing: the frame clock and `currentTime` it counts from.
    anchor: Option<(f64, f64)>,
    decoder: Option<Decoder>,
    shown: Option<Frame>,
    fresh: bool,
    /// A URL being downloaded to play from a copy (FFmpeg couldn't read it as it is).
    download: Option<Receiver<Result<PathBuf, String>>>,
    /// Given up on: it can't be decoded.
    failed: bool,
    /// Its sound, once the audio graph has asked for it.
    speaker: Option<Speaker>,
}

impl Video {
    fn restart(&mut self, at: f64) {
        self.decoder = None;
        let Some(meta) = self.meta else { return };
        match Decoder::start(&self.input, at, meta) {
            Ok(d) => self.decoder = Some(d),
            Err(e) => eprintln!("latch: video: {e}"),
        }
        self.restart_sound(at);
    }

    /// The sound decoded from `at` again, if it's asked for and there is some.
    fn restart_sound(&mut self, at: f64) {
        if let (Some(meta), Some(sp)) = (self.meta, self.speaker.as_mut())
            && meta.sound
        {
            sp.start(&self.input, at, self.props.rate);
        }
    }

    /// Waiting for data after a start or a seek: the first picture, and the sound's first block
    /// if there's sound. The clock doesn't move meanwhile.
    fn waiting(&self) -> bool {
        let Some(meta) = self.meta else { return true };
        let sound_ready = match &self.speaker {
            Some(sp) if meta.sound => sp.state.ready.load(Ordering::SeqCst) >= sp.state.run.load(Ordering::SeqCst),
            _ => true,
        };
        !(sound_ready && self.decoder.as_ref().is_some_and(|d| d.gave > 0))
    }

    /// Whether the graph plays the sound now, and how loud.
    fn sync_sound(&self) {
        let Some(sp) = &self.speaker else { return };
        let playing = !self.paused && !self.waiting() && !self.failed && self.download.is_none() && self.meta.is_some();
        sp.state.playing.store(playing, Ordering::Relaxed);
        let v = self.props.volume;
        let level = if self.props.muted || v.is_nan() || v <= 0.0 { 0.0 } else { v.min(1.0) as f32 };
        sp.state.level.store(level.to_bits(), Ordering::Relaxed);
    }

    fn seek(&mut self, to: f64) {
        self.time = to;
        self.anchor = None;
        self.restart(to);
    }

    /// The frame starting at `now_ms`: the clock moved, pictures taken, the end handled, and the
    /// sound told.
    fn tick(&mut self, now_ms: f64) {
        self.advance(now_ms);
        self.sync_sound();
    }

    fn advance(&mut self, now_ms: f64) {
        if let Some(rx) = &self.probe {
            match rx.try_recv() {
                Ok(Ok(meta)) => {
                    self.probe = None;
                    self.meta = Some(meta);
                    self.restart(self.time);
                }
                Ok(Err(e)) => {
                    self.probe = None;
                    eprintln!("latch: video: {e}");
                }
                Err(_) => {}
            }
        }
        if let Some(rx) = &self.download
            && let Ok(got) = rx.try_recv()
        {
            self.download = None;
            match got {
                Ok(path) => {
                    self.input = Arc::new(Input { arg: path.to_string_lossy().into_owned(), temp: None });
                    self.restart(self.time);
                }
                Err(e) => self.fail(&e),
            }
        }
        let Some(meta) = self.meta else { return };
        if self.failed || self.download.is_some() {
            return;
        }
        if self.waiting() {
            self.anchor = None;
        } else if !self.paused {
            let (since, from) = *self.anchor.get_or_insert((now_ms, self.time));
            self.time = from + (now_ms - since) / 1000.0 * self.props.rate;
        }
        let Some(d) = self.decoder.as_mut() else { return };
        // The newest picture due by now; the first after a start or a seek shows at once.
        while let Some(&(t, _)) = d.peek() {
            if self.shown.is_some() && t > self.time + 1e-6 {
                break;
            }
            let (_, rgba) = d.next.take().expect("peeked");
            d.gave += 1;
            self.shown = Frame::new(meta.width, meta.height, rgba);
            self.fresh = true;
        }
        let length = if meta.duration.is_finite() { meta.duration } else { f64::INFINITY };
        // Ended with nothing to show, short of its end: it couldn't be read, not played out.
        if d.done() && d.gave == 0 && self.time < length - 1.0 / meta.fps {
            self.decoder = None;
            if self.input.temp.is_none() && self.input.arg.starts_with("http") {
                // A server FFmpeg can't seek in (no ranges) with the index at the end, which a
                // browser would download whole: so does this, once, into the cache.
                let (send, got) = channel();
                let url = self.input.arg.clone();
                std::thread::spawn(move || {
                    let _ = send.send(latch_cache::fetch(&url, &mut |_, _| {}));
                });
                self.download = Some(got);
            } else {
                self.fail("FFmpeg couldn't decode it");
            }
            return;
        }
        if !self.paused && (d.done() || self.time >= length) {
            if self.props.looping {
                self.seek(0.0);
            } else {
                self.paused = true;
                self.anchor = None;
                self.time = if length.is_finite() { length } else { self.time };
            }
        }
    }

    fn fail(&mut self, why: &str) {
        self.failed = true;
        self.decoder = None;
        eprintln!("latch: video {}: {why}", self.input.arg);
    }

    fn state(&self) -> VideoFile {
        let Some(meta) = self.meta else { return VideoFile { paused: self.paused, ..VideoFile::LOADING } };
        VideoFile {
            paused: self.paused,
            time: self.time,
            duration: meta.duration,
            ready: if self.shown.is_some() { 4 } else { 1 },
            width: meta.width,
            height: meta.height,
        }
    }
}

/// Video files for Video Player (`Net::video_*`), numbered by the host with its cameras.
#[derive(Default)]
pub struct Videos {
    open: HashMap<u32, Video>,
}

impl Videos {
    /// Videos as a browser plays them: each frame shows the newest picture decoded.
    pub fn new() -> Videos {
        Videos::default()
    }
}

/// Where FFmpeg is to read `source` from: a URL as it is, bytes from a temp file.
fn input(n: u32, source: VideoSource) -> Result<Input, String> {
    match source {
        VideoSource::Url(url) => Ok(Input { arg: url, temp: None }),
        VideoSource::File(path) => Ok(Input { arg: path.to_string_lossy().into_owned(), temp: None }),
        VideoSource::Bytes(bytes) => {
            let path = std::env::temp_dir().join(format!("latch-video-{}-{n}", std::process::id()));
            std::fs::write(&path, bytes.as_slice()).map_err(|e| format!("couldn't keep the video: {e}"))?;
            Ok(Input { arg: path.to_string_lossy().into_owned(), temp: Some(path) })
        }
    }
}

/// `ffmpeg -hide_banner -i <input>`: it has no output to make, so it describes the input and
/// stops.
fn probe(input: &Input) -> Result<Meta, String> {
    let binary = crate::binary()?;
    let out = latch_cache::command(binary)
        .args(["-nostdin", "-hide_banner", "-i", &input.arg])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("couldn't start FFmpeg: {e}"))?;
    let log = String::from_utf8_lossy(&out.stderr);
    describe(&log).ok_or_else(|| {
        let why = log.lines().rev().find(|l| !l.trim().is_empty() && !l.contains("At least one output")).unwrap_or("");
        format!("couldn't play it: {}", why.trim())
    })
}

impl VideoHost for Videos {
    fn open(&mut self, n: u32, source: VideoSource, props: &VideoProps) {
        let input = match input(n, source) {
            Ok(i) => Arc::new(i),
            Err(e) => {
                eprintln!("latch: video: {e}");
                return;
            }
        };
        let (send, probe_rx) = channel();
        let reading = Arc::clone(&input);
        std::thread::spawn(move || {
            let _ = send.send(probe(&reading));
        });
        self.open.insert(
            n,
            Video {
                input,
                props: *props,
                probe: Some(probe_rx),
                meta: None,
                paused: true,
                time: 0.0,
                anchor: None,
                decoder: None,
                shown: None,
                fresh: false,
                download: None,
                failed: false,
                speaker: None,
            },
        );
    }

    fn close(&mut self, n: u32) {
        self.open.remove(&n);
    }

    fn state(&mut self, n: u32) -> VideoFile {
        self.open.get(&n).map_or(VideoFile::LOADING, Video::state)
    }

    fn play(&mut self, n: u32) {
        let Some(v) = self.open.get_mut(&n) else { return };
        if !v.paused {
            return;
        }
        // Played after its end: from the beginning.
        let at_end = v.meta.is_some_and(|m| m.duration.is_finite() && v.time >= m.duration);
        v.paused = false;
        v.anchor = None;
        if at_end {
            v.seek(0.0);
        }
        v.sync_sound();
    }

    fn pause(&mut self, n: u32) {
        if let Some(v) = self.open.get_mut(&n) {
            v.paused = true;
            v.anchor = None;
            v.sync_sound();
        }
    }

    fn set(&mut self, n: u32, what: &str, value: &Value) {
        let Some(v) = self.open.get_mut(&n) else { return };
        match what {
            "loop" => v.props.looping = value.truthy(),
            "muted" => v.props.muted = value.truthy(),
            "volume" => v.props.volume = to_number(value),
            "playbackRate" => {
                v.props.rate = to_number(value);
                // The clock counts on from here at the new rate, and the sound with it.
                v.anchor = None;
                let at = v.time;
                v.restart_sound(at);
            }
            "currentTime" => {
                let to = to_number(value);
                if to.is_finite() {
                    v.seek(to.max(0.0));
                }
            }
            _ => {}
        }
        v.sync_sound();
    }

    fn frame_start(&mut self, now_ms: f64, fresh: &mut dyn FnMut(u32, &Frame)) {
        for (&n, v) in &mut self.open {
            v.tick(now_ms);
            if std::mem::take(&mut v.fresh)
                && let Some(f) = &v.shown
            {
                fresh(n, f);
            }
        }
    }

    fn frame(&mut self, n: u32) -> Option<Frame> {
        self.open.get(&n)?.shown.clone()
    }

    fn first_picture(&mut self, n: u32, timeout: std::time::Duration) -> Option<Frame> {
        let until = std::time::Instant::now() + timeout;
        let v = self.open.get_mut(&n)?;
        while v.shown.is_none() && !v.failed && std::time::Instant::now() < until {
            // Paused, so the clock doesn't matter.
            v.tick(0.0);
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        v.shown.clone()
    }

    fn sound(&mut self, n: u32, sample_rate: f64) -> Option<VideoSound> {
        let v = self.open.get_mut(&n)?;
        let (send, blocks) = sync_channel(SOUND_AHEAD);
        let state = Arc::new(VideoSoundState::default());
        v.speaker = Some(Speaker { send, state: Arc::clone(&state), rate: sample_rate, running: None });
        let at = v.time;
        v.restart_sound(at);
        v.sync_sound();
        Some(VideoSound { blocks, state })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn reads_what_ffmpeg_says_of_a_video() {
        let log = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'in.mp4':\n  Duration: 00:00:05.04, start: 0.000000, bitrate: 512 kb/s\n  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1280x720 [SAR 1:1 DAR 16:9], 500 kb/s, 29.97 fps, 29.97 tbr, 30k tbn (default)\n  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)\nAt least one output file must be specified\n";
        assert_eq!(describe(log), Some(Meta { duration: 5.04, width: 1280, height: 720, fps: 29.97, sound: true }));
        let turned = log.replace(
            "  Stream #0:1",
            "      Side data:\n        displaymatrix: rotation of -90.00 degrees\n  Stream #0:1",
        );
        assert_eq!(describe(&turned).map(|m| (m.width, m.height)), Some((720, 1280)));
        let live = "  Duration: N/A, start: 0.0\n  Stream #0:0: Video: vp8, yuv420p, 640x480, 25 tbr, 1k tbn\n";
        assert_eq!(
            describe(live),
            Some(Meta { duration: f64::INFINITY, width: 640, height: 480, fps: 25.0, sound: false })
        );
        assert_eq!(describe("  Stream #0:0: Audio: mp3, 44100 Hz, stereo\n"), None);
    }

    #[test]
    fn a_rate_keeps_the_pitch_through_atempo() {
        assert_eq!(tempo(1.0), None);
        assert_eq!(tempo(2.0).as_deref(), Some("atempo=2"));
        assert_eq!(tempo(0.25).as_deref(), Some("atempo=0.5,atempo=0.5"));
        assert_eq!(tempo(0.3).as_deref(), Some("atempo=0.5,atempo=0.6"));
    }

    /// A video's sound on a real FFmpeg (ignored: it needs one).
    #[test]
    #[ignore]
    fn its_sound_plays_with_it() {
        let dir = std::env::temp_dir().join(format!("latch-video-sound-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("clip.mp4");
        let made = Command::new(crate::binary().unwrap())
            .args(["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i"])
            .arg("testsrc=duration=2:size=64x48:rate=10")
            .args(["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-pix_fmt", "yuv420p", "-shortest"])
            .arg(&file)
            .status()
            .unwrap();
        assert!(made.success());
        let mut v = Videos::new();
        let props = VideoProps { looping: false, rate: 1.0, volume: 0.5, muted: false };
        v.open(3, VideoSource::File(file), &props);
        let sound = v.sound(3, 48000.0).unwrap();
        while v.state(3).ready < 4 {
            v.frame_start(0.0, &mut |_, _| {});
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        // Loaded and paused: decoded ahead, not played.
        let st = &sound.state;
        assert!(!st.playing.load(Ordering::Relaxed));
        assert_eq!(f32::from_bits(st.level.load(Ordering::Relaxed)), 0.5);
        let (run, block) = sound.blocks.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
        assert_eq!((run, block.len()), (1, SOUND_BLOCK * 2));
        assert!(block.iter().any(|x| x.abs() > 0.05), "a tone, not silence");
        v.play(3);
        assert!(st.playing.load(Ordering::Relaxed));
        // A seek is a new run, from there.
        v.set(3, "currentTime", &Value::Num(1.0));
        assert_eq!(st.run.load(Ordering::Relaxed), 2);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut runs = Vec::new();
        let mut frames = 0;
        while std::time::Instant::now() < deadline {
            match sound.blocks.recv_timeout(std::time::Duration::from_millis(200)) {
                Ok((r, b)) => {
                    runs.push(r);
                    if r == 2 {
                        frames += b.len() / 2;
                    }
                }
                Err(_) => break,
            }
        }
        // The rest of the old run's queue, then the new one's second (AAC pads its end a little).
        assert!(runs.windows(2).all(|w| w[0] <= w[1]), "{runs:?}");
        assert!((48000..48000 + 2048).contains(&frames), "{frames} frames");
        v.set(3, "muted", &Value::Bool(true));
        assert_eq!(f32::from_bits(st.level.load(Ordering::Relaxed)), 0.0);
        v.pause(3);
        assert!(!st.playing.load(Ordering::Relaxed));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A video on a real FFmpeg (ignored: it needs one).
    #[test]
    #[ignore]
    fn plays_seeks_loops_and_ends() {
        let dir = std::env::temp_dir().join(format!("latch-video-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("clip.mp4");
        let made = Command::new(crate::binary().unwrap())
            .args(["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i"])
            .arg("testsrc=duration=1:size=64x48:rate=10")
            .args(["-pix_fmt", "yuv420p"])
            .arg(&file)
            .status()
            .unwrap();
        assert!(made.success());
        let bytes = std::fs::read(&file).unwrap();
        let mut v = Videos::new();
        let props = VideoProps { looping: false, rate: 1.0, volume: 1.0, muted: false };
        v.open(7, VideoSource::Bytes(Arc::new(bytes)), &props);
        assert_eq!(v.state(7).ready, 0);
        // Loaded: its length and size, and its first picture though paused.
        let mut shown = 0;
        let mut now = 0.0;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while v.state(7).ready < 4 && std::time::Instant::now() < deadline {
            v.frame_start(now, &mut |n, f| {
                assert_eq!((n, f.width, f.height), (7, 64, 48));
                shown += 1;
            });
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let s = v.state(7);
        assert_eq!((s.ready, s.width, s.height, s.paused, s.time), (4, 64, 48, true, 0.0));
        assert!((s.duration - 1.0).abs() < 1e-9, "{}", s.duration);
        assert_eq!(shown, 1);
        // Played: the clock moves with the frames, then it pauses at its end.
        v.play(7);
        for _ in 0..90 {
            now += 1000.0 / 60.0;
            v.frame_start(now, &mut |_, _| shown += 1);
            std::thread::sleep(std::time::Duration::from_millis(4));
        }
        let s = v.state(7);
        assert!(s.paused && s.time == 1.0, "{s:?}");
        assert!(shown >= 8, "{shown} pictures");
        // A seek while paused shows the picture there.
        v.set(7, "currentTime", &Value::Num(0.5));
        assert_eq!(v.state(7).time, 0.5);
        // Looping: past the end it goes on from the start.
        v.set(7, "loop", &Value::Bool(true));
        v.play(7);
        for _ in 0..60 {
            now += 1000.0 / 60.0;
            v.frame_start(now, &mut |_, _| {});
            std::thread::sleep(std::time::Duration::from_millis(4));
        }
        let s = v.state(7);
        assert!(!s.paused && s.time < 1.0, "{s:?}");
        v.close(7);
        assert_eq!(v.state(7).ready, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
