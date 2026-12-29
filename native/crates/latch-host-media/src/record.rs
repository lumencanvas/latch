//! Recording (services/capture/recorder.ts on MediaRecorder): a canvas's takes encoded by FFmpeg,
//! and its `toBlob` PNGs.
//!
//! A take is an FFmpeg process reading raw RGBA on its input and writing the file the browser's
//! recorder would, VP9 or VP8 in WebM, or H.264 in MP4. `captureStream(fps)` sends at most `fps`
//! pictures a second. The take is written at exactly `fps`, by the frame clock (`now_ms`, so a
//! simulated run records as it would have played): each frame's picture is repeated until the
//! next frame's time, and a picture whose time has already been written is dropped. The encoding
//! runs on a thread behind a short queue. When it falls behind, pictures are dropped rather than
//! the flow waiting, as a browser drops them.
//!
//! A take's sound (its `MediaStreamDestination`'s track, [`AudioFeed`]) is encoded beside it by a
//! second FFmpeg as it plays, Opus for WebM and Ogg, AAC for MP4, into a Matroska part that's
//! copied into the take's file as it stops. A take of sound alone (Record Audio) is that FFmpeg
//! alone, writing its type's file. A host without audio gives no feed, and the take is its canvas
//! alone, as a browser's is when the stream has no audio track.

use latch_core::canvas::CanvasId;
use latch_core::host::{AudioFeed, Frame, RecorderHost};
use latch_core::net::{RecordAsk, Ticket};
use latch_value::Blob;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, SyncSender, TrySendError, channel, sync_channel};
use std::thread::JoinHandle;

/// MediaRecorder's `videoBitsPerSecond` when none is asked for (Chrome's).
const DEFAULT_BITS: f64 = 2_500_000.0;
/// Pictures waiting for the encoder before more are dropped.
const QUEUE: usize = 3;

/// How a type is made: the encoder FFmpeg needs and the arguments that make it.
struct Recipe {
    encoder: &'static str,
    format: &'static str,
    args: &'static [&'static str],
}

/// What each type the app asks for is recorded with. A type whose encoder this FFmpeg lacks isn't
/// supported, as `isTypeSupported` says no.
fn recipe(mime: &str) -> Option<Recipe> {
    const VP9: &[&str] = &["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1"];
    const VP8: &[&str] = &["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8"];
    const H264: &[&str] =
        &["-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-movflags", "+faststart"];
    Some(match mime {
        "video/webm;codecs=vp9,opus" => Recipe { encoder: "libvpx-vp9", format: "webm", args: VP9 },
        // Chrome's `video/webm` is VP8.
        "video/webm;codecs=vp8,opus" | "video/webm" => Recipe { encoder: "libvpx", format: "webm", args: VP8 },
        "video/mp4;codecs=avc1,mp4a" | "video/mp4" => Recipe { encoder: "libx264", format: "mp4", args: H264 },
        _ => return None,
    })
}

/// How a type's sound is made: its encoder, the arguments, and the container a take of sound
/// alone is written in.
struct Sound {
    encoder: &'static str,
    args: &'static [&'static str],
    format: &'static str,
}

fn sound(mime: &str) -> Option<Sound> {
    const OPUS: &[&str] = &["-c:a", "libopus", "-b:a", "128k"];
    const AAC: &[&str] = &["-c:a", "aac", "-b:a", "128k"];
    Some(match mime.split(';').next().unwrap_or("") {
        "video/webm" | "audio/webm" => Sound { encoder: "libopus", args: OPUS, format: "webm" },
        "audio/ogg" => Sound { encoder: "libopus", args: OPUS, format: "ogg" },
        "video/mp4" | "audio/mp4" => Sound { encoder: "aac", args: AAC, format: "mp4" },
        _ => return None,
    })
}

/// A take's sound being encoded, and how it's told to finish.
type Sounding = (JoinHandle<Result<PathBuf, String>>, Arc<AtomicBool>);

