//! registry/audio/audio-to-midi (Audio to MIDI): the notes in a recording. Convert reads the file
//! (a URL, or the library's: [`Net::asset_ask`]), fetches it, has the host decode it at 22.05 kHz
//! ([`Net::audio_decode`]), mixes it to mono and hands it to the AI worker (Basic Pitch:
//! [`Net::ai_audio_to_midi`], its progress through [`Net::ai_infer_progress`]). The notes, the
//! drum hits and the tempo come out; the .mid is named as it lands
//! ([`Net::ai_date_between_frames`]), added to the library ([`Net::asset_add`]) and/or downloaded
//! ([`Net::save_file`]), and kept for Save.
//!
//! Each step goes on as its answer comes: the library's, the fetch's and the worker's at the
//! node's run (they land before the frame), the decoder's once the frame is over
//! ([`Shared::after_frame`]). Stop and deletion let the node's state go; a load under way still
//! finishes its fetch and decode (the app checks only after them) and goes no further, and an
//! answer still being heard is dropped as it lands.

use crate::files::file_name_for;
use latch_core::net::{DecodedAudio, Fetched, Net, Request, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, TimeZone};
use latch_value::number::{
    js_max, js_min, js_round, js_trim, number_to_string, string_to_number, to_fixed_js, to_number,
};
use latch_value::{Map, Value};
use std::collections::HashMap;

pub const NODES: &[Ported] =
    &[Ported::new::<AudioToMidi>("audio-to-midi")
        .faked_tests("they mock the AI service, the library and the downloads")];

/// The rate the file is decoded at (Basic Pitch's).
const RATE: f64 = 22050.0;
const MAX_SECONDS: f64 = 15.0 * 60.0;

/// `looksLikeUrl`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

/// `fetch(url)`: no options.
fn fetch(url: &str) -> Request {
    Request {
        url: url.to_owned(),
        method: Value::Undefined,
        headers: Value::Undefined,
        body: None,
        timeout: Value::Undefined,
    }
}

/// `Settings`: what Convert was pressed with.
struct Settings {
    detail: &'static str,
    listen: &'static str,
    tempo: f64,
    to_assets: bool,
    auto_download: bool,
    name: String,
}

/// Where `convert` is: waiting on the library, the fetch, the decoder or the worker.
enum Stage {
    Asset(Ticket),
    File(Ticket),
    Decode(Ticket),
    Listen(Ticket),
}

struct Work {
    stage: Stage,
    settings: Settings,
}

/// What a step of [`Work`] came to.
enum Ended {
    Failed(String),
    Decoded(DecodedAudio),
    Heard(Result<Value, String>),
}

impl Work {
    /// As far as the answers go: `None` while it waits (and, unless `heard`, once the worker has
    /// it: its answer is taken at the run).
    fn pump(&mut self, net: &mut dyn Net, heard: bool) -> Option<Ended> {
        loop {
            match self.stage {
                Stage::Asset(t) => match net.asset_answer(t)? {
                    Some(url) if !url.is_empty() => self.stage = Stage::File(net.fetch(fetch(&url))),
                    _ => return Some(Ended::Failed("the file isn't in this browser's library".into())),
                },
                Stage::File(t) => {
                    return match net.fetched(t)? {
                        Fetched::Response { status, body, .. } if (200.0..=299.0).contains(&status) => {
                            // Decoded after the frame.
                            self.stage = Stage::Decode(net.audio_decode(&body, RATE));
                            None
                        }
                        Fetched::Response { status, .. } => {
                            Some(Ended::Failed(format!("the file didn't load ({})", number_to_string(status))))
                        }
                        Fetched::Failed(m) => Some(Ended::Failed(m)),
                        Fetched::TimedOut => Some(Ended::Failed("The operation was aborted.".into())),
                    };
                }
                Stage::Decode(t) => {
                    return net.audio_decoded(t).map(|r| match r {
                        Ok(audio) => Ended::Decoded(audio),
                        Err(m) => Ended::Failed(m),
                    });
                }
                Stage::Listen(t) => return if heard { net.ai_infer_answer(t).map(Ended::Heard) } else { None },
            }
        }
    }
}

/// `A2MState`.
struct State {
    work: Option<Work>,
    /// The worker call whose progress is the node's (its job's callback).
    reporting: Option<Ticket>,
    progress: f64,
    status: String,
    error: String,
    notes: Value,
    drums: Value,
    bpm: f64,
    file: String,
    /// The last .mid: its name and bytes, for Save.
    last: Option<(String, Vec<u8>)>,
    done: bool,
}

impl State {
    fn new() -> Self {
        State {
            work: None,
            reporting: None,
            progress: 0.0,
            status: String::new(),
            error: String::new(),
            notes: Value::array(Vec::new()),
            drums: Value::array(Vec::new()),
            bpm: 0.0,
            file: String::new(),
            last: None,
            done: false,
        }
    }

