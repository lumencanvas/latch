//! Bellows Granular (registry/audio/bellows-granular: node.ts and granularManager.ts): any audio
//! file as a granular channel on bellows' shared kernel.
//!
//! A file (a URL as given, or a library file's URL asked for first) is fetched, decoded by the
//! host at 48 kHz ([`Net::audio_decode`], as the app's `OfflineAudioContext(1, 1, 48000)`), mixed
//! to mono and cut to a minute, and kept by source for every node across Stop: the last six, and
//! always those a node wants. Its samples go to a kernel once (`registerGrain`, under the channel
//! number the first voice on it gets); other nodes and rebuilds on the same file make a voice of
//! that engine. Params change live: stepped ones set, the rest ramped over 30 ms.

use super::bellows::Manager;
use super::{Audio, audio_value, velocity};
use indexmap::IndexMap;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_round, number_to_string, to_number};
use latch_value::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// `MAX_SECONDS`: the longest source kept.
const MAX_SECONDS: f64 = 60.0;
const RAMP_SECONDS: f64 = 0.03;
/// `MAX_SOURCES`: decoded files kept for no node.
const MAX_SOURCES: usize = 6;
/// The rate the app decodes at.
const DECODE_RATE: f64 = 48000.0;
const STEPPED: [&str; 2] = ["reverse", "baseNote"];

/// `GRANULAR_PARAMS`: name, min, max, default.
const PARAMS: [(&str, f64, f64, f64); 10] = [
    ("grainSize", 10.0, 500.0, 80.0),
    ("density", 0.5, 400.0, 20.0),
    ("position", 0.0, 1.0, 0.25),
    ("spray", 0.0, 1.0, 0.05),
    ("pitch", 0.25, 4.0, 1.0),
    ("pitchJitter", 0.0, 12.0, 0.0),
    ("spread", 0.0, 1.0, 0.5),
    ("reverse", 0.0, 1.0, 0.0),
    ("baseNote", 24.0, 96.0, 69.0),
    ("level", 0.0, 1.0, 0.9),
];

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

/// `Decoded`.
struct Decoded {
    data: Arc<Vec<f32>>,
    sample_rate: f64,
    seconds: f64,
}

/// `SourceState`.
enum Source {
    Loading,
    Ready(Arc<Decoded>),
    Error(String),
}

/// A `decode(source)` under way: waiting on the library, the fetch, or the decoder.
enum Stage {
    Asset(Ticket),
    File(Ticket),
    Decode(Ticket),
}

struct Load {
    source: String,
    stage: Stage,
}

/// What the node's mix was when last pushed (`rec.mix`); its send is always 0.
#[derive(Clone, Copy, PartialEq)]
struct Mix {
    gain: f64,
    pan: f64,
}

/// `GrRec`.
#[derive(Default)]
struct Rec {
    instrument: Option<u32>,
    generation: Option<u32>,
    source: String,
    params: HashMap<&'static str, f64>,
    mix: Option<Mix>,
    held: Vec<f64>,
    booting: bool,
    error: Option<String>,
    /// The file this node asked for last: never let go of from the cache.
    want: String,
}

/// The module's state: the nodes, the files (in the cache's order) and their loads, and the
/// engines the current kernel has, by source.
#[derive(Default)]
pub struct Granulars {
    recs: IndexMap<String, Rec>,
    sources: IndexMap<String, Source>,
    loads: Vec<Load>,
    engines: HashMap<String, String>,
    engines_gen: Option<u32>,
}

