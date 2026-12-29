//! The FFmpeg nodes' service: ffmpeg.wasm's calls (`load`, `writeFile`, `exec`, `listDir`,
//! `readFile`, `deleteFile`, `terminate`) on FFmpeg's command line.
//!
//! An instance's files are a folder of its own, which is also the working folder of its runs.
//! That way the names a node writes and passes (`input.mp4`, `f%06d.png`) mean what they mean in
//! ffmpeg.wasm's file system, where `/` is both the root and the working folder. A run is a
//! process with `-nostdin`, since ffmpeg.wasm has no input either.
//!
//! The log is what the process writes, line by line, as Emscripten's stderr flushes it: at each
//! `\n`. So the `\r`-ended progress reports collect into the line that ends them, as they do in
//! the browser. Progress is each report's `time=` over the first input's `Duration:`. Answers land
//! when a frame starts, as the browser's land in a later task.

use latch_core::host::FfmpegHost;
use latch_core::net::FfmpegAnswer;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};

/// What a call on an instance that isn't loaded, or was terminated, throws (ffmpeg.wasm's words).
pub const NOT_LOADED: &str = "ffmpeg is not loaded, call `await ffmpeg.load()` first";
/// What a terminated instance's waiting call fails with.
pub const TERMINATED: &str = "called FFmpeg.terminate()";
/// Emscripten's error for a file it can't find, read or make.
pub const FS_ERROR: &str = "FS error";

enum Event {
    Loaded(Result<(), String>),
    Progress(f64),
    Exited(Result<(f64, Vec<String>), String>),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Loading,
    Ready,
    Running,
    Gone,
}

/// A run's process, shared with the call that may terminate it.
#[derive(Default)]
struct Run {
    child: Option<Child>,
    /// Terminated before or while it ran: it mustn't start, and its end isn't news.
    stopped: bool,
}

struct Instance {
    dir: PathBuf,
    state: State,
    answer: Option<FfmpegAnswer>,
    run: Option<Arc<Mutex<Run>>>,
}

impl Instance {
    fn stop(&mut self) {
        if let Some(run) = self.run.take() {
            let mut run = run.lock().unwrap_or_else(PoisonError::into_inner);
            run.stopped = true;
            if let Some(mut c) = run.child.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// FFmpeg for the FFmpeg nodes (`Net::ffmpeg_*`).
pub struct FfmpegService {
    binary: Option<Result<PathBuf, String>>,
    instances: HashMap<u32, Instance>,
    next: u32,
    out: Sender<(u32, Event)>,
    events: Receiver<(u32, Event)>,
    progress: Vec<f64>,
}

impl Default for FfmpegService {
    fn default() -> Self {
        Self::new()
    }
}

impl FfmpegService {
    pub fn new() -> FfmpegService {
        let (out, events) = channel();
        FfmpegService { binary: None, instances: HashMap::new(), next: 1, out, events, progress: Vec::new() }
    }

    /// The instance, if a call can use its files now.
    fn usable(&mut self, ff: u32) -> Result<&mut Instance, String> {
        match self.instances.get_mut(&ff) {
            Some(i) if matches!(i.state, State::Ready | State::Running) => Ok(i),
            _ => Err(NOT_LOADED.into()),
        }
    }
}

impl Drop for FfmpegService {
    fn drop(&mut self) {
        for i in self.instances.values_mut() {
            i.stop();
        }
    }
}

/// `name` in ffmpeg.wasm's file system, as a path in the instance's folder. Names are relative to
/// `/`, which is both the root and the working folder; a name can't climb out with `..`.
pub fn path_in(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let mut p = dir.to_path_buf();
    for part in name.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err(FS_ERROR.into()),
            part => p.push(part),
        }
    }
    Ok(p)
}

/// Whether the binary runs at all (`ffmpeg -version`).
fn check(binary: &Path) -> Result<(), String> {
    let status = latch_cache::command(binary)
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    match status {
        Ok(s) if s.success() => Ok(()),
        Ok(s) => Err(format!("{} -version failed ({s})", binary.display())),
        Err(e) => Err(format!("couldn't run {}: {e}", binary.display())),
    }
}

/// A run's output cut as Emscripten's stderr flushes it, and its progress.
#[derive(Default)]
pub struct Log {
    pub lines: Vec<String>,
    line: Vec<u8>,
    /// What came since the last `\r` or `\n`: a report, or part of one.
    report: Vec<u8>,
    duration: Option<f64>,
}

impl Log {
    /// More output: the progress of each report it completes.
    pub fn push(&mut self, bytes: &[u8]) -> Vec<f64> {
        let mut progress = Vec::new();
        for &b in bytes {
            if b == b'\n' || b == b'\r' {
                if let Some(p) = self.report_done() {
                    progress.push(p);
                }
            } else {
                self.report.push(b);
            }
            if b == b'\n' {
                self.lines.push(String::from_utf8_lossy(&self.line).into_owned());
                self.line.clear();
            } else {
                self.line.push(b);
            }
        }
        progress
    }