    /// `convert` up to its first `await`.
    fn start(&mut self, net: &mut dyn Net, source: &str, settings: Settings) {
        self.reporting = None;
        self.error.clear();
        self.progress = 0.0;
        self.status = "Reading the recording".into();
        let stage = if looks_like_url(source) {
            Stage::File(net.fetch(fetch(source)))
        } else {
            Stage::Asset(net.asset_ask(source))
        };
        self.work = Some(Work { stage, settings });
    }

    /// The work as far as its answers go; the worker's answer only at the run (`zone`).
    fn pump(&mut self, net: &mut dyn Net, zone: Option<&TimeZone>) {
        let Some(mut work) = self.work.take() else { return };
        let Some(ended) = work.pump(net, zone.is_some()) else {
            self.work = Some(work);
            return;
        };
        let result = match ended {
            Ended::Failed(m) => Err(m),
            Ended::Decoded(audio) => match self.listen(net, &audio, &work.settings) {
                Ok(t) => {
                    work.stage = Stage::Listen(t);
                    self.work = Some(work);
                    return;
                }
                Err(m) => Err(m),
            },
            Ended::Heard(answer) => {
                let zone = zone.expect("taken only at the run");
                answer.and_then(|a| self.write(net, &a, &work.settings, zone))
            }
        };
        if let Err(m) = result {
            self.error = format!("Couldn't convert it: {m}");
            self.status.clear();
        }
    }

    /// The rest of `decodeMono` (each channel's share added in turn, as the app's `Float32Array`
    /// does), then the worker asked.
    fn listen(&mut self, net: &mut dyn Net, audio: &DecodedAudio, c: &Settings) -> Result<Ticket, String> {
        let length = audio.channels.first().map_or(0, Vec::len);
        if length as f64 / audio.sample_rate > MAX_SECONDS {
            return Err(format!("recordings up to {} minutes", number_to_string(MAX_SECONDS / 60.0)));
        }
        let channels = audio.channels.len() as f64;
        let mut mono = vec![0f32; length];
        for ch in &audio.channels {
            for (m, &x) in mono.iter_mut().zip(ch) {
                *m = (f64::from(*m) + f64::from(x) / channels) as f32;
            }
        }
        self.status = "Listening".into();
        let mut opts = Map::new();
        opts.insert("detail".into(), Value::from(c.detail));
        opts.insert("melody".into(), Value::Bool(c.listen != "drums"));
        opts.insert("drums".into(), Value::Bool(c.listen != "notes"));
        opts.insert("tempo".into(), Value::Num(c.tempo));
        let t = net.ai_audio_to_midi(&mono, &Value::object(opts));
        self.reporting = Some(t);
        Ok(t)
    }

    /// `convert` after the worker's answer: the notes out, the .mid named, added and/or saved.
    fn write(&mut self, net: &mut dyn Net, answer: &Value, c: &Settings, zone: &TimeZone) -> Result<(), String> {
        self.notes = Value::array(items(field(answer, "notes"))?);
        self.drums = Value::array(items(field(answer, "drums"))?);
        self.bpm = js_round(to_number(field(answer, "bpm").unwrap_or(&Value::Undefined)) * 10.0) / 10.0;
        let template = if c.name.is_empty() { "audio-to-midi" } else { &c.name };
        let name = file_name_for(template, "mid", net.ai_date_between_frames(), zone);
        let bytes = midi_bytes(field(answer, "midi"))?;
        self.last = Some((name.clone(), bytes.clone()));
        let mut did = Vec::new();
        self.file.clear();
        if c.to_assets {
            self.file = net.asset_add(&name, "audio/midi", &bytes)?;
            did.push("added to your files");
        }
        if c.auto_download {
            net.save_file(&name, &bytes);
            did.push("saved");
        }
        let count = |v: &Value, what: &str| match v {
            Value::Array(xs) if !xs.is_empty() => Some(format!("{} {what}", xs.len())),
            _ => None,
        };
        let found = [count(&self.notes, "notes"), count(&self.drums, "drum hits")]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" and ");
        let found = if found.is_empty() { "no notes".to_owned() } else { found };
        let then = if did.is_empty() {
            ": press Save for the .mid".to_owned()
        } else {
            format!(": {name} {}", did.join(", "))
        };
        self.status = format!("{found} at {} BPM{then}", number_to_string(self.bpm));
        self.progress = 1.0;
        self.done = true;
        Ok(())
    }
}

/// An answer's field, if it's an object.
fn field<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    match v {
        Value::Object(o) => o.get(k),
        _ => None,
    }
}