/// A take being recorded.
struct Take {
    /// The canvas it records; none for sound alone.
    canvas: Option<CanvasId>,
    size: (u32, u32),
    fps: f64,
    mime: String,
    /// The frame clock at its first picture.
    start: Option<f64>,
    /// The last frame it was given a picture of.
    last: f64,
    /// Pictures written so far, repeats included.
    written: u64,
    feed: Option<SyncSender<(Arc<Vec<u8>>, u64)>>,
    encoder: Option<JoinHandle<Result<PathBuf, String>>>,
    sound: Option<Sounding>,
    /// The container the sound is copied into (the picture's).
    format: &'static str,
}

/// The recorder for Record Video and Record Audio (`Net::record_*`).
pub struct Recorder {
    encoders: Option<HashSet<String>>,
    takes: HashMap<Ticket, Take>,
    next: Ticket,
    out: Sender<(Ticket, Option<Arc<Blob>>)>,
    done: Receiver<(Ticket, Option<Arc<Blob>>)>,
    landed: HashMap<Ticket, Option<Arc<Blob>>>,
}

impl Default for Recorder {
    fn default() -> Self {
        Self::new()
    }
}

impl Recorder {
    pub fn new() -> Recorder {
        let (out, done) = channel();
        Recorder { encoders: None, takes: HashMap::new(), next: 1, out, done, landed: HashMap::new() }
    }

    fn ticket(&mut self) -> Ticket {
        let t = self.next;
        self.next += 1;
        t
    }

    /// The encoders this FFmpeg has (`ffmpeg -encoders`), read once.
    fn encoders(&mut self) -> &HashSet<String> {
        self.encoders.get_or_insert_with(|| {
            let Ok(binary) = crate::binary() else { return HashSet::new() };
            let Ok(out) =
                latch_cache::command(binary).args(["-hide_banner", "-encoders"]).stdin(Stdio::null()).output()
            else {
                return HashSet::new();
            };
            encoder_names(&String::from_utf8_lossy(&out.stdout))
        })
    }
}

/// The names in `ffmpeg -encoders`' list (` V....D libvpx-vp9  libvpx VP9 (codec vp9)`), past
/// the legend that ends at ` ------`.
pub fn encoder_names(list: &str) -> HashSet<String> {
    list.lines()
        .skip_while(|l| !l.trim_start().starts_with("------"))
        .skip(1)
        .filter_map(|l| l.split_whitespace().nth(1).map(str::to_owned))
        .collect()
}

/// The arguments of a take's FFmpeg: raw RGBA in at `fps`, the type's encoding out to `file`.
fn take_args(r: &Recipe, (w, h): (u32, u32), fps: f64, bits: f64, file: &str) -> Vec<String> {
    let mut a: Vec<String> = ["-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    a.push(format!("{w}x{h}"));
    a.extend(["-framerate".to_owned(), fps.to_string(), "-i".to_owned(), "pipe:0".to_owned()]);
    a.extend(r.args.iter().map(|s| (*s).to_owned()));
    // H.264 needs even sides; VP8 and VP9 take any.
    if r.encoder == "libx264" {
        a.extend(["-vf".to_owned(), "pad=ceil(iw/2)*2:ceil(ih/2)*2".to_owned()]);
    }
    a.extend(["-pix_fmt".to_owned(), "yuv420p".to_owned(), "-b:v".to_owned(), format!("{}", bits.round() as u64)]);
    a.extend(["-f".to_owned(), r.format.to_owned(), "-y".to_owned(), file.to_owned()]);
    a
}

/// The arguments of a take's sound: stereo f32 at `rate` in, the type's encoding out to `file`
/// in `format`.
fn sound_args(s: &Sound, rate: f64, format: &str, file: &str) -> Vec<String> {
    let mut a: Vec<String> =
        ["-hide_banner", "-loglevel", "error", "-f", "f32le", "-ar"].iter().map(|s| (*s).to_owned()).collect();
    a.push(format!("{}", rate.round() as u64));
    a.extend(["-ac", "2", "-i", "pipe:0"].iter().map(|s| (*s).to_owned()));
    a.extend(s.args.iter().map(|s| (*s).to_owned()));
    if format == "mp4" {
        a.extend(["-movflags".to_owned(), "+faststart".to_owned()]);
    }
    a.extend(["-f".to_owned(), format.to_owned(), "-y".to_owned(), file.to_owned()]);
    a
}

/// An FFmpeg run with `args`, fed by `feed` on its input until that returns false; then its
/// file, or why it failed.
fn run(args: &[String], file: PathBuf, feed: impl FnOnce(&mut dyn Write) -> bool) -> Result<PathBuf, String> {
    let binary = crate::binary()?;
    let mut child = latch_cache::command(binary)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("couldn't start FFmpeg: {e}"))?;
    let mut errors = child.stderr.take();
    let log = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(e) = errors.as_mut() {
            let _ = e.read_to_string(&mut text);
        }
        text
    });
    if let Some(mut input) = child.stdin.take() {
        feed(&mut input);
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let log = log.join().unwrap_or_default();
    if status.success() && file.is_file() {
        Ok(file)
    } else {
        let _ = std::fs::remove_file(&file);
        Err(format!("FFmpeg couldn't record ({status}): {}", log.trim()))
    }
}

