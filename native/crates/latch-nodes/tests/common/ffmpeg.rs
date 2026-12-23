//! ffmpeg.wasm as tests/helpers/fakeFfmpeg.ts is: instances numbered from 1, each with its own
//! files, every call logged as the fake logs it. A load or a run is answered as a frame begins
//! (`ffLanded`), once as many frames have begun as the script says then, and from the script as it
//! is then: a load fails, a run crashes, exits as told, or describes its inputs and writes
//! `fake <name> <hash>` to its output (one file per frame for a pattern).

use latch_value::Value;
use latch_value::number::{number_to_string, to_fixed};
use serde_json::Value as J;
use std::collections::{BTreeMap, HashMap, VecDeque};

const TERMINATED: &str = "called FFmpeg.terminate()";

/// What a run's log says of every input (`FakeMedia`).
#[derive(Clone)]
struct Media {
    duration: f64,
    video: Option<(String, f64, f64, f64)>,
    audio: Option<String>,
    frames: u32,
}

/// `CLIP`.
fn clip() -> Media {
    Media { duration: 3.0, video: Some(("vp8".into(), 640.0, 480.0, 30.0)), audio: Some("opus".into()), frames: 3 }
}

/// `fnv(bytes)` (tests/helpers/fakeDecode.ts): FNV-1a, 32 bits.
fn fnv(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0x811c_9dc5_u32, |h, b| (h ^ u32::from(*b)).wrapping_mul(0x0100_0193))
}

/// `ffClock(s)`: `HH:MM:SS.ss`.
fn clock(s: f64) -> String {
    let h = (s / 3600.0).floor();
    let m = ((s - h * 3600.0) / 60.0).floor();
    let sec = s - h * 3600.0 - m * 60.0;
    format!("{:0>2}:{:0>2}:{:0>5}", number_to_string(h), number_to_string(m), to_fixed(sec, 2))
}

/// `describeInput(index, name, m)`.
fn describe(index: usize, name: &str, m: &Media) -> Vec<String> {
    let mut lines = vec![
        format!("Input #{index}, from '{name}':"),
        format!("  Duration: {}, start: 0.000000, bitrate: 1000 kb/s", clock(m.duration)),
    ];
    let mut stream = 0;
    if let Some((codec, w, h, fps)) = &m.video {
        lines.push(format!(
            "  Stream #{index}:{stream}: Video: {codec}, yuv420p, {}x{}, {} fps",
            number_to_string(*w),
            number_to_string(*h),
            number_to_string(*fps)
        ));
        stream += 1;
    }
    if let Some(codec) = &m.audio {
        lines.push(format!("  Stream #{index}:{stream}: Audio: {codec}, 48000 Hz, stereo"));
    }
    lines
}

enum Ask {
    Load,
    Exec(Vec<String>),
}

struct Waiting {
    n: u32,
    age: u32,
    ask: Ask,
}

#[derive(Default)]
struct Instance {
    files: BTreeMap<String, Vec<u8>>,
    terminated: bool,
}

use latch_core::net::FfmpegAnswer as Answer;

pub struct ReplayFfmpeg {
    land_frames: u32,
    media: Media,
    load_fail: Option<String>,
    crash: Option<String>,
    exit: Option<(f64, Vec<String>)>,
    instances: Vec<Instance>,
    queued: Vec<Waiting>,
    /// Answers landed, until the engine takes them (one per instance at most).
    landed: HashMap<u32, Answer>,
    progress: Vec<f64>,
    /// The `Date.now()` readings logged as answers landed, for what they set going.
    pub dates: VecDeque<f64>,
}

impl Default for ReplayFfmpeg {
    fn default() -> Self {
        ReplayFfmpeg {
            land_frames: 1,
            media: clip(),
            load_fail: None,
            crash: None,
            exit: None,
            instances: Vec::new(),
            queued: Vec::new(),
            landed: HashMap::new(),
            progress: Vec::new(),
            dates: VecDeque::new(),
        }
    }
}

