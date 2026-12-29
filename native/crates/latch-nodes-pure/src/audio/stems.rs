//! registry/audio/stem-split (Split Stems): a song split into drums, bass, other and vocals.
//! Separate reads the file (a URL, or the library's), fetches it, has the host decode it at
//! 44.1 kHz stereo and hands both channels to the AI worker (htdemucs: [`Net::ai_separate_stems`],
//! its progress through [`Net::ai_infer_progress`]). Each stem lands as a Tone player on one of the
//! node's four outputs (Gains made with the node), played together when ready if Play When Ready
//! was on when Separate was pressed; Play, Stop and Loop work them after.
//!
//! The loading is [`super::worker_job`]'s. Stop and deletion cancel a separation under way
//! ([`Net::ai_infer_cancel`]) and let the players and outputs go; a load under way still finishes
//! its fetch and decode and goes no further, and stems still being split are dropped as they land.

use super::audio_value;
use super::worker_job::{Ended, Job};
use latch_core::clock::Clock;
use latch_core::net::{DecodedAudio, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_round, number_to_string, to_fixed_js, to_number};
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::Arc;

pub const NODES: &[Ported] =
    &[Ported::new::<StemSplit>("stem-split").faked_tests("they mock Tone, the AI service and the library")];

/// The stems, in the worker's order, and the outputs they play on.
const STEMS: [&str; 4] = ["drums", "bass", "other", "vocals"];
const RATE: f64 = 44100.0;
/// The longest song it takes: memory grows with length (four stereo stems).
const MAX_SECONDS: f64 = 10.0 * 60.0;

/// What Separate was pressed with (`autoPlay` and `loop` read from that frame's controls when
/// the stems land).
struct Settings {
    quality: &'static str,
    auto_play: bool,
    loops: bool,
    /// `performance.now()` as it started.
    t0: f64,
}

struct Work {
    job: Job,
    settings: Settings,
    /// The song's length, once decoded.
    seconds: f64,
}

/// `StemsState`.
struct State {
    /// The four outputs' Gains, made on the node's first run.
    outs: Vec<String>,
    players: Vec<String>,
    work: Option<Work>,
    /// The worker call whose progress is the node's (its job's callback).
    reporting: Option<Ticket>,
    progress: f64,
    status: String,
    error: String,
    ready: bool,
    done: bool,
    seconds: f64,
    speed: f64,
}

impl State {
    fn new() -> Self {
        State {
            outs: Vec::new(),
            players: Vec::new(),
            work: None,
            reporting: None,
            progress: 0.0,
            status: String::new(),
            error: String::new(),
            ready: false,
            done: false,
            seconds: 0.0,
            speed: 0.0,
        }
    }

    /// `separate` up to its first `await`.
    fn start(&mut self, net: &mut dyn Net, source: &str, settings: Settings) {
        self.reporting = None;
        self.error.clear();
        self.progress = 0.0;
        self.status = "Reading the song".into();
        self.work = Some(Work { job: Job::start(net, source, RATE), settings, seconds: 0.0 });
    }