/// The node's params, in `GRANULAR_PARAMS`' order.
type Params = Vec<(&'static str, f64)>;

impl Granulars {
    /// `registerKernelClient('bellows-granular', () => recs.size)`.
    fn count(&self, m: &mut Manager) {
        m.set_clients("bellows-granular", self.recs.len());
    }

    /// The loads as far as their answers go, each one that ends put in the cache if the cache
    /// still has it (a load let go of while it ran isn't put back). A file handed to the decoder
    /// is decoded after the frame, so it's looked at again only at the next pump: the one after
    /// the frame ([`Audio`]'s `after_frame`), or the next run's.
    pub(super) fn pump(&mut self, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.loads.len() {
            let ended = match self.loads[i].stage {
                Stage::Asset(t) => match net.asset_answer(t) {
                    None => None,
                    Some(None) => Some(Err("Audio asset not found".to_owned())),
                    Some(Some(url)) => {
                        self.loads[i].stage = Stage::File(net.fetch(fetch(&url)));
                        continue;
                    }
                },
                Stage::File(t) => match net.fetched(t) {
                    None => None,
                    Some(Fetched::Response { status, body, .. }) if (200.0..=299.0).contains(&status) => {
                        self.loads[i].stage = Stage::Decode(net.audio_decode(&body, DECODE_RATE));
                        i += 1;
                        continue;
                    }
                    Some(Fetched::Response { status, .. }) => {
                        Some(Err(format!("Could not fetch the audio ({})", number_to_string(status))))
                    }
                    Some(Fetched::Failed(m)) => Some(Err(m)),
                    Some(Fetched::TimedOut) => Some(Err("The operation was aborted.".to_owned())),
                },
                Stage::Decode(t) => net.audio_decoded(t).map(|r| r.map(|audio| Arc::new(mono(audio)))),
            };
            let Some(result) = ended else {
                i += 1;
                continue;
            };
            let source = self.loads.remove(i).source;
            if let Some(st) = self.sources.get_mut(&source) {
                *st = match result {
                    Ok(audio) => Source::Ready(audio),
                    Err(e) => Source::Error(e),
                };
            }
        }
    }

    /// `sourceAudio(source)`: the file if it's decoded; else its load started (once).
    fn source_audio(&mut self, net: &mut dyn Net, source: &str) -> Option<Arc<Decoded>> {
        match self.sources.get(source) {
            Some(Source::Ready(a)) => return Some(a.clone()),
            Some(_) => return None,
            None => {}
        }
        self.sources.insert(source.to_owned(), Source::Loading);
        let stage = if looks_like_url(source) {
            Stage::File(net.fetch(fetch(source)))
        } else {
            Stage::Asset(net.asset_ask(source))
        };
        self.loads.push(Load { source: source.to_owned(), stage });
        self.let_go_of_unused();
        None
    }

    /// `letGoOfUnused`: past six, the oldest files no node wants.
    fn let_go_of_unused(&mut self) {
        if self.sources.len() <= MAX_SOURCES {
            return;
        }
        let wanted: HashSet<String> = self.recs.values().map(|r| r.want.clone()).collect();
        for source in self.sources.keys().cloned().collect::<Vec<_>>() {
            if self.sources.len() <= MAX_SOURCES {
                return;
            }
            if !wanted.contains(&source) {
                self.sources.shift_remove(&source);
            }
        }
    }

    /// `granularSourceState(source)`: loading, the file's length, its error.
    fn state(&self, source: &str) -> (bool, f64, Option<String>) {
        match self.sources.get(source) {
            Some(Source::Loading) => (true, 0.0, None),
            Some(Source::Ready(a)) => (false, a.seconds, None),
            Some(Source::Error(e)) => (false, 0.0, Some(e.clone())),
            None => (false, 0.0, None),
        }
    }

    /// `releaseHeld` then `retire(rec, releaseSeconds)`.
    fn retire(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, release: f64) {
        let rec = &mut self.recs[id];
        if let Some(ch) = rec.instrument {
            for &note in &rec.held {
                Manager::channel_off(net, ch, note);
            }
        }
        rec.held.clear();
        if let Some(ch) = rec.instrument.take() {
            m.free_channel(net, ch, release);
        }
        rec.source.clear();
        rec.mix = None;
        rec.params.clear();
    }

    /// `configureGranular(nodeId, cfg)`.
    fn configure(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, source: &str, params: &Params, mix: Mix) {
        if !self.recs.contains_key(id) {
            self.recs.insert(id.to_owned(), Rec::default());
            self.count(m);
        }
        self.recs[id].want = source.to_owned();
        if source.is_empty() {
            if self.recs[id].instrument.is_some() {
                self.retire(m, net, id, 0.5);
            }
            self.recs[id].error = None;
            return;
        }
        let Some(audio) = self.source_audio(net, source) else {
            let error = self.state(source).2;
            self.recs[id].error = error;
            return;
        };
        if !m.has_kernel() {
            let rec = &mut self.recs[id];
            if !rec.booting {
                rec.booting = true;
                m.want_kernel();
            }
            return;
        }
        let generation = m.kernel_generation();
        if self.engines_gen != Some(generation) {
            self.engines.clear();
            self.engines_gen = Some(generation);
        }
        let rec = &self.recs[id];
        if rec.instrument.is_some() && rec.source != source {
            // (A channel on an older kernel can't be: Stop retires every node's, and the kernel
            // isn't let go of while a node holds it.)
            let release = if rec.generation == Some(generation) { 1.0 } else { 0.0 };
            self.retire(m, net, id, release);
        }
        if self.recs[id].instrument.is_none() {
            let voice: Map = params.iter().map(|&(k, v)| (k.to_owned(), Value::Num(v))).collect();
            let ch = match self.engines.get(source) {
                Some(engine) => m.new_voice(net, engine, voice),
                None => {
                    let bank = format!("grain{}", m.next_channel());
                    m.grain_bank(net, &bank, audio.data.clone(), audio.sample_rate);
                    let engine = format!("granular:{bank}");
                    let ch = m.new_voice(net, &engine, voice);
                    self.engines.insert(source.to_owned(), engine);
                    ch
                }
            };
            let rec = &mut self.recs[id];
            rec.instrument = Some(ch);
            rec.generation = Some(generation);
            rec.source = source.to_owned();
            rec.params = params.iter().copied().collect();
            rec.mix = None;
            rec.error = None;
        }
        let rec = &mut self.recs[id];
        let ch = rec.instrument.expect("made above");
        for &(name, value) in params {
            if rec.params.get(name) == Some(&value) {
                continue;
            }
            if STEPPED.contains(&name) {
                m.channel_param(net, ch, name, value);
            } else {
                m.channel_ramp(net, ch, name, value, RAMP_SECONDS);
            }
            rec.params.insert(name, value);
        }
        let old = rec.mix;
        if old.is_none_or(|o| o.gain != mix.gain) {
            Manager::channel_gain(net, ch, mix.gain);
        }
        if old.is_none_or(|o| o.pan != mix.pan) {
            Manager::channel_pan(net, ch, mix.pan);
        }
        rec.mix = Some(mix);
    }

    /// `granularTrigger`: each note for `dur` seconds.
    fn trigger(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, notes: &[f64], vel: f64, dur: f64) {
        let Some(ch) = self.recs.get(id).and_then(|r| r.instrument) else { return };
        for &n in notes {
            let at = net.audio_time() + 0.005;
            m.play_note(net, ch, n, vel, at, dur);
        }
    }

    /// `granularGate`: the notes held while high, let go when low.
    fn gate(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, high: bool, notes: &[f64], vel: f64) {
        let Some(rec) = self.recs.get_mut(id) else { return };
        let Some(ch) = rec.instrument else { return };
        if high && rec.held.is_empty() && !notes.is_empty() {
            rec.held = notes.iter().map(|&n| m.channel_on(net, ch, n, vel)).collect();
        } else if !high && !rec.held.is_empty() {
            for &note in &rec.held {
                Manager::channel_off(net, ch, note);
            }
            rec.held.clear();
        }
    }

    /// The boot asked for landed: what waited on it (`.then(() => r.booting = false)`).
    fn booted(&mut self, m: &Manager) {
        if m.has_kernel() {
            for rec in self.recs.values_mut() {
                rec.booting = false;
            }
        }
    }

    /// `gcGranular`: deleted nodes' channels let go of, then the kernel if nothing else holds it.
    pub fn gc(&mut self, m: &mut Manager, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        let mut removed = false;
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            if valid(&id) {
                continue;
            }
            self.retire(m, net, &id, 1.0);
            m.release_ports(net, &id);
            self.recs.shift_remove(&id);
            self.count(m);
            removed = true;
        }
        if removed {
            m.release_if_idle(net);
        }
    }

    /// `disposeAllGranular` (Stop): after bellows' own. Decoded files stay; failed ones are tried
    /// again on the next Play.
    pub fn dispose_all(&mut self, m: &mut Manager, net: &mut dyn Net) {
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            self.retire(m, net, &id, 0.0);
            m.release_ports(net, &id);
        }
        self.sources.retain(|_, st| !matches!(st, Source::Error(_)));
        self.recs.clear();
        self.count(m);
        self.engines.clear();
        self.engines_gen = None;
    }
}