    /// The output's end, flushing what's left as Emscripten does at exit.
    pub fn end(&mut self) -> Vec<f64> {
        let p = self.report_done().into_iter().collect();
        if !self.line.is_empty() {
            self.lines.push(String::from_utf8_lossy(&self.line).into_owned());
            self.line.clear();
        }
        p
    }

    fn report_done(&mut self) -> Option<f64> {
        let text = String::from_utf8_lossy(&self.report).into_owned();
        self.report.clear();
        if self.duration.is_none()
            && let Some(at) = text.find("Duration: ")
        {
            self.duration = clock(text[at + 10..].split(',').next().unwrap_or(""));
        }
        let at = text.find("time=")?;
        let time = clock(text[at + 5..].split_whitespace().next().unwrap_or(""))?;
        self.duration.filter(|&d| d > 0.0).map(|d| time / d)
    }
}

/// `[-]HH:MM:SS.cc` in seconds, as FFmpeg writes times.
pub fn clock(s: &str) -> Option<f64> {
    let (sign, s) = s.strip_prefix('-').map_or((1.0, s), |r| (-1.0, r));
    let mut parts = s.split(':');
    let (h, m, sec) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() {
        return None;
    }
    let (h, m, sec): (f64, f64, f64) = (h.parse().ok()?, m.parse().ok()?, sec.parse().ok()?);
    Some(sign * (h * 3600.0 + m * 60.0 + sec))
}

/// One run, on its own thread: the process's output read as it comes, then how it ended.
fn run(ff: u32, binary: PathBuf, dir: PathBuf, args: Vec<String>, slot: Arc<Mutex<Run>>, out: Sender<(u32, Event)>) {
    let mut cmd = latch_cache::command(&binary);
    cmd.arg("-nostdin")
        .args(&args)
        .current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let (stderr, stdout) = {
        let mut run = slot.lock().unwrap_or_else(PoisonError::into_inner);
        if run.stopped {
            return;
        }
        match cmd.spawn() {
            Ok(mut c) => {
                let pipes = (c.stderr.take(), c.stdout.take());
                run.child = Some(c);
                pipes
            }
            Err(e) => {
                let _ = out.send((ff, Event::Exited(Err(format!("couldn't run {}: {e}", binary.display())))));
                return;
            }
        }
    };
    // Its standard output (nothing, unless a node writes to a pipe) after its log.
    let stdout = std::thread::spawn(move || {
        let mut text = Vec::new();
        if let Some(mut s) = stdout {
            let _ = s.read_to_end(&mut text);
        }
        text
    });
    let mut log = Log::default();
    if let Some(mut s) = stderr {
        let mut buf = [0u8; 8192];
        while let Ok(n) = s.read(&mut buf) {
            if n == 0 {
                break;
            }
            for p in log.push(&buf[..n]) {
                let _ = out.send((ff, Event::Progress(p)));
            }
        }
    }
    for p in log.end() {
        let _ = out.send((ff, Event::Progress(p)));
    }
    let mut rest = Log::default();
    rest.push(&stdout.join().unwrap_or_default());
    rest.end();
    log.lines.extend(rest.lines);
    let status = {
        let mut run = slot.lock().unwrap_or_else(PoisonError::into_inner);
        match run.child.take() {
            Some(mut c) if !run.stopped => c.wait(),
            _ => return,
        }
    };
    let ended = match status.map(|s| s.code()) {
        Ok(Some(code)) => Ok((f64::from(code), log.lines)),
        Ok(None) => Err("FFmpeg was stopped by a signal".into()),
        Err(e) => Err(e.to_string()),
    };
    let _ = out.send((ff, Event::Exited(ended)));
}

impl FfmpegHost for FfmpegService {
    fn load(&mut self) -> u32 {
        let ff = self.next;
        self.next += 1;
        let dir = std::env::temp_dir().join(format!("latch-ffmpeg-{}-{ff}", std::process::id()));
        let binary = self.binary.get_or_insert_with(crate::binary).clone();
        self.instances.insert(ff, Instance { dir: dir.clone(), state: State::Loading, answer: None, run: None });
        let out = self.out.clone();
        std::thread::spawn(move || {
            let loaded = binary.and_then(|b| {
                let _ = std::fs::remove_dir_all(&dir);
                std::fs::create_dir_all(&dir).map_err(|e| format!("couldn't make {}: {e}", dir.display()))?;
                check(&b)
            });
            let _ = out.send((ff, Event::Loaded(loaded)));
        });
        ff
    }