    /// The work as far as its answers go; the stems only at the run (`clock`, for the speed).
    fn pump<'c>(&mut self, net: &mut dyn Net, clock: Option<&mut (dyn Clock + 'c)>, at_run: bool) {
        let Some(mut work) = self.work.take() else { return };
        let Some(ended) = work.job.pump(net, at_run) else {
            self.work = Some(work);
            return;
        };
        let result = match ended {
            Ended::Failed(m) => Err(m),
            Ended::Decoded(audio) => match self.separate(net, &audio, &mut work) {
                Ok(()) => {
                    self.work = Some(work);
                    return;
                }
                Err(m) => Err(m),
            },
            Ended::Answered(answer) => answer.and_then(|stems| {
                let now = net.ai_perf_between_frames().or_else(|| clock.map(|c| c.performance_now()));
                self.land(net, &stems, &work, now.unwrap_or(0.0))
            }),
        };
        if let Err(m) = result {
            self.error = format!("Couldn't separate it: {m}");
            self.status.clear();
        }
    }

    /// The rest of `decode` (the left channel and the right, or the left again), then the worker
    /// asked.
    fn separate(&mut self, net: &mut dyn Net, audio: &DecodedAudio, work: &mut Work) -> Result<(), String> {
        let left = audio.channels.first().cloned().unwrap_or_default();
        let duration = left.len() as f64 / audio.sample_rate;
        if duration > MAX_SECONDS {
            return Err(format!(
                "songs up to {} minutes (this one is {})",
                number_to_string(MAX_SECONDS / 60.0),
                number_to_string(js_round(duration / 60.0))
            ));
        }
        let right = audio.channels.get(1).unwrap_or(&left);
        self.status = "Separating".into();
        let t = net.ai_separate_stems(&left, right, work.settings.quality);
        work.job.asked(t);
        work.seconds = left.len() as f64 / RATE;
        self.reporting = Some(t);
        Ok(())
    }

    /// `separate` after the worker's answer: a player for each stem on its output, and played.
    fn land(&mut self, net: &mut dyn Net, stems: &Value, work: &Work, now: f64) -> Result<(), String> {
        let buffers = buffers_of(stems)?;
        for p in std::mem::take(&mut self.players) {
            net.audio_dispose(&p);
        }
        for (i, buffer) in buffers.iter().enumerate() {
            let name = net.audio_new("Player", &Value::Object(Arc::new(Map::new())));
            net.audio_set(&name, "buffer", buffer);
            net.audio_connect(&name, self.outs.get(i).map_or("", String::as_str), 0, 0);
            self.players.push(name);
        }
        self.seconds = work.seconds;
        self.ready = true;
        self.done = true;
        self.progress = 1.0;
        self.speed = self.seconds / js_max(0.001, (now - work.settings.t0) / 1000.0);
        self.status = format!(
            "{} s in four stems, {}× real time",
            number_to_string(js_round(self.seconds)),
            to_fixed_js(self.speed, 1.0)?
        );
        if work.settings.auto_play {
            self.play(net, work.settings.loops);
        }
        Ok(())
    }

    /// Also cancels a start still scheduled; Tone ignores it otherwise.
    fn stop(&self, net: &mut dyn Net) {
        for p in &self.players {
            net.audio_call(p, "stop");
        }
    }

    /// Together, sample for sample (a start a moment ahead in the app; at once here, all four).
    fn play(&self, net: &mut dyn Net, loops: bool) {
        if self.players.is_empty() {
            return;
        }
        self.stop(net);
        for p in &self.players {
            net.audio_set(p, "loop", &Value::Bool(loops));
            net.audio_call_with(p, "start", &[Value::Null]);
        }
    }
}

/// Each stem as the player's buffer holds it (`toBuffer`, as fakeAudio's `bufferValue` logs it):
/// two channels the left's length (the right cut or filled with silence) at 44.1 kHz.
fn buffers_of(stems: &Value) -> Result<Vec<Value>, String> {
    let unreadable = || "the stems the model made can't be read".to_owned();
    let Value::Array(stems) = stems else { return Err(unreadable()) };
    if stems.len() > STEMS.len() {
        return Err(unreadable());
    }
    let samples = |v: &Value| -> Option<Vec<f32>> {
        match v {
            Value::F32(xs) => Some(xs.to_vec()),
            Value::Array(xs) => Some(xs.iter().map(|x| to_number(x) as f32).collect()),
            _ => None,
        }
    };
    stems
        .iter()
        .map(|stem| {
            let Value::Array(ch) = stem else { return Err(unreadable()) };
            let (Some(left), Some(right)) = (ch.first().and_then(samples), ch.get(1).and_then(samples)) else {
                return Err(unreadable());
            };
            let n = left.len();
            let mut data = left;
            data.extend(right.into_iter().chain(std::iter::repeat(0.0)).take(n));
            let mut m = Map::new();
            m.insert("data".into(), Value::F32(Arc::new(data)));
            m.insert("stride".into(), Value::Num(n as f64));
            m.insert("count".into(), Value::Num(2.0));
            m.insert("sampleRate".into(), Value::Num(RATE));
            Ok(Value::Object(Arc::new(m)))
        })
        .collect()
}