fn call(name: &str, n: u32, rest: Vec<Value>) -> Value {
    let mut v = vec![name.into(), Value::Num(f64::from(n))];
    v.extend(rest);
    Value::array(v)
}

fn strings(j: &J) -> Vec<String> {
    j.as_array().expect("recording: strings").iter().map(|s| s.as_str().expect("a string").to_owned()).collect()
}

impl ReplayFfmpeg {
    /// A story's script event; false for any other.
    pub fn script(&mut self, e: &J) -> bool {
        if let Some(n) = e.get("ffmpegLandFrames") {
            self.land_frames = n.as_u64().expect("recording: ffmpegLandFrames") as u32;
        } else if let Some(m) = e.get("ffmpegMedia") {
            self.media = if m.is_null() {
                clip()
            } else {
                let num = |j: &J| j.as_f64().expect("a number");
                Media {
                    duration: num(&m["duration"]),
                    video: (!m["video"].is_null()).then(|| {
                        let v = &m["video"];
                        (v[0].as_str().expect("a codec").to_owned(), num(&v[1]), num(&v[2]), num(&v[3]))
                    }),
                    audio: m["audio"].as_str().map(str::to_owned),
                    frames: m["frames"].as_u64().expect("frames") as u32,
                }
            };
        } else if let Some(m) = e.get("ffmpegLoadFail") {
            self.load_fail = m.as_str().map(str::to_owned);
        } else if let Some(m) = e.get("ffmpegCrash") {
            self.crash = m.as_str().map(str::to_owned);
        } else if let Some(x) = e.get("ffmpegExit") {
            self.exit = (!x.is_null()).then(|| (x[0].as_f64().expect("a code"), strings(&x[1])));
        } else if let Some(p) = e.get("ffmpegProgress") {
            // Every live instance's listener hears it.
            let p = p.as_f64().expect("recording: ffmpegProgress");
            let live = self.instances.iter().filter(|i| !i.terminated).count();
            self.progress.extend(std::iter::repeat_n(p, live));
        } else {
            return false;
        }
        true
    }

    /// A frame begins: the answers due land, in the order asked. How many.
    pub fn land(&mut self) -> usize {
        for q in &mut self.queued {
            q.age += 1;
        }
        let (due, keep): (Vec<_>, Vec<_>) =
            std::mem::take(&mut self.queued).into_iter().partition(|q| q.age >= self.land_frames);
        self.queued = keep;
        for q in &due {
            let answer = match &q.ask {
                Ask::Load => match &self.load_fail {
                    Some(m) => Err(m.clone()),
                    None => Ok(None),
                },
                Ask::Exec(args) => self.run(q.n, args).map(Some),
            };
            self.landed.insert(q.n, answer);
        }
        due.len()
    }

    /// A run's answer as it lands.
    fn run(&mut self, n: u32, args: &[String]) -> Result<(f64, Vec<String>), String> {
        if let Some(c) = &self.crash {
            return Err(c.clone());
        }
        let media = self.media.clone();
        let inst = &mut self.instances[n as usize - 1];
        let inputs: Vec<&String> = args
            .iter()
            .enumerate()
            .filter(|(i, a)| *a == "-i" && i + 1 < args.len())
            .map(|(i, _)| &args[i + 1])
            .collect();
        let mut log: Vec<String> = inputs.iter().enumerate().flat_map(|(i, name)| describe(i, name, &media)).collect();
        if let Some((code, lines)) = &self.exit {
            log.extend(lines.iter().cloned());
            return Ok((*code, log));
        }
        let last = args.last();
        let before = args.len().checked_sub(2).map(|i| args[i].as_str());
        let Some(last) = last.filter(|_| before != Some("-i")) else {
            log.push("At least one output file must be specified".into());
            return Ok((1.0, log));
        };
        let seen: Vec<String> = inputs
            .iter()
            .map(|name| match inst.files.get(name.as_str()) {
                Some(d) => format!("{name}:{}:{}", d.len(), fnv(d)),
                None => format!("{name}:missing"),
            })
            .collect();
        let all: Vec<&str> = args.iter().map(String::as_str).chain(seen.iter().map(String::as_str)).collect();
        let hash = format!("{:x}", fnv(all.join("\n").as_bytes()));
        // `/%0(\d)d/.exec(last)`.
        let b = last.as_bytes();
        let pattern = (0..b.len().saturating_sub(3))
            .find(|&i| b[i] == b'%' && b[i + 1] == b'0' && b[i + 2].is_ascii_digit() && b[i + 3] == b'd');
        match pattern {
            Some(i) => {
                let width = usize::from(b[i + 2] - b'0');
                for f in 1..=media.frames {
                    let name = format!("{}{:0>width$}{}", &last[..i], f, &last[i + 4..]);
                    let bytes = format!("fake {name} {hash}").into_bytes();
                    inst.files.insert(name, bytes);
                }
            }
            None => {
                inst.files.insert(last.clone(), format!("fake {last} {hash}").into_bytes());
            }
        }
        Ok((0.0, log))
    }