    fn terminate(&mut self, ff: u32) {
        let Some(i) = self.instances.get_mut(&ff) else { return };
        if matches!(i.state, State::Loading | State::Running) {
            i.answer = Some(Err(TERMINATED.into()));
        }
        i.stop();
        i.state = State::Gone;
    }

    fn write(&mut self, ff: u32, name: &str, data: &[u8]) -> Result<(), String> {
        let i = self.usable(ff)?;
        std::fs::write(path_in(&i.dir, name)?, data).map_err(|_| FS_ERROR.into())
    }

    fn exec(&mut self, ff: u32, args: &[String]) -> Result<(), String> {
        let binary = match &self.binary {
            Some(Ok(b)) => b.clone(),
            _ => return Err(NOT_LOADED.into()),
        };
        let out = self.out.clone();
        let i = self.usable(ff)?;
        if i.state == State::Running {
            return Err("FFmpeg is already running".into());
        }
        let slot = Arc::new(Mutex::new(Run::default()));
        i.run = Some(slot.clone());
        i.state = State::Running;
        let (dir, args) = (i.dir.clone(), args.to_vec());
        std::thread::spawn(move || run(ff, binary, dir, args, slot, out));
        Ok(())
    }

    fn list(&mut self, ff: u32, path: &str) -> Result<Vec<(String, bool)>, String> {
        let i = self.usable(ff)?;
        let read = std::fs::read_dir(path_in(&i.dir, path)?).map_err(|_| FS_ERROR.to_string())?;
        // Emscripten's readdir starts with these two.
        let mut entries = vec![(".".to_string(), true), ("..".to_string(), true)];
        for e in read.flatten() {
            let dir = e.file_type().is_ok_and(|t| t.is_dir());
            entries.push((e.file_name().to_string_lossy().into_owned(), dir));
        }
        Ok(entries)
    }

    fn read(&mut self, ff: u32, name: &str) -> Result<Vec<u8>, String> {
        let i = self.usable(ff)?;
        std::fs::read(path_in(&i.dir, name)?).map_err(|_| FS_ERROR.into())
    }

    fn delete(&mut self, ff: u32, name: &str) -> Result<(), String> {
        let i = self.usable(ff)?;
        std::fs::remove_file(path_in(&i.dir, name)?).map_err(|_| FS_ERROR.into())
    }

    fn answer(&mut self, ff: u32) -> Option<FfmpegAnswer> {
        self.instances.get_mut(&ff)?.answer.take()
    }

    fn progress(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.progress)
    }

