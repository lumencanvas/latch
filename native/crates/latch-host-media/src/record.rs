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
//! Sound isn't recorded yet. The audio host has no `MediaStreamDestination`, so a take records
//! its canvas alone, as a browser does when the stream has no audio track.

use latch_core::canvas::CanvasId;
use latch_core::host::{Frame, RecorderHost};
use latch_core::net::{RecordAsk, Ticket};
use latch_value::Blob;
use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, Sender, SyncSender, TrySendError, channel, sync_channel};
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

/// A take being recorded.
struct Take {
    canvas: CanvasId,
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
    encoder: Option<JoinHandle<Result<Vec<u8>, String>>>,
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
            let Ok(out) = Command::new(binary).args(["-hide_banner", "-encoders"]).stdin(Stdio::null()).output() else {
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

/// A take's encoder: pictures in, each written as often as asked, until the feed closes; then
/// the file.
fn encode(args: Vec<String>, file: PathBuf, frames: Receiver<(Arc<Vec<u8>>, u64)>) -> Result<Vec<u8>, String> {
    let binary = crate::binary()?;
    let mut child = Command::new(binary)
        .args(&args)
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
        'feed: while let Ok((rgba, times)) = frames.recv() {
            for _ in 0..times {
                if input.write_all(&rgba).is_err() {
                    break 'feed;
                }
            }
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let log = log.join().unwrap_or_default();
    let bytes = std::fs::read(&file);
    let _ = std::fs::remove_file(&file);
    match bytes {
        Ok(b) if status.success() => Ok(b),
        _ => Err(format!("FFmpeg couldn't record ({status}): {}", log.trim())),
    }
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
        match recipe(mime) {
            Some(r) => self.encoders().contains(r.encoder),
            None => false,
        }
    }

    fn start(&mut self, mime: &str, ask: &RecordAsk<'_>) -> Result<(Ticket, String), String> {
        let Some((canvas, fps, w, h)) = ask.canvas else {
            return Err("recording sound alone isn't supported here yet".into());
        };
        let Some(r) = recipe(mime) else {
            return Err("this FFmpeg has no VP9, VP8 or H.264 encoder to record with".into());
        };
        let size = (w.max(1.0) as u32, h.max(1.0) as u32);
        let fps = if fps.is_finite() && fps > 0.0 { fps.min(240.0) } else { 30.0 };
        let take = self.ticket();
        let file = std::env::temp_dir().join(format!("latch-take-{}-{take}.{}", std::process::id(), r.format));
        let args = take_args(&r, size, fps, ask.video_bits.unwrap_or(DEFAULT_BITS), &file.to_string_lossy());
        let (feed, frames) = sync_channel(QUEUE);
        let encoder = std::thread::spawn(move || encode(args, file, frames));
        self.takes.insert(
            take,
            Take {
                canvas,
                size,
                fps,
                mime: mime.to_owned(),
                start: None,
                last: f64::NAN,
                written: 0,
                feed: Some(feed),
                encoder: Some(encoder),
            },
        );
        Ok((take, mime.to_owned()))
    }

    fn canvases(&mut self, now_ms: f64) -> Vec<(Ticket, CanvasId, u32, u32)> {
        self.takes
            .iter()
            .filter(|(_, t)| t.feed.is_some() && t.last != now_ms)
            .map(|(&k, t)| (k, t.canvas, t.size.0, t.size.1))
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
        let (Some(encoder), mime) = (t.encoder.take(), t.mime.clone()) else { return take };
        let file = move || -> Option<Arc<Blob>> {
            let bytes = encoder.join().unwrap_or_else(|_| Err("the encoder panicked".into())).unwrap_or_else(|e| {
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

    /// A take on a real FFmpeg (ignored: it needs one, with libvpx).
    #[test]
    #[ignore]
    fn records_a_canvas_as_webm() {
        let mut r = Recorder::new();
        assert!(r.supports("video/webm;codecs=vp9,opus"));
        let ask = RecordAsk { canvas: Some((CanvasId(1), 30.0, 64.0, 48.0)), audio: &[], video_bits: None };
        let (take, mime) = r.start("video/webm;codecs=vp9,opus", &ask).unwrap();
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
