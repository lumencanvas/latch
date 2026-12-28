//! Cameras filmed by FFmpeg, where LATCH has no system API of its own for them: Video4Linux
//! ([`v4l2`]) and DirectShow ([`dshow`]). Each camera is an FFmpeg reading it and writing pictures
//! to a pipe as PAM, whose header says each one's size; a thread takes them as they come.
//!
//! A Mac's are AVFoundation's (`latch-net`'s `live_camera`). A Raspberry Pi's own camera module is
//! libcamera's, not Video4Linux's: `libcamerify latch …` shows it as one.

// Both systems' halves are built, and tested, everywhere; each system uses its own.
#[cfg_attr(not(windows), allow(dead_code))]
mod dshow;
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod v4l2;

use latch_core::host::{CameraDevice, CameraHost, Filmed};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

/// A refusal as `getUserMedia` words it: `(name, message)`.
type Refusal = (String, String);

/// How long a camera has to give its first picture. Some take seconds to wake.
const FIRST_PICTURE: Duration = Duration::from_secs(10);

/// The system's cameras, through FFmpeg.
pub struct FfmpegCameras;

impl CameraHost for FfmpegCameras {
    fn cameras(&self) -> Vec<CameraDevice> {
        #[cfg(target_os = "linux")]
        return v4l2::cameras(Path::new("/sys/class/video4linux"), Path::new("/dev"));
        #[cfg(windows)]
        return crate::binary().map(|ffmpeg| dshow::cameras(&ffmpeg)).unwrap_or_default();
        #[cfg(not(any(target_os = "linux", windows)))]
        Vec::new()
    }

    fn open(&self, camera: &CameraDevice, size: (u32, u32), filmed: Filmed) -> Result<Box<dyn Send>, Refusal> {
        let ffmpeg = crate::binary().map_err(|e| ("NotReadableError".to_owned(), e))?;
        #[cfg(windows)]
        let ways = dshow::ways(&ffmpeg, &camera.id, size);
        #[cfg(not(windows))]
        let ways = v4l2::ways(&camera.id, size);
        film(&ffmpeg, &ways, size, filmed)
    }
}

/// Films by the first of `ways` (FFmpeg's input options, its `-i` included) that gives a picture.
fn film(ffmpeg: &Path, ways: &[Vec<String>], size: (u32, u32), filmed: Filmed) -> Result<Box<dyn Send>, Refusal> {
    let filmed = Arc::new(Mutex::new(filmed));
    let mut why = refusal("");
    for way in ways {
        match Filming::start(ffmpeg, way, size, &filmed) {
            Ok(filming) => return Ok(Box::new(filming)),
            Err(said) => {
                why = refusal(&said);
                // Another way of asking won't find a camera, or let us at it.
                if why.0 != "NotReadableError" {
                    break;
                }
            }
        }
    }
    Err(why)
}

/// What a camera that won't open comes to, by what FFmpeg says of it.
fn refusal(said: &str) -> Refusal {
    let any = |of: &[&str]| of.iter().any(|t| said.contains(t));
    let (name, message) = if any(&["Permission denied"]) {
        ("NotAllowedError", "Permission denied")
    } else if any(&["Not a video capture device", "No such file", "No such device", "Could not find video device"]) {
        ("NotFoundError", "Requested device not found")
    } else {
        ("NotReadableError", "Could not start video source")
    };
    (name.to_owned(), message.to_owned())
}

/// The picture cut to the shape asked for, then brought down to its size, as Chrome does with a
/// camera that has no such size of its own (`resizeMode: 'crop-and-scale'`). Never made larger.
fn shaped((w, h): (u32, u32)) -> String {
    format!("crop=w='min(iw,ih*{w}/{h})':h='min(ih,iw*{h}/{w})',scale=w='min({w},iw)':h='min({h},ih)'")
}

/// A camera being filmed, until it's let go of.
struct Filming {
    ffmpeg: Child,
    /// Let go of, so FFmpeg ending is no news.
    done: Arc<AtomicBool>,
}