    fn frame_start(&mut self) {
        while let Ok((ff, event)) = self.events.try_recv() {
            let Some(i) = self.instances.get_mut(&ff) else { continue };
            match (event, i.state) {
                (Event::Loaded(r), State::Loading) => {
                    i.state = if r.is_ok() { State::Ready } else { State::Gone };
                    i.answer = Some(r.map(|()| None));
                }
                (Event::Progress(p), State::Running) => self.progress.push(p),
                (Event::Exited(r), State::Running) => {
                    i.state = State::Ready;
                    i.run = None;
                    i.answer = Some(r.map(Some));
                }
                // Terminated meanwhile: no longer news.
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_paths_in_the_instance_folder() {
        let d = Path::new("/x");
        assert_eq!(path_in(d, "input.mp4").unwrap(), Path::new("/x/input.mp4"));
        assert_eq!(path_in(d, "/a//b/./c.png").unwrap(), Path::new("/x/a/b/c.png"));
        assert_eq!(path_in(d, "/").unwrap(), Path::new("/x"));
        assert_eq!(path_in(d, "../etc/passwd"), Err(FS_ERROR.into()));
    }

    #[test]
    fn times_read_as_ffmpeg_writes_them() {
        assert_eq!(clock("00:00:05.00"), Some(5.0));
        assert_eq!(clock("01:02:03.50"), Some(3723.5));
        assert_eq!(clock("-00:00:00.04"), Some(-0.04));
        assert_eq!(clock("N/A"), None);
    }

    #[test]
    fn the_log_flushes_at_newlines_and_reports_progress() {
        let mut log = Log::default();
        assert!(log.push(b"Input #0, gif, from 'input.gif':\n  Duration: 00:00:02.00, start: 0").is_empty());
        assert!(log.push(b".000000, bitrate: 81 kb/s\n").is_empty());
        let p = log.push(b"frame=   10 fps=0.0 q=-0.0 size=       0kB time=00:00:00.50 bitrate=N/A\r");
        assert_eq!(p, vec![0.25]);
        let p = log.push(b"frame=   20 time=00:00:02.00 bitrate=N/A\n");
        assert_eq!(p, vec![1.0]);
        log.push(b"[out#0] video:1kB");
        log.end();
        assert_eq!(
            log.lines,
            [
                "Input #0, gif, from 'input.gif':",
                "  Duration: 00:00:02.00, start: 0.000000, bitrate: 81 kb/s",
                "frame=   10 fps=0.0 q=-0.0 size=       0kB time=00:00:00.50 bitrate=N/A\rframe=   20 time=00:00:02.00 bitrate=N/A",
                "[out#0] video:1kB",
            ]
        );
    }

    /// The service on a real FFmpeg (ignored: it needs one, `binary`).
    #[test]
    #[ignore]
    fn runs_ffmpeg_as_ffmpeg_wasm_would() {
        let mut s = FfmpegService::new();
        let wait = |s: &mut FfmpegService, ff: u32| loop {
            s.frame_start();
            if let Some(a) = s.answer(ff) {
                return a;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        let ff = s.load();
        assert_eq!(s.write(ff, "x", b""), Err(NOT_LOADED.into()));
        assert_eq!(wait(&mut s, ff), Ok(None));
        let args: Vec<String> = "-f lavfi -i testsrc=duration=2:size=64x48:rate=10 -pix_fmt yuv420p out.mp4"
            .split(' ')
            .map(String::from)
            .collect();
        s.exec(ff, &args).unwrap();
        let (code, _) = wait(&mut s, ff).unwrap().unwrap();
        assert_eq!(code, 0.0);
        let names: Vec<String> = s.list(ff, "/").unwrap().into_iter().map(|(n, _)| n).collect();
        assert!(names.contains(&"out.mp4".to_string()), "{names:?}");
        let mp4 = s.read(ff, "out.mp4").unwrap();
        // A round trip, and progress reported against the input's length.
        s.write(ff, "input.mp4", &mp4).unwrap();
        s.exec(ff, &["-i".into(), "input.mp4".into(), "out.gif".into()]).unwrap();
        let (code, log) = wait(&mut s, ff).unwrap().unwrap();
        assert_eq!(code, 0.0, "{log:?}");
        let p = s.progress();
        assert!(!p.is_empty() && p.iter().all(|&p| p > 0.0 && p <= 1.01), "{p:?}");
        assert!(s.read(ff, "out.gif").unwrap().starts_with(b"GIF8"));
        // Probe: no output, so exit 1 and the input described in the log.
        s.exec(ff, &["-hide_banner".into(), "-i".into(), "input.mp4".into()]).unwrap();
        let (code, log) = wait(&mut s, ff).unwrap().unwrap();
        assert_eq!(code, 1.0);
        assert!(log.iter().any(|l| l.contains("Duration: 00:00:02.00")), "{log:?}");
        s.delete(ff, "out.gif").unwrap();
        assert_eq!(s.read(ff, "out.gif"), Err(FS_ERROR.into()));
        // Terminated mid-run: the run fails, and the instance is gone.
        let long: Vec<String> =
            "-f lavfi -i testsrc=duration=600:size=640x480:rate=30 long.mp4".split(' ').map(String::from).collect();
        s.exec(ff, &long).unwrap();
        s.terminate(ff);
        assert_eq!(s.answer(ff), Some(Err(TERMINATED.into())));
        assert_eq!(s.list(ff, "/"), Err(NOT_LOADED.into()));
    }
}