/// A take's encoder: pictures in, each written as often as asked, until the feed closes.
fn encode(args: Vec<String>, file: PathBuf, frames: Receiver<(Arc<Vec<u8>>, u64)>) -> Result<PathBuf, String> {
    run(&args, file, |input| {
        while let Ok((rgba, times)) = frames.recv() {
            for _ in 0..times {
                if input.write_all(&rgba).is_err() {
                    return false;
                }
            }
        }
        true
    })
}

/// A take's sound: the feed's blocks in until the take stops (what's already sent is kept).
fn pump(args: Vec<String>, file: PathBuf, feed: AudioFeed, stop: Arc<AtomicBool>) -> Result<PathBuf, String> {
    run(&args, file, |input| {
        let mut bytes = Vec::new();
        let mut write = |block: &[f32]| {
            bytes.clear();
            bytes.extend(block.iter().flat_map(|x| x.to_le_bytes()));
            input.write_all(&bytes).is_ok()
        };
        loop {
            match feed.blocks.recv_timeout(std::time::Duration::from_millis(20)) {
                Ok(block) if !write(&block) => return false,
                Ok(_) | Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return true,
            }
            if stop.load(Ordering::Relaxed) {
                while let Ok(block) = feed.blocks.try_recv() {
                    if !write(&block) {
                        return false;
                    }
                }
                return true;
            }
        }
    })
}

/// The picture and its sound in one file of `format`, copied as they are.
fn mux(picture: &Path, sound: &Path, format: &str) -> Result<PathBuf, String> {
    let out = picture.with_extension(format!("av.{format}"));
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-i"].iter().map(|s| (*s).to_owned()).collect();
    args.push(picture.to_string_lossy().into_owned());
    args.push("-i".to_owned());
    args.push(sound.to_string_lossy().into_owned());
    args.extend(["-map", "0:v:0", "-map", "1:a:0", "-c", "copy"].iter().map(|s| (*s).to_owned()));
    if format == "mp4" {
        args.extend(["-movflags".to_owned(), "+faststart".to_owned()]);
    }
    args.extend(["-f".to_owned(), format.to_owned(), "-y".to_owned(), out.to_string_lossy().into_owned()]);
    run(&args, out, |_| true)
}