/// `res.notes.map(asItem)`: each note's times to three places and velocity to two (`toFixed`),
/// its drum when it has one.
fn items(list: Option<&Value>) -> Result<Vec<Value>, String> {
    let unreadable = || "the notes the model heard can't be read".to_owned();
    let Some(Value::Array(list)) = list else { return Err(unreadable()) };
    list.iter()
        .map(|n| {
            let Value::Object(o) = n else { return Err(unreadable()) };
            let fixed = |k: &str, digits: f64| match o.get(k) {
                Some(Value::Num(x)) => to_fixed_js(*x, digits).map(|s| Value::Num(string_to_number(&s))),
                _ => Err(unreadable()),
            };
            let mut m = Map::new();
            m.insert("time".into(), fixed("t", 3.0)?);
            m.insert("duration".into(), fixed("dur", 3.0)?);
            m.insert("note".into(), o.get("m").cloned().unwrap_or(Value::Undefined));
            m.insert("velocity".into(), fixed("v", 2.0)?);
            if let Some(drum) = o.get("drum").filter(|d| d.truthy()) {
                m.insert("drum".into(), drum.clone());
            }
            Ok(Value::object(m))
        })
        .collect()
}

/// The .mid's bytes: the worker's `Uint8Array` (a live host's bytes, or a recording's numbers).
fn midi_bytes(midi: Option<&Value>) -> Result<Vec<u8>, String> {
    match midi {
        Some(Value::Bytes(b)) => Ok(b.to_vec()),
        Some(Value::Array(xs)) => Ok(xs
            .iter()
            .map(|v| {
                let n = to_number(v);
                if n.is_finite() { (n.trunc() as i64).rem_euclid(256) as u8 } else { 0 }
            })
            .collect()),
        _ => Err("the .mid the model made can't be read".into()),
    }
}

/// `audioToMidiStates`, by node; and the conversions their node let go of (Stop, deletion), which
/// go on until their load ends or their answer lands, to nothing.
#[derive(Default)]
pub struct Conversions {
    states: HashMap<String, State>,
    orphans: Vec<Work>,
}

impl Conversions {
    /// The state's dispose (`job++`, the .mid let go of): its work goes on unowned.
    fn forget(&mut self, st: State) {
        self.orphans.extend(st.work);
    }

    fn pump_orphans(&mut self, net: &mut dyn Net) {
        self.orphans.retain_mut(|w| w.pump(net, true).is_none());
    }
}

impl Shared for Conversions {
    /// Files decoded once the frame is over: each node's handed to the worker.
    fn after_frame(&mut self, net: &mut dyn Net) {
        self.pump_orphans(net);
        for st in self.states.values_mut() {
            st.pump(net, None);
        }
    }

    fn dispose_all(&mut self, _net: &mut dyn Net) {
        for st in std::mem::take(&mut self.states).into_values() {
            self.forget(st);
        }
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        let gone: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            if let Some(st) = self.states.remove(&id) {
                self.forget(st);
            }
        }
    }
}

#[derive(Default)]
pub struct AudioToMidi;

impl Node for AudioToMidi {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let zone = ctx.time_zone().clone();
        let convert = ctx.trig("convert");
        let save = ctx.trig("save");
        // An empty wired URL used to hide the typed one (the file picked underneath still showed).
        let source = match ctx.wired_or_typed("url", "") {
            s if !s.is_empty() => s,
            _ => match ctx.control("file") {
                Value::Str(s) => s.clone(),
                _ => String::new(),
            },
        };
        let settings = Settings {
            listen: match ctx.str("listen", "notes").as_str() {
                "drums" => "drums",
                "both" => "both",
                _ => "notes",
            },
            detail: match ctx.str("detail", "normal").as_str() {
                "tight" => "tight",
                "loose" => "loose",
                _ => "normal",
            },
            tempo: js_max(0.0, js_min(300.0, ctx.num("tempo", 0.0))),
            to_assets: ctx.bool("toAssets", true),
            auto_download: ctx.bool("autoDownload", false),
            name: js_trim(&ctx.str("name", "")).to_owned(),
        };

        let (conversions, net, _) = ctx.shared_net::<Conversions>();
        let Some(net) = net else { return Err(NodeError::new("audio-to-midi runs with a host")) };
        conversions.pump_orphans(net);
        let st = conversions.states.entry(id).or_insert_with(State::new);
        st.pump(net, Some(&zone));
        if let Some(t) = st.reporting
            && let Some(p) = net.ai_infer_progress(t)
        {
            st.progress = p / 100.0;
        }
        if convert && st.work.is_none() {
            if source.is_empty() {
                st.error = "Choose a recording or give a URL".into();
            } else {
                st.start(net, &source, settings);
            }
        }

        if save {
            match &st.last {
                Some((name, bytes)) => net.save_file(name, bytes),
                None => st.error = "Convert something first".into(),
            }
        }
        let done = std::mem::take(&mut st.done);

        let mut out = Outputs::new();
        out.insert("notes".into(), st.notes.clone());
        out.insert("drums".into(), st.drums.clone());
        out.insert("file".into(), Value::from(st.file.as_str()));
        out.insert("bpm".into(), Value::Num(st.bpm));
        out.insert("progress".into(), Value::Num(st.progress));
        out.insert("done".into(), Value::Bool(done));
        let status = if st.error.is_empty() { &st.status } else { &st.error };
        out.insert("status".into(), Value::from(status.as_str()));
        out.insert("_error".into(), if st.error.is_empty() { Value::Null } else { Value::from(st.error.as_str()) });
        Ok(out)
    }
}