/// The rest of `decode`: the channels mixed to mono (each sample's share added in turn, as the
/// app's `Float32Array` does), cut to a minute.
fn mono(audio: latch_core::net::DecodedAudio) -> Decoded {
    let rate = audio.sample_rate;
    let length = audio.channels.first().map_or(0, Vec::len);
    let n = length.min((MAX_SECONDS * rate).floor() as usize);
    let channels = audio.channels.len() as f64;
    let mut data = vec![0f32; n];
    for ch in &audio.channels {
        for (m, &x) in data.iter_mut().zip(ch) {
            *m = (f64::from(*m) + f64::from(x) / channels) as f32;
        }
    }
    Decoded { data: Arc::new(data), sample_rate: rate, seconds: n as f64 / rate }
}

/// `bellows-granular`: grains of a file played from Note and Trigger, Gate, or a chord.
#[derive(Default)]
pub struct BellowsGranular;

impl Node for BellowsGranular {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let wired = ctx.output_wired("audio");
        let source = match ctx.wired_or_typed("url", "") {
            s if !s.is_empty() => s,
            _ => match ctx.control("file") {
                Value::Str(s) => s.clone(),
                _ => String::new(),
            },
        };
        let mut params: Params =
            PARAMS.iter().map(|&(name, lo, hi, def)| (name, js_min(hi, js_max(lo, ctx.num(name, def))))).collect();
        params[8].1 = js_round(params[8].1);
        let clamp = |v: f64, lo: f64, hi: f64| js_max(lo, js_min(hi, v));
        let mix = Mix { gain: clamp(ctx.num("gain", 0.8), 0.0, 2.0), pan: clamp(ctx.num("pan", 0.0), -1.0, 1.0) };
        let notes: Vec<f64> = match ctx.input("notes") {
            Value::Array(xs) if !xs.is_empty() => {
                xs.iter().map(to_number).filter(|n| n.is_finite() && (0.0..=127.0).contains(n)).collect()
            }
            _ => vec![clamp(js_round(ctx.num("note", params[8].1)), 0.0, 127.0)],
        };
        let vel = velocity(ctx);
        let (trigger, gate) = (ctx.trig("trigger"), ctx.level("gate"));
        let length = js_max(0.05, ctx.num("length", 1.0));
        let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
        let (audio, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Err(NodeError::new("bellows-granular: no host to fetch through")) };
        let (m, gr) = (&mut audio.bellows, &mut audio.granulars);
        m.fire_timers(net, now);
        gr.pump(net);
        gr.configure(m, net, &id, &source, &params, mix);
        if trigger {
            gr.trigger(m, net, &id, &notes, vel, length);
        }
        gr.gate(m, net, &id, gate, &notes, vel);
        let (loading, seconds, st_error) = if source.is_empty() { (false, 0.0, None) } else { gr.state(&source) };
        let rec = &gr.recs[&id];
        let (error, ch) = (rec.error.clone(), rec.instrument);
        let out = m.route_channel(net, &id, ch, wired);
        m.land_boot(net);
        gr.booted(m);
        Ok(outputs([
            ("audio", audio_value(out)),
            ("seconds", Value::Num(seconds)),
            ("loading", Value::Bool(loading)),
            ("error", Value::Str(error.or(st_error).unwrap_or_default())),
        ]))
    }
}

/// A note's frequency comes from `Math.pow`, which V8 takes from the platform: a few ulps.
pub const NODES: &[Ported] = &[Ported::new::<BellowsGranular>("bellows-granular").parity(Parity::Ulps(4))];