/// What a take's encoders made: its file (the picture and the sound together), or why not.
fn finish(
    picture: Option<Result<PathBuf, String>>,
    sound: Option<Result<PathBuf, String>>,
    format: &str,
) -> Result<Vec<u8>, String> {
    let made = match (picture, sound) {
        (Some(Ok(p)), Some(Ok(s))) => {
            let both = mux(&p, &s, format);
            let _ = std::fs::remove_file(&p);
            let _ = std::fs::remove_file(&s);
            both
        }
        // The sound failed: the picture alone, as a browser records a stream whose track ended.
        (Some(Ok(p)), Some(Err(e))) => {
            eprintln!("latch: the take's sound: {e}");
            Ok(p)
        }
        (Some(Err(e)), s) => {
            if let Some(Ok(s)) = s {
                let _ = std::fs::remove_file(&s);
            }
            Err(e)
        }
        (Some(p), None) => p,
        (None, Some(s)) => s,
        (None, None) => Err("the take recorded nothing".into()),
    };
    let file = made?;
    let bytes = std::fs::read(&file).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&file);
    bytes
}

/// A picture made `w` × `h` (nearest pixel), for a canvas resized mid-take.
fn resized(frame: &Frame, (w, h): (u32, u32)) -> Vec<u8> {
    if (frame.width, frame.height) == (w, h) {
        return frame.rgba.to_vec();
    }
    let mut out = vec![0u8; w as usize * h as usize * 4];
    for y in 0..h as usize {
        let sy = (y * frame.height as usize / h as usize).min(frame.height as usize - 1);
        for x in 0..w as usize {
            let sx = (x * frame.width as usize / w as usize).min(frame.width as usize - 1);
            let s = (sy * frame.width as usize + sx) * 4;
            out[(y * w as usize + x) * 4..][..4].copy_from_slice(&frame.rgba[s..s + 4]);
        }
    }
    out
}

/// A PNG of a picture.
fn png(frame: &Frame) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut enc = png::Encoder::new(&mut bytes, frame.width, frame.height);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    if let Ok(mut w) = enc.write_header() {
        let _ = w.write_image_data(&frame.rgba);
    }
    bytes
}

impl RecorderHost for Recorder {
    fn supports(&mut self, mime: &str) -> bool {
        let encoder =
            if mime.starts_with("audio/") { sound(mime).map(|s| s.encoder) } else { recipe(mime).map(|r| r.encoder) };
        match encoder {
            Some(e) => self.encoders().contains(e),
            None => false,
        }
    }