    fn live(&self, n: u32) -> Result<&Instance, String> {
        let i = &self.instances[n as usize - 1];
        if i.terminated { Err(TERMINATED.into()) } else { Ok(i) }
    }

    pub fn load(&mut self, calls: &mut Vec<Value>) -> u32 {
        self.instances.push(Instance::default());
        let n = self.instances.len() as u32;
        calls.push(call("ffLoad", n, vec![]));
        self.queued.push(Waiting { n, age: 0, ask: Ask::Load });
        n
    }

    pub fn terminate(&mut self, calls: &mut Vec<Value>, n: u32) {
        calls.push(call("ffTerminate", n, vec![]));
        self.instances[n as usize - 1].terminated = true;
        // ffmpeg.wasm rejects what the worker was still answering.
        let (mine, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut self.queued).into_iter().partition(|q| q.n == n);
        self.queued = rest;
        for q in mine {
            self.landed.insert(q.n, Err(TERMINATED.into()));
        }
    }

    pub fn write(&mut self, calls: &mut Vec<Value>, n: u32, name: &str, data: &[u8]) -> Result<(), String> {
        self.live(n)?;
        calls.push(call(
            "ffWrite",
            n,
            vec![name.into(), Value::Num(data.len() as f64), Value::Num(f64::from(fnv(data)))],
        ));
        self.instances[n as usize - 1].files.insert(name.to_owned(), data.to_vec());
        Ok(())
    }

    pub fn exec(&mut self, calls: &mut Vec<Value>, n: u32, args: &[String]) -> Result<(), String> {
        self.live(n)?;
        let list = Value::array(args.iter().map(|a| Value::from(a.as_str())).collect());
        calls.push(call("ffExec", n, vec![list]));
        self.queued.push(Waiting { n, age: 0, ask: Ask::Exec(args.to_vec()) });
        Ok(())
    }

    pub fn list(&mut self, calls: &mut Vec<Value>, n: u32, path: &str) -> Result<Vec<(String, bool)>, String> {
        let files = self.live(n)?.files.keys().map(|k| (k.clone(), false));
        let list = [(".".to_owned(), true), ("..".to_owned(), true)].into_iter().chain(files).collect();
        calls.push(call("ffList", n, vec![path.into()]));
        Ok(list)
    }

    pub fn read(&mut self, calls: &mut Vec<Value>, n: u32, name: &str) -> Result<Vec<u8>, String> {
        self.live(n)?;
        calls.push(call("ffRead", n, vec![name.into()]));
        self.instances[n as usize - 1].files.get(name).cloned().ok_or_else(|| format!("ErrnoError: FS error ({name})"))
    }

    pub fn delete(&mut self, calls: &mut Vec<Value>, n: u32, name: &str) -> Result<(), String> {
        self.live(n)?;
        calls.push(call("ffDelete", n, vec![name.into()]));
        self.instances[n as usize - 1].files.remove(name);
        Ok(())
    }

    pub fn answer(&mut self, n: u32) -> Option<Answer> {
        self.landed.remove(&n)
    }

    pub fn progress(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.progress)
    }
}
