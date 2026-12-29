//! ZONOS3 Mini, as Zyphra's own server runs it (MIT; ggml, on the GPU of an Apple Silicon Mac): a
//! program beside the player, started with the first thing it's asked and spoken to over this
//! computer's own loopback. Its weights (Apache-2.0, 1.2 GB) come from Hugging Face at the
//! revision the browser's come from, so a preset or a cloned voice speaks in both
//! (src/renderer/services/ai/zonos.ts).
//!
//! The server listens on a port of its own choosing and answers only who has the token it was
//! started with: any page in a browser can reach a port on this computer.

use crate::reading::{Reader, Segment};
use crate::{Engine, Manner};
use latch_value::{base64, math};
use serde_json::{Value as J, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Stdio};
use std::sync::mpsc::channel;
use std::time::Duration;

/// Its weights and presets, at the revision `zonos.ts` pins.
const WEIGHTS: &str =
    "https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/8843977b1f3340c2bd8d7082692809ad5189e33c/gguf/";
/// The files it's started with: the flag each goes after, its SHA-256 and its size.
const FILES: [(&str, &str, &str, u64); 4] = [
    ("", "backbone-ptq.gguf", "66fceb6d73a8c30bde80249e4112bb308380ab7f3384fa11c8e4048115e4ceec", 663_150_624),
    ("--zac", "zac-keep2.gguf", "834e5b70b88294afc3c702a478487e0664dcc6b574c16fc6167d72444aabeafd", 452_325_440),
    (
        "--spk-encoder",
        "spk-encoder.gguf",
        "9539f340b70be246005403b9c254732e180e85e0b3c57fb1973f0d6bc6c59bdc",
        45_385_728,
    ),
    ("--steer", "steer.gguf", "6e8e3f86e89a09801ce083b9286f43263ec696acfaff72e25aca537aa9efa90c", 204_960),
];

/// How long it may take to start: its GPU programs are built the first time (20 s on an M1).
const STARTS_WITHIN: Duration = Duration::from_secs(180);
/// The longest piece of a text it's given, as `madeVoice.ts` cuts one.
const PIECE: u32 = 300;
/// How many numbers a voice is.
const VOICE: usize = 192;

const NOT_HERE: &str = "its engine isn't installed here (native/fetch-runtime.sh zonos3)";

/// `ZONOS_DIRECTIONS`: a mood's dial, and how far it's turned.
const MOODS: [(&str, &str, f64); 6] = [
    ("happy", "emotions.happy", 4.0),
    ("sad", "emotions.sad", 6.0),
    ("angry", "emotions.angry", 4.0),
    ("calm", "emotions.serene", 4.0),
    ("scared", "emotions.scared", 12.0),
    ("confused", "emotions.confused", 3.0),
];
/// One step of its pace dial makes a line about this much shorter; its makers call two safe.
const PACE_STEP: f64 = 1.2;
const PACE_MOST: f64 = 2.0;

/// `zonosControls(mood, rate)`: its dials for a mood and a pace.
fn controls(mood: &str, rate: f64) -> serde_json::Map<String, J> {
    let mut dials = serde_json::Map::new();
    if let Some((_, dial, far)) = MOODS.iter().find(|m| m.0 == mood) {
        dials.insert((*dial).into(), json!(far));
    }
    if rate > 0.0 && rate != 1.0 {
        let pace = (math::log(rate) / math::log(PACE_STEP)).clamp(-PACE_MOST, PACE_MOST);
        dials.insert("delivery.tempo".into(), json!((pace * 1000.0 + 0.5).floor() / 1000.0));
    }
    dials
}

/// A voice's numbers (32-bit floats) as the `.npy` file it takes.
fn npy(numbers: &[u8]) -> Vec<u8> {
    let header = format!("{{'descr': '<f4', 'fortran_order': False, 'shape': ({},), }}", numbers.len() / 4);
    let header = format!("{header:<117}\n");
    let mut out = b"\x93NUMPY\x01\x00".to_vec();
    out.extend((header.len() as u16).to_le_bytes());
    out.extend(header.as_bytes());
    out.extend(numbers);
    out
}