    fn start(&mut self, mime: &str, ask: &RecordAsk<'_>, audio: Option<AudioFeed>) -> Result<(Ticket, String), String> {
        let take = self.ticket();
        let base = std::env::temp_dir().join(format!("latch-take-{}-{take}", std::process::id()));
        // The sound into `format` (beside the picture, or the take's own file), if this FFmpeg
        // can encode it for the type.
        let sounding = |me: &mut Recorder, feed: AudioFeed, format: &'static str| -> Option<Sounding> {
            let s = sound(mime)?;
            if !me.encoders().contains(s.encoder) {
                eprintln!("latch: this FFmpeg has no {} encoder: the take has no sound", s.encoder);
                return None;
            }
            let file = base.with_extension(if format == "matroska" { "mka" } else { format });
            let args = sound_args(&s, feed.sample_rate, format, &file.to_string_lossy());
            let stop = Arc::new(AtomicBool::new(false));
            let told = Arc::clone(&stop);
            Some((std::thread::spawn(move || pump(args, file, feed, told)), stop))
        };
        let t = match ask.canvas {
            Some((canvas, fps, w, h)) => {
                let Some(r) = recipe(mime) else {
                    return Err("this FFmpeg has no VP9, VP8 or H.264 encoder to record with".into());
                };
                let size = (w.max(1.0) as u32, h.max(1.0) as u32);
                let fps = if fps.is_finite() && fps > 0.0 { fps.min(240.0) } else { 30.0 };
                let file = base.with_extension(r.format);
                let args = take_args(&r, size, fps, ask.video_bits.unwrap_or(DEFAULT_BITS), &file.to_string_lossy());
                let (feed, frames) = sync_channel(QUEUE);
                let encoder = std::thread::spawn(move || encode(args, file, frames));
                // Matroska holds Opus and AAC alike, for copying into the take's file.
                let sound = audio.and_then(|a| sounding(self, a, "matroska"));
                Take {
                    canvas: Some(canvas),
                    size,
                    fps,
                    mime: mime.to_owned(),
                    start: None,
                    last: f64::NAN,
                    written: 0,
                    feed: Some(feed),
                    encoder: Some(encoder),
                    sound,
                    format: r.format,
                }
            }
            None => {
                let Some(feed) = audio else { return Err("Nothing to record".into()) };
                let Some(format) = sound(mime).map(|s| s.format) else {
                    return Err("this FFmpeg has no Opus or AAC encoder to record with".into());
                };
                let Some(sound) = sounding(self, feed, format) else {
                    return Err("this FFmpeg has no Opus or AAC encoder to record with".into());
                };
                Take {
                    canvas: None,
                    size: (0, 0),
                    fps: 0.0,
                    mime: mime.to_owned(),
                    start: None,
                    last: f64::NAN,
                    written: 0,
                    feed: None,
                    encoder: None,
                    sound: Some(sound),
                    format,
                }
            }
        };
        self.takes.insert(take, t);
        Ok((take, mime.to_owned()))
    }

    fn canvases(&mut self, now_ms: f64) -> Vec<(Ticket, CanvasId, u32, u32)> {
        self.takes
            .iter()
            .filter(|(_, t)| t.feed.is_some() && t.last != now_ms)
            .filter_map(|(&k, t)| Some((k, t.canvas?, t.size.0, t.size.1)))
            .collect()
    }

    fn video(&mut self, take: Ticket, frame: Frame, now_ms: f64) {
        let Some(t) = self.takes.get_mut(&take) else { return };
        let Some(feed) = &t.feed else { return };
        t.last = now_ms;
        let start = *t.start.get_or_insert(now_ms);
        // Pictures due by now, this one included.
        let due = ((now_ms - start) / 1000.0 * t.fps).floor().max(0.0) as u64 + 1;
        let times = due.saturating_sub(t.written);
        if times == 0 {
            return;
        }
        match feed.try_send((Arc::new(resized(&frame, t.size)), times)) {
            Ok(()) => t.written = due,
            // Behind: this picture is dropped; the next one fills its time.
            Err(TrySendError::Full(_)) => {}
            Err(TrySendError::Disconnected(_)) => t.feed = None,
        }
    }

    fn stop(&mut self, take: Ticket, now: bool) -> Ticket {
        let Some(t) = self.takes.get_mut(&take) else { return take };
        t.feed = None;
        if let Some((_, stop)) = &t.sound {
            stop.store(true, Ordering::Relaxed);
        }
        let (encoder, sound) = (t.encoder.take(), t.sound.take().map(|(h, _)| h));
        if encoder.is_none() && sound.is_none() {
            return take;
        }
        let (mime, format) = (t.mime.clone(), t.format);
        let file = move || -> Option<Arc<Blob>> {
            let joined = |h: JoinHandle<Result<PathBuf, String>>| {
                h.join().unwrap_or_else(|_| Err("the encoder panicked".into()))
            };
            let bytes = finish(encoder.map(joined), sound.map(joined), format).unwrap_or_else(|e| {
                eprintln!("latch: {e}");
                Vec::new()
            });
            // `new Blob(parts, { type: mimeType || rec.mimeType || 'video/webm' })`.
            let mime = if mime.is_empty() { "video/webm".to_owned() } else { mime };
            Some(Arc::new(Blob { mime, bytes }))
        };
        if now {
            self.landed.insert(take, file());
            self.takes.remove(&take);
        } else {
            let out = self.out.clone();
            std::thread::spawn(move || {
                let _ = out.send((take, file()));
            });
        }
        take
    }

    fn png(&mut self, picture: Option<Frame>) -> Ticket {
        let ticket = self.ticket();
        let out = self.out.clone();
        std::thread::spawn(move || {
            let blob = picture.map(|p| Arc::new(Blob { mime: "image/png".into(), bytes: png(&p) }));
            let _ = out.send((ticket, blob));
        });
        ticket
    }

    fn answer(&mut self, ticket: Ticket) -> Option<Option<Arc<Blob>>> {
        self.landed.remove(&ticket)
    }

    fn frame_start(&mut self, _now_ms: f64) {
        while let Ok((ticket, file)) = self.done.try_recv() {
            self.takes.remove(&ticket);
            self.landed.insert(ticket, file);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn reads_the_encoder_list() {
        let list = "Encoders:\n V..... = Video\n ------\n V....D libvpx-vp9           libvpx VP9 (codec vp9)\n A....D libopus              libopus Opus\n";
        let names = encoder_names(list);
        assert!(names.contains("libvpx-vp9") && names.contains("libopus") && names.len() == 2, "{names:?}");
    }

    #[test]
    fn a_take_is_raw_rgba_in_and_the_type_out() {
        let r = recipe("video/mp4").unwrap();
        let a = take_args(&r, (101, 50), 30.0, 2.5e6, "t.mp4").join(" ");
        assert!(a.contains("-f rawvideo -pix_fmt rgba -s 101x50 -framerate 30 -i pipe:0"), "{a}");
        assert!(a.contains("-c:v libx264") && a.contains("pad=") && a.ends_with("-b:v 2500000 -f mp4 -y t.mp4"), "{a}");
        assert!(recipe("video/ogg").is_none());
    }

    #[test]
    fn a_resized_canvas_is_scaled_to_the_take() {
        let f = Frame::new(2, 1, vec![1, 2, 3, 4, 5, 6, 7, 8]).unwrap();
        assert_eq!(resized(&f, (4, 1)), vec![1, 2, 3, 4, 1, 2, 3, 4, 5, 6, 7, 8, 5, 6, 7, 8]);
    }

    #[test]
    fn sound_is_opus_or_aac_by_type() {
        let s = sound("audio/ogg;codecs=opus").unwrap();
        let a = sound_args(&s, 48000.0, s.format, "t.ogg").join(" ");
        assert_eq!(
            a,
            "-hide_banner -loglevel error -f f32le -ar 48000 -ac 2 -i pipe:0 -c:a libopus -b:a 128k -f ogg -y t.ogg"
        );
        assert_eq!(sound("video/webm;codecs=vp9,opus").map(|s| (s.encoder, s.format)), Some(("libopus", "webm")));
        assert_eq!(sound("audio/mp4").map(|s| (s.encoder, s.format)), Some(("aac", "mp4")));
        assert!(sound_args(&sound("audio/mp4").unwrap(), 44100.0, "mp4", "t.m4a").join(" ").contains("+faststart"));
    }

    /// A second of a 440 Hz tone, stereo, in blocks of 1024, as the audio host sends it.
    fn tone(rate: f64) -> AudioFeed {
        let (send, blocks) = channel();
        let samples: Vec<f32> = (0..rate as usize)
            .flat_map(|i| {
                let v = libm::sin(i as f64 / rate * 440.0 * std::f64::consts::TAU) as f32 * 0.5;
                [v, v]
            })
            .collect();
        for block in samples.chunks(2048) {
            send.send(block.to_vec()).unwrap();
        }
        AudioFeed { sample_rate: rate, blocks }
    }

    /// What `ffmpeg -i` says of a file's streams.
    fn streams(bytes: &[u8], ext: &str) -> String {
        let file = std::env::temp_dir().join(format!("latch-take-test-{}.{ext}", std::process::id()));
        std::fs::write(&file, bytes).unwrap();
        let out = Command::new(crate::binary().unwrap()).args(["-hide_banner", "-i"]).arg(&file).output().unwrap();
        let _ = std::fs::remove_file(&file);
        String::from_utf8_lossy(&out.stderr)
            .lines()
            .filter(|l| l.contains("Stream #") || l.contains("Duration"))
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Takes with sound on a real FFmpeg (ignored: it needs one, with libvpx and libopus).
    #[test]
    #[ignore]
    fn records_sound_alone_and_with_a_canvas() {
        let mut r = Recorder::new();
        // Sound alone, as Record Audio asks.
        assert!(r.supports("audio/webm;codecs=opus") && r.supports("audio/mp4"));
        let ask = RecordAsk { canvas: None, audio: &["a1".to_owned()], video_bits: None };
        assert_eq!(r.start("audio/webm;codecs=opus", &ask, None).err().as_deref(), Some("Nothing to record"));
        let (take, _) = r.start("audio/webm;codecs=opus", &ask, Some(tone(48000.0))).unwrap();
        assert!(r.canvases(0.0).is_empty());
        std::thread::sleep(std::time::Duration::from_millis(100));
        r.stop(take, true);
        let file = r.answer(take).unwrap().unwrap();
        assert_eq!(file.mime, "audio/webm;codecs=opus");
        let said = streams(&file.bytes, "webm");
        assert!(said.contains("Audio: opus") && !said.contains("Video:"), "{said}");
        // A canvas and its sound, in one WebM.
        let ask =
            RecordAsk { canvas: Some((CanvasId(1), 30.0, 64.0, 48.0)), audio: &["a1".to_owned()], video_bits: None };
        let (take, _) = r.start("video/webm;codecs=vp9,opus", &ask, Some(tone(44100.0))).unwrap();
        for k in 0..60 {
            let now = f64::from(k) * 1000.0 / 60.0;
            r.video(take, Frame::new(64, 48, vec![k as u8; 64 * 48 * 4]).unwrap(), now);
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        r.stop(take, true);
        let said = streams(&r.answer(take).unwrap().unwrap().bytes, "webm");
        assert!(said.contains("Video: vp9") && said.contains("Audio: opus"), "{said}");
        // And in an MP4.
        let (take, _) = r.start("video/mp4", &ask, Some(tone(48000.0))).unwrap();
        for k in 0..30 {
            r.video(take, Frame::new(64, 48, vec![k as u8; 64 * 48 * 4]).unwrap(), f64::from(k) * 1000.0 / 30.0);
        }
        r.stop(take, true);
        let said = streams(&r.answer(take).unwrap().unwrap().bytes, "mp4");
        assert!(said.contains("Video: h264") && said.contains("Audio: aac"), "{said}");
    }

    /// A take on a real FFmpeg (ignored: it needs one, with libvpx).
    #[test]
    #[ignore]
    fn records_a_canvas_as_webm() {
        let mut r = Recorder::new();
        assert!(r.supports("video/webm;codecs=vp9,opus"));
        let ask = RecordAsk { canvas: Some((CanvasId(1), 30.0, 64.0, 48.0)), audio: &[], video_bits: None };
        let (take, mime) = r.start("video/webm;codecs=vp9,opus", &ask, None).unwrap();
        assert_eq!(mime, "video/webm;codecs=vp9,opus");
        // Two seconds at 60 frames a second: 60 pictures at 30.
        for k in 0..120 {
            let now = f64::from(k) * 1000.0 / 60.0;
            assert_eq!(r.canvases(now).len(), 1);
            let v = (k * 2) as u8;
            r.video(take, Frame::new(64, 48, vec![v; 64 * 48 * 4]).unwrap(), now);
            assert!(r.canvases(now).is_empty(), "once a frame");
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        r.stop(take, true);
        let file = r.answer(take).unwrap().unwrap();
        assert_eq!(file.mime, "video/webm;codecs=vp9,opus");
        assert!(file.bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]), "an EBML header");
        let png_ticket = r.png(Frame::new(2, 2, vec![255; 16]));
        let none = r.png(None);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while std::time::Instant::now() < deadline && (r.landed.len() < 2) {
            r.frame_start(0.0);
        }
        assert!(r.answer(png_ticket).unwrap().unwrap().bytes.starts_with(b"\x89PNG"));
        assert_eq!(r.answer(none), Some(None));
    }
}