/// `stemsStates`, by node; and the separations their node let go of (Stop, deletion), which go
/// on until their load ends or their stems land, to nothing.
#[derive(Default)]
pub struct Splits {
    states: HashMap<String, State>,
    orphans: Vec<Job>,
}

impl Splits {
    /// The state's dispose: the separation cancelled, the players and outputs freed.
    fn forget(&mut self, st: State, net: &mut dyn Net) {
        if let Some(work) = st.work {
            if let Some(t) = work.job.ticket() {
                net.ai_infer_cancel(t);
            }
            self.orphans.push(work.job);
        }
        for p in st.players.iter().chain(&st.outs) {
            net.audio_dispose(p);
        }
    }

    fn pump_orphans(&mut self, net: &mut dyn Net) {
        self.orphans.retain_mut(|j| j.pump(net, true).is_none());
    }
}

impl Shared for Splits {
    /// Files decoded once the frame is over: each node's handed to the worker.
    fn after_frame(&mut self, net: &mut dyn Net) {
        self.pump_orphans(net);
        for st in self.states.values_mut() {
            st.pump(net, None, false);
        }
    }

    fn dispose_all(&mut self, net: &mut dyn Net) {
        for st in std::mem::take(&mut self.states).into_values() {
            self.forget(st, net);
        }
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.states.keys().filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            if let Some(st) = self.states.remove(&id) {
                self.forget(st, net);
            }
        }
    }
}

#[derive(Default)]
pub struct StemSplit;

impl Node for StemSplit {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let loops = ctx.bool("loop", true);
        let separate = ctx.trig("separate");
        let play = ctx.trig("play");
        let stop = ctx.trig("stop");
        // An empty wired URL used to hide the typed one (the file picked underneath still showed).
        let source = match ctx.wired_or_typed("url", "") {
            s if !s.is_empty() => s,
            _ => match ctx.control("file") {
                Value::Str(s) => s.clone(),
                _ => String::new(),
            },
        };
        let quality = if ctx.str("quality", "fast") == "best" { "best" } else { "fast" };
        let auto_play = ctx.bool("autoPlay", true);

        let (splits, net, mut clock) = ctx.shared_net::<Splits>();
        let Some(net) = net else { return Err(NodeError::new("stem-split runs with a host")) };
        splits.pump_orphans(net);
        let st = splits.states.entry(id).or_insert_with(State::new);
        st.pump(net, clock.as_deref_mut(), true);
        if let Some(t) = st.reporting
            && let Some(p) = net.ai_infer_progress(t)
        {
            st.progress = p / 100.0;
            st.status = if p < 50.0 {
                format!("Downloading htdemucs ({}%)", number_to_string(js_round(p * 2.0)))
            } else {
                "Separating".into()
            };
        }
        if st.outs.is_empty() {
            st.outs = STEMS.iter().map(|_| net.audio_new("Gain", &Value::Num(1.0))).collect();
        }
        if separate && st.work.is_none() {
            if source.is_empty() {
                st.error = "Choose a song or give a URL".into();
            } else {
                let t0 = clock.map_or(0.0, |c| c.performance_now());
                st.start(net, &source, Settings { quality, auto_play, loops, t0 });
            }
        }
        if play {
            st.play(net, loops);
        }
        if stop {
            st.stop(net);
        }
        for p in &st.players {
            net.audio_set(p, "loop", &Value::Bool(loops));
        }
        let done = std::mem::take(&mut st.done);

        let mut out = Outputs::new();
        for (s, name) in STEMS.iter().zip(&st.outs) {
            out.insert((*s).into(), if name.is_empty() { Value::Null } else { audio_value(Some(name.clone())) });
        }
        out.insert("progress".into(), Value::Num(st.progress));
        out.insert("speed".into(), Value::Num(st.speed));
        out.insert("ready".into(), Value::Bool(st.ready));
        out.insert("done".into(), Value::Bool(done));
        let status = if st.error.is_empty() { &st.status } else { &st.error };
        out.insert("status".into(), Value::from(status.as_str()));
        out.insert("_error".into(), if st.error.is_empty() { Value::Null } else { Value::from(st.error.as_str()) });
        Ok(out)
    }
}