/// A recording as a WAV file of 32-bit floats.
fn wav(mono: &[f32], rate: u32) -> Vec<u8> {
    let bytes = mono.len() as u32 * 4;
    let mut out = Vec::with_capacity(44 + bytes as usize);
    out.extend(b"RIFF");
    out.extend((36 + bytes).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(3u16.to_le_bytes()); // floats
    out.extend(1u16.to_le_bytes());
    out.extend(rate.to_le_bytes());
    out.extend((rate * 4).to_le_bytes());
    out.extend(4u16.to_le_bytes());
    out.extend(32u16.to_le_bytes());
    out.extend(b"data");
    out.extend(bytes.to_le_bytes());
    out.extend(mono.iter().flat_map(|v| v.to_le_bytes()));
    out
}

/// What an error answer says (`{"detail": …}`: a sentence, or a list of what's wrong with the request).
fn detail(status: u16, body: &str) -> String {
    let said = match serde_json::from_str::<J>(body).map(|v| v["detail"].clone()) {
        Ok(J::String(s)) => s,
        Ok(J::Array(all)) => all.iter().filter_map(|d| d["msg"].as_str()).collect::<Vec<_>>().join("; "),
        _ => String::new(),
    };
    if said.is_empty() { format!("it answered {status}") } else { said }
}

/// The server, running. It ends with this, and by itself if this program is gone (it holds the
/// other end of its standard input: `LATCH_STDIN`, build-zonos.sh's change).
struct Server {
    child: Child,
    at: String,
    token: String,
    agent: ureq::Agent,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn token() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).map_err(|e| format!("no random numbers here: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

impl Server {
    fn start(report: &mut dyn FnMut(f64)) -> Result<Server, String> {
        let exe = if cfg!(windows) { "zonos3-server.exe" } else { "zonos3-server" };
        let program =
            latch_cache::runtime_file(&[&format!("zonos3/{}/{exe}", latch_cache::platform())]).ok_or(NOT_HERE)?;
        let token = token()?;
        let mut command = latch_cache::command(program);
        let whole: u64 = FILES.iter().map(|f| f.3).sum();
        let mut before = 0;
        for (flag, name, sha256, size) in FILES {
            let mut far = |got: u64, _: Option<u64>| report((before + got) as f64 / whole as f64 * 100.0);
            let file = latch_cache::fetch_weights(&format!("{WEIGHTS}{name}"), sha256, size, &mut far)?;
            before += size;
            if !flag.is_empty() {
                command.arg(flag);
            }
            command.arg(file);
        }
        // One thing said at a time, no folder of voices of its own, a port nobody has.
        command.args(["--host", "127.0.0.1", "--port", "0", "--batch", "1", "--tts-default-voices-dir", ""]);
        command.env("ZONOS3_ACCESS_TOKEN", &token).env("LATCH_STDIN", "1");
        // It reads a recording with FFmpeg.
        if let Ok(ffmpeg) = latch_host_media::binary() {
            command.env("ZONOS3_FFMPEG", ffmpeg);
        }
        command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped());
        let mut child = command.spawn().map_err(|e| format!("its engine didn't start: {e}"))?;

        // Its port is in what it prints, which is read to the end so it never waits on us.
        let errors = child.stderr.take().ok_or("its engine didn't start")?;
        let (tell, heard) = channel();
        let _ = std::thread::Builder::new().name("latch voice: zonos log".into()).spawn(move || {
            let mut last = String::new();
            for line in BufReader::new(errors).split(b'\n').map_while(Result::ok) {
                let line = String::from_utf8_lossy(&line).trim().to_owned();
                if let Some(at) = line.split("listening on ").nth(1) {
                    let _ = tell.send(Ok(at.split_whitespace().next().unwrap_or_default().to_owned()));
                } else if line.contains("rror") || line.contains("failed") {
                    last = line;
                }
            }
            let _ = tell.send(Err(last));
        });
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .proxy(None) // (it's this computer)
            .build()
            .into();
        let mut server = Server { child, at: String::new(), token, agent };
        server.at = match heard.recv_timeout(STARTS_WITHIN) {
            Ok(Ok(at)) => at,
            Ok(Err(why)) if why.is_empty() => return Err("its engine stopped as it started".into()),
            Ok(Err(why)) => return Err(format!("its engine stopped as it started: {why}")),
            Err(_) => return Err("its engine took too long to start".into()),
        };
        Ok(server)
    }

    /// One request's answer, once it isn't a refusal.
    fn ask(&self, path: &str, body: Option<&J>) -> Result<ureq::Body, String> {
        let url = format!("{}{path}", self.at);
        let bearer = format!("Bearer {}", self.token);
        // (A recording it's handed belongs to a session: LATCH's are all in one.)
        let answer = match body {
            Some(body) => self
                .agent
                .post(url)
                .header("authorization", bearer)
                .header("x-tts-session-id", "latch")
                .header("content-type", "application/json")
                .send(body.to_string()),
            None => self.agent.get(url).header("authorization", bearer).header("x-tts-session-id", "latch").call(),
        };
        let answer = answer.map_err(|e| format!("its engine didn't answer: {e}"))?;
        let status = answer.status().as_u16();
        let mut body = answer.into_body();
        if status >= 400 {
            return Err(detail(status, &body.read_to_string().unwrap_or_default()));
        }
        Ok(body)
    }

    fn json(&self, path: &str, body: Option<&J>) -> Result<J, String> {
        let said = self.ask(path, body)?.read_to_string().map_err(|e| format!("its engine didn't answer: {e}"))?;
        serde_json::from_str(&said).map_err(|_| "its engine's answer can't be read".into())
    }
}

pub struct Zonos {
    server: Server,
    reader: Reader,
    /// The presets' `.npy` files, in base64.
    presets: HashMap<String, String>,
}

impl Zonos {
    /// `voiceFile(voice)`: a voice's `.npy`, in base64.
    fn voice(&mut self, voice: &str) -> Result<String, String> {
        if let Some(numbers) = voice.strip_prefix("clone:") {
            let numbers = base64::decode(numbers).ok_or("the voice can't be read")?;
            return Ok(base64::encode(&npy(&numbers)));
        }
        if let Some(kept) = self.presets.get(voice) {
            return Ok(kept.clone());
        }
        let url = format!("{WEIGHTS}voices/{}.embedding.npy", voice.replace(' ', "%20"));
        let file = latch_cache::fetch(&url, &mut |_, _| ()).map_err(|e| format!("the voice didn't load: {e}"))?;
        let file = std::fs::read(&file).map_err(|e| format!("the voice didn't load: {e}"))?;
        let file = base64::encode(&file);
        self.presets.insert(voice.to_owned(), file.clone());
        Ok(file)
    }
}

impl Engine for Zonos {
    const NAME: &'static str = "zonos";
    const RATE: u32 = 44_100;

    fn load(report: &mut dyn FnMut(f64)) -> Result<Zonos, String> {
        Ok(Zonos { reader: Reader::new()?, server: Server::start(report)?, presets: HashMap::new() })
    }

    fn segments(&self, text: &str) -> Result<Vec<Segment>, String> {
        self.reader.segments(text, Some(PIECE))
    }

    fn say(&mut self, text: &str, manner: &Manner, out: &mut dyn FnMut(&[f32]) -> bool) -> Result<(), String> {
        let mut body = json!({
            "text": text,
            "language": if manner.language.is_empty() { "en_us" } else { &manner.language },
            "speaker_mode": "embedding",
            "speaker_embedding_base64": self.voice(&manner.voice)?,
            "speaker_embedding_name": "voice.npy",
            "stream": true,
            "format": "pcm",
        });
        let controls = controls(&manner.mood, manner.rate);
        if !controls.is_empty() {
            body["controls"] = J::Object(controls);
        }
        let answer = self.server.ask("/v2/generate", Some(&body))?;
        let mut sound = answer.into_with_config().limit(u64::MAX).reader();
        let mut bytes = vec![0u8; 1 << 16];
        let mut held = 0; // of a sample that came in two parts
        loop {
            let n = sound.read(&mut bytes[held..]).map_err(|e| format!("its engine stopped: {e}"))?;
            if n == 0 {
                return Ok(());
            }
            let whole = (held + n) / 4 * 4;
            let samples: Vec<f32> =
                bytes[..whole].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
            bytes.copy_within(whole..held + n, 0);
            held = held + n - whole;
            // (Letting go of the answer part way is how it's told to stop.)
            if !samples.is_empty() && !out(&samples) {
                return Ok(());
            }
        }
    }

    fn clone_voice(&mut self, mono: &[f32]) -> Result<Vec<f64>, String> {
        latch_host_media::binary()?;
        let clip = base64::encode(&wav(mono, Self::RATE));
        let body = json!({ "label": "clone", "speaker_audio_base64": clip, "speaker_audio_name": "clip.wav" });
        let speaker = self.server.json("/v2/speakers", Some(&body))?;
        let id = speaker["id"].as_str().ok_or("its engine's answer can't be read")?;
        // (It forgets the recording as it answers: build-zonos.sh's change.)
        let voice = self.server.json(&format!("/v2/speakers/{id}/embedding"), None)?;
        let numbers: Vec<f64> = voice["embedding"].as_array().into_iter().flatten().filter_map(J::as_f64).collect();
        if numbers.len() != VOICE {
            return Err(format!("it gave {} numbers, not {VOICE}", numbers.len()));
        }
        Ok(numbers)
    }

    fn runs(&mut self) -> bool {
        matches!(self.server.child.try_wait(), Ok(None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The app's own numbers (tests/unit/services/ai/zonos.test.ts has the same).
    #[test]
    fn its_dials_are_the_apps() {
        let said = |mood, rate| J::Object(controls(mood, rate)).to_string();
        assert_eq!(said("", 1.0), "{}");
        assert_eq!(said("happy", 1.0), r#"{"emotions.happy":4.0}"#);
        assert_eq!(said("no such mood", 1.2), r#"{"delivery.tempo":1.0}"#);
        assert_eq!(said("", 0.9), r#"{"delivery.tempo":-0.578}"#);
        assert_eq!(said("calm", 9.0), r#"{"emotions.serene":4.0,"delivery.tempo":2.0}"#);
        assert_eq!((said("", 0.0), said("", f64::NAN)), ("{}".into(), "{}".into()));
    }

    #[test]
    fn a_voice_and_a_recording_are_files_it_reads() {
        let file = npy(&[0; VOICE * 4]);
        assert_eq!((file.len(), file[8], file[127]), (128 + VOICE * 4, 118, b'\n'));
        assert!(String::from_utf8_lossy(&file[10..128]).contains("'shape': (192,)"));
        let file = wav(&[0.5, -0.5], 44_100);
        assert_eq!((file.len(), &file[..4], &file[36..40]), (52, b"RIFF".as_slice(), b"data".as_slice()));
        assert_eq!(file[44..48], 0.5f32.to_le_bytes());
    }

    #[test]
    fn a_refusal_says_why() {
        assert_eq!(detail(400, r#"{"detail":"No such language"}"#), "No such language");
        assert_eq!(detail(422, r#"{"detail":[{"msg":"too long"},{"msg":"no text"}]}"#), "too long; no text");
        assert_eq!(detail(500, "oh no"), "it answered 500");
    }
}