impl Filming {
    /// FFmpeg on its first picture; else what it said.
    fn start(ffmpeg: &Path, way: &[String], size: (u32, u32), filmed: &Arc<Mutex<Filmed>>) -> Result<Filming, String> {
        let mut child = latch_cache::command(ffmpeg)
            .args(["-hide_banner", "-nostdin", "-loglevel", "error", "-fflags", "nobuffer"])
            .args(way)
            .args(["-map", "0:v:0", "-vf", &shaped(size), "-fps_mode", "passthrough"])
            .args(["-c:v", "pam", "-pix_fmt", "rgba", "-f", "image2pipe", "pipe:1"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let (pictures, mut errors) = (child.stdout.take(), child.stderr.take());
        let mut filming = Filming { ffmpeg: child, done: Arc::default() };

        let said = Arc::new(Mutex::new(String::new()));
        let saying = {
            let said = Arc::clone(&said);
            std::thread::spawn(move || {
                let mut some = [0; 1024];
                while let Some(n) = errors.as_mut().and_then(|e| e.read(&mut some).ok()).filter(|n| *n > 0) {
                    let mut said = said.lock().unwrap_or_else(PoisonError::into_inner);
                    // The first of it says why; a camera with bad frames can go on for hours.
                    if said.len() < 4096 {
                        said.push_str(&String::from_utf8_lossy(&some[..n]));
                    }
                }
            })
        };
        let (begun, begins) = sync_channel(1);
        {
            let (filmed, done) = (Arc::clone(filmed), Arc::clone(&filming.done));
            std::thread::spawn(move || {
                let mut from = BufReader::with_capacity(1 << 16, pictures.expect("piped above"));
                let mut any = false;
                while let Some((w, h, rgba)) = picture(&mut from) {
                    filmed.lock().unwrap_or_else(PoisonError::into_inner)(w, h, rgba);
                    if !any {
                        any = true;
                        let _ = begun.send(());
                    }
                }
                if any && !done.load(Ordering::Acquire) {
                    eprintln!("latch: a camera stopped (unplugged?): its last picture stays");
                }
            });
        }
        match begins.recv_timeout(FIRST_PICTURE) {
            Ok(()) => Ok(filming),
            Err(RecvTimeoutError::Timeout) => Err("no picture came".into()),
            // It ended without one: all it had to say is in once its errors end.
            Err(RecvTimeoutError::Disconnected) => {
                let _ = filming.end();
                let _ = saying.join();
                Err(said.lock().unwrap_or_else(PoisonError::into_inner).clone())
            }
        }
    }

    fn end(&mut self) -> std::io::Result<ExitStatus> {
        self.done.store(true, Ordering::Release);
        let _ = self.ffmpeg.kill();
        self.ffmpeg.wait()
    }
}

impl Drop for Filming {
    fn drop(&mut self) {
        let _ = self.end();
    }
}

/// The next PAM picture in a stream of them, its pixels RGBA (`-pix_fmt rgba`): None at its end.
fn picture(from: &mut impl BufRead) -> Option<(u32, u32, Vec<u8>)> {
    let (mut w, mut h, mut depth) = (0u32, 0u32, 0u32);
    let mut line = String::new();
    loop {
        line.clear();
        if from.read_line(&mut line).ok()? == 0 {
            return None;
        }
        match line.trim_end().split_once(' ') {
            Some(("WIDTH", n)) => w = n.parse().ok()?,
            Some(("HEIGHT", n)) => h = n.parse().ok()?,
            Some(("DEPTH", n)) => depth = n.parse().ok()?,
            None if line == "ENDHDR\n" => break,
            _ => {}
        }
    }
    if depth != 4 || !(1..=16384).contains(&w) || !(1..=16384).contains(&h) {
        return None;
    }
    let mut rgba = vec![0; w as usize * h as usize * 4];
    from.read_exact(&mut rgba).ok()?;
    Some((w, h, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;
    use std::time::Instant;

    #[test]
    fn pictures_are_read_one_after_another() {
        let pam = |w: usize, h: usize, of: u8| {
            let mut p =
                format!("P7\nWIDTH {w}\nHEIGHT {h}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n").into_bytes();
            p.extend(vec![of; w * h * 4]);
            p
        };
        // A picture's bytes can look like lines (10 is a line's end), and the last is cut short.
        let mut stream = [pam(2, 1, 10), pam(3, 2, 200), pam(4, 4, 1)].concat();
        stream.truncate(stream.len() - 1);
        let mut from = stream.as_slice();
        assert_eq!(picture(&mut from), Some((2, 1, vec![10; 8])));
        assert_eq!(picture(&mut from), Some((3, 2, vec![200; 24])));
        assert_eq!(picture(&mut from), None);
        assert_eq!(picture(&mut "P6\n2 2\n255\n".as_bytes()), None);
    }

    #[test]
    fn a_refusal_is_worded_as_a_browsers() {
        let name = |said: &str| refusal(said).0;
        assert_eq!(name("[video4linux2,v4l2 @ 0x1] Not a video capture device."), "NotFoundError");
        assert_eq!(name("Cannot open video device /dev/video0: Permission denied"), "NotAllowedError");
        assert_eq!(name("Cannot open video device /dev/video0: Device or resource busy"), "NotReadableError");
    }

    /// The picture's sizes FFmpeg gives for a source of `there` asked for at `size`, through all of
    /// this but the camera: its test pattern stands in for one. None without an FFmpeg here.
    fn filmed(ways: &[Vec<String>], size: (u32, u32)) -> Option<Result<(u32, u32), String>> {
        let ffmpeg = crate::binary().ok()?;
        let (send, pictures) = channel();
        let took = move |w, h, rgba: Vec<u8>| {
            assert_eq!(rgba.len(), (w * h * 4) as usize);
            let _ = send.send((w, h));
        };
        let filming = match film(&ffmpeg, ways, size, Box::new(took)) {
            Ok(f) => f,
            Err(e) => return Some(Err(e.0)),
        };
        // More than the first, as they come.
        let shape = pictures.recv_timeout(FIRST_PICTURE).unwrap();
        for _ in 0..4 {
            assert_eq!(pictures.recv_timeout(FIRST_PICTURE), Ok(shape));
        }
        drop(filming);
        // Its FFmpeg is gone with it: the pictures end.
        let ended = Instant::now();
        while pictures.recv_timeout(FIRST_PICTURE).is_ok() {}
        assert!(ended.elapsed() < Duration::from_secs(2));
        Some(Ok(shape))
    }

    #[test]
    fn a_camera_films_in_the_shape_asked_for() {
        let pattern = |size: &str| {
            ["-re", "-f", "lavfi", "-i", &format!("testsrc2=size={size}:rate=60")].map(str::to_owned).to_vec()
        };
        let Some(wide) = filmed(&[pattern("1280x720")], (640, 480)) else {
            eprintln!("skipped: no FFmpeg here");
            return;
        };
        assert_eq!(wide, Ok((640, 480)));
        assert_eq!(filmed(&[pattern("640x480")], (640, 480)).unwrap(), Ok((640, 480)));
        // A camera with less than was asked for keeps its pixels.
        assert_eq!(filmed(&[pattern("640x480")], (1280, 720)).unwrap(), Ok((640, 360)));
        // A way the camera refuses goes on to the next, and with none left it's refused.
        let refused = vec!["-f".into(), "lavfi".into(), "-i".into(), "nosuchfilter".into()];
        assert_eq!(filmed(&[refused.clone(), pattern("64x48")], (64, 48)).unwrap(), Ok((64, 48)));
        assert_eq!(filmed(&[refused], (64, 48)).unwrap(), Err("NotReadableError".into()));
    }
}
