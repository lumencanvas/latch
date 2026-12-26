//! The bellows nodes' shared kernel: bellowsjs's main thread (`Bellows`, `Instrument`: what they
//! post to the kernel and make of the audio graph) and LATCH's managers over it
//! (registry/audio/bellows-instrument/bellowsManager.ts, registry/audio/bellows-fx/fxManager.ts).
//! Kept to the order of every message and graph call, which is what the replay checks; the
//! samples those messages make are latch-audio's (its kernel is checked against bellowsjs's).
//!
//! The kernel boots when the first bellows node runs. The app's boot is a promise that lands
//! after the frame; here it lands as the node that asked returns, so a flow of two bellows nodes
//! sees it one node sooner than the app does.

use super::clock::{Scheduler, State, Transport};
use super::defs::{Preset, defs};
use super::params::{
    FxConfig, VoiceConfig, is_stepped_param, param_default, param_removals, param_updates, preset_macro_params,
    same_params,
};
use super::tuning::Tuning;
use indexmap::IndexMap;
use latch_core::net::Net;
use latch_value::object::set;
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::Arc;

/// `RETIRE_RELEASE_SECONDS`: how long a retired channel rings before bellows frees it.
const RETIRE_RELEASE_SECONDS: f64 = 2.0;
/// `PARAM_RAMP_SECONDS`.
const PARAM_RAMP_SECONDS: f64 = 0.03;
/// `MAX_PENDING_NOTES`.
const MAX_PENDING_NOTES: usize = 16;
/// The kernel's worklet.
const KERNEL: &str = "bellows-kernel";
/// `DIRECT_PORTS`: direct outputs and inputs asked of the kernel.
const DIRECT_PORTS: u32 = 16;
/// `SILENT_OUTPUT`: an unwired channel plays here, connected to nothing.
const SILENT_OUTPUT: u32 = DIRECT_PORTS;
/// An eighth note, in beats (`parseTime('8n')`).
const EIGHTH_BEATS: f64 = 0.5;

/// `EventKind`.
const NOTE_ON: f64 = 0.0;
const NOTE_OFF: f64 = 1.0;
const PARAM_RAMP: f64 = 3.0;
const ALL_NOTES_OFF: f64 = 4.0;

fn num(n: impl Into<f64>) -> Value {
    Value::Num(n.into())
}

fn obj<const N: usize>(pairs: [(&str, Value); N]) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        m.insert(k.to_owned(), v);
    }
    Value::object(m)
}

/// `clamp(v, lo, hi)` of bellows' types.ts: NaN goes to `lo`.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v >= lo { if v <= hi { v } else { hi } } else { lo }
}

/// A kernel event (`KernelEvent`).
fn event(time: f64, kind: f64, target: u32, a: f64, b: f64, c: f64) -> Value {
    obj([
        ("time", num(time)),
        ("kind", num(kind)),
        ("target", num(target)),
        ("a", num(a)),
        ("b", num(b)),
        ("c", num(c)),
    ])
}

/// An insert chain entry as `normalizeFx` makes it: an id alone has empty params.
fn fx_spec(id: &str, params: Option<&Map>) -> Value {
    obj([("effectId", Value::from(id)), ("params", Value::object(params.cloned().unwrap_or_default()))])
}

/// A booted `Bellows`: what one instance numbers and keeps.
struct Instance {
    /// `tuning` (`Tuning.edo(12)` at boot; Bellows Tuning sets it): notes to frequencies.
    tuning: Tuning,
    seed: String,
    kernel: String,
    analyser: String,
    next_channel: u32,
    next_bus: u32,
    next_note: u32,
    /// The params this instance has told its kernel of (`internedParams`).
    interned: HashMap<String, u32>,
    /// `outputNodes`, `inputNodes`: by direct port, in the order made.
    output_nodes: Vec<(u32, String)>,
    input_nodes: Vec<(u32, String)>,
    /// Deferred `removeChannel`s (`pendingRemovals`): set at, after, channel.
    removals: Vec<(f64, f64, u32)>,
    /// Its clock: the transport and the scheduler its timer drives (only the Workstation plays
    /// on it; a note's '8n' is measured on its tempo).
    transport: Transport,
    scheduler: Scheduler,
}

/// A direct port (`DirectPort`).
struct Port {
    k: u32,
    generation: u32,
    tone: String,
    keep_alive: Option<String>,
    /// In: the upstream node connected into `tone`.
    source: Option<String>,
}

/// `AppliedConfig`.
#[derive(Clone)]
struct Applied {
    preset: String,
    params: Map,
    insert_fx: Option<String>,
    fx_params: Map,
    send: f64,
    gain: f64,
    pan: f64,
}

/// `NodeVoice`.
struct Voice {
    /// Its channel (`Instrument`), by id on the current instance.
    instrument: Option<u32>,
    engine: String,
    held_id: Option<f64>,
    held_note: Option<f64>,
    poly_held: Vec<f64>,
    applied: Option<Applied>,
    pending_config: Option<VoiceConfig>,
    error: Option<String>,
    /// One-shots while booting: note, velocity.
    pending: Option<Vec<(f64, f64)>>,
    booting: bool,
}

/// `FxRec`.
struct FxRec {
    channel: Option<u32>,
    generation: Option<u32>,
    effect: String,
    params: Map,
    level: f64,
    booting: bool,
    error: Option<String>,
    failed_gen: Option<u32>,
}

/// What waits on the boot, in the order it started waiting (the promise's `then`s).
enum Waiter {
    Voice(String),
    Fx(String),
}

/// The kernel and everything held on it.
#[derive(Default)]
pub struct Manager {
    /// bellowsjs's module state, for the page: boots so far (`bootCount`, the seeds) and the
    /// param names interned (`internParam`).
    boot_count: u32,
    interned: Vec<String>,
    instance: Option<Instance>,
    /// `bootPromise`: a boot asked for, landing as the asking node returns.
    boot_asked: bool,
    waiting: Vec<Waiter>,
    kernel_gen: u32,
    master_keep_alive: Option<String>,
    reverb_bus: Option<u32>,
    delay_bus: Option<u32>,
    /// The timer clock (total time) as of the last bellows node or wait between frames.
    now: f64,
    voices: IndexMap<String, Voice>,
    out_ports: IndexMap<String, Port>,
    in_ports: IndexMap<String, Port>,
    /// `routed`: the output each channel is routed to.
    routed: HashMap<u32, u32>,
    fx: IndexMap<String, FxRec>,
    /// Each Bellows Tuning's `appliedGen`: the kernel generation it last tuned (none, -1).
    tuned: IndexMap<String, Option<u32>>,
    /// The voice nodes' singers (`registerKernelClient('bellows-voice', () => recs.size)`).
    voice_clients: usize,
    /// The other kernel clients' counts (`registerKernelClient(name, count)`).
    clients: HashMap<&'static str, usize>,
}

impl Manager {
    /// A Bellows Tuning's settings changed: not applied to any kernel yet.
    pub fn tuning_unapplied(&mut self, id: &str) {
        self.tuned.insert(id.to_owned(), None);
    }

    /// `if (b && st.tuning && st.appliedGen !== gen) { b.tuning = st.tuning; st.appliedGen = gen }`.
    pub fn apply_tuning(&mut self, id: &str, tuning: &Tuning) {
        let generation = self.kernel_gen;
        let Some(inst) = self.instance.as_mut() else { return };
        let applied = self.tuned.entry(id.to_owned()).or_insert(None);
        if *applied != Some(generation) {
            inst.tuning = tuning.clone();
            *applied = Some(generation);
        }
    }

    // ── bellowsjs's main thread ─────────────────────────────────────────────

    fn inst(&mut self) -> &mut Instance {
        self.instance.as_mut().expect("a booted kernel")
    }

    /// `Bellows.boot({ context, outputs: 16, inputs: 16, wasm })`, then LATCH rerouting its
    /// analyser into the master and parking a keep-alive there (`getBellows`).
    fn boot(&mut self, net: &mut dyn Net) {
        let kernel = net.audio_new(
            "kernel",
            &obj([
                ("processor", Value::from(KERNEL)),
                ("numberOfInputs", num(DIRECT_PORTS)),
                ("numberOfOutputs", num(1 + DIRECT_PORTS)),
                ("outputs", num(DIRECT_PORTS)),
                ("inputs", num(DIRECT_PORTS)),
                ("wasm", Value::Bool(true)),
            ]),
        );
        let seed = format!("bellows-{}", self.boot_count);
        self.boot_count += 1;
        let analyser = net.audio_new("analyser", &Value::Null);
        net.audio_connect(&kernel, &analyser, 0, 0);
        net.audio_connect(&analyser, "destination", 0, 0);
        net.audio_disconnect(&analyser, None);
        net.audio_connect(&analyser, "master", 0, 0);
        if let Some(k) = self.master_keep_alive.take() {
            net.audio_dispose(&k);
        }
        let keep = net.audio_new("Signal", &num(0));
        net.audio_connect(&keep, "master", 0, 0);
        self.master_keep_alive = Some(keep);
        self.instance = Some(Instance {
            seed,
            kernel,
            analyser,
            next_channel: 0,
            next_bus: 1,
            next_note: 1,
            interned: HashMap::new(),
            output_nodes: Vec::new(),
            input_nodes: Vec::new(),
            removals: Vec::new(),
            tuning: Tuning::default12(),
            transport: Transport::default(),
            scheduler: Scheduler::default(),
        });
    }

    /// `paramIndex(name)`: interned on the page, told to this instance's kernel on first use.
    fn param_index(&mut self, net: &mut dyn Net, name: &str) -> u32 {
        if let Some(&i) = self.inst().interned.get(name) {
            return i;
        }
        let i = match self.interned.iter().position(|n| n == name) {
            Some(i) => i,
            None => {
                self.interned.push(name.to_owned());
                self.interned.len() - 1
            }
        } as u32;
        self.inst().interned.insert(name.to_owned(), i);
        net.kernel_post(&obj([("type", Value::from("internParam")), ("name", Value::from(name)), ("index", num(i))]));
        i
    }

    fn post_events(net: &mut dyn Net, events: Vec<Value>) {
        net.kernel_post(&obj([("type", Value::from("events")), ("events", Value::array(events))]));
    }

    /// `voice(engineId, params)`.
    fn voice(&mut self, net: &mut dyn Net, engine: &str, params: Map) -> u32 {
        let inst = self.inst();
        let id = inst.next_channel;
        inst.next_channel += 1;
        let seed = format!("{}::ch{id}", inst.seed);
        net.kernel_post(&obj([
            ("type", Value::from("createChannel")),
            ("id", num(id)),
            ("engineId", Value::from(engine)),
            ("params", Value::object(params)),
            ("seed", Value::Str(seed)),
            ("polyphony", Value::Undefined),
        ]));
        id
    }

    /// `inputChannel(k)`.
    fn input_channel(&mut self, net: &mut dyn Net, k: u32) -> u32 {
        let inst = self.inst();
        let id = inst.next_channel;
        inst.next_channel += 1;
        net.kernel_post(&obj([("type", Value::from("createInputChannel")), ("id", num(id)), ("input", num(k))]));
        id
    }

    /// `bus(fx, { level })`.
    fn bus(&mut self, net: &mut dyn Net, chain: Vec<Value>, level: f64) -> u32 {
        let inst = self.inst();
        let id = inst.next_bus;
        inst.next_bus += 1;
        net.kernel_post(&obj([
            ("type", Value::from("createBus")),
            ("id", num(id)),
            ("chain", Value::array(chain)),
            ("returnLevel", num(level)),
        ]));
        id
    }

    /// `outputNode(k)`: made once, fed from the kernel's output k.
    fn output_node(&mut self, net: &mut dyn Net, k: u32) -> String {
        let inst = self.inst();
        if let Some((_, g)) = inst.output_nodes.iter().find(|(o, _)| *o == k) {
            return g.clone();
        }
        let g = net.audio_new("gain", &num(1));
        net.audio_connect(&inst.kernel, &g, k, 0);
        inst.output_nodes.push((k, g.clone()));
        g
    }

    /// `inputNode(k)`: made once, feeding the kernel's input k.
    fn input_node(&mut self, net: &mut dyn Net, k: u32) -> String {
        let inst = self.inst();
        if let Some((_, g)) = inst.input_nodes.iter().find(|(i, _)| *i == k) {
            return g.clone();
        }
        let g = net.audio_new("gain", &num(1));
        net.audio_connect(&g, &inst.kernel, 0, k - 1);
        inst.input_nodes.push((k, g.clone()));
        g
    }

    /// `note(note, { dur: '8n', vel })`: the eighth on the transport's tempo.
    fn note(&mut self, net: &mut dyn Net, ch: u32, note: f64, vel: f64) {
        let at = net.audio_time() + 0.005;
        let inst = self.inst();
        let dur = inst.transport.duration_seconds(EIGHTH_BEATS, at);
        Self::note_events(net, inst, ch, note, vel, at, dur);
    }

    /// `noteEvents(channel, note, { at, dur, vel })`: on at `at`, off `dur` seconds later.
    fn note_events(net: &mut dyn Net, inst: &mut Instance, ch: u32, note: f64, vel: f64, at: f64, dur: f64) {
        let vel = clamp(vel, 0.0, 1.0);
        let freq = inst.tuning.freq_of(note);
        let id = f64::from(inst.next_note);
        inst.next_note += 1;
        Self::post_events(
            net,
            vec![event(at, NOTE_ON, ch, id, freq, vel), event(at + dur, NOTE_OFF, ch, id, 0.0, 0.0)],
        );
    }

    /// `inst.note(midi, { at, dur: { seconds }, vel })`.
    pub fn play_note(&mut self, net: &mut dyn Net, ch: u32, note: f64, vel: f64, at: f64, seconds: f64) {
        Self::note_events(net, self.inst(), ch, note, vel, at, seconds);
    }

    /// `on(note, vel)`: the note's id.
    fn on(&mut self, net: &mut dyn Net, ch: u32, note: f64, vel: f64) -> f64 {
        let t = net.audio_time() + 0.005;
        let inst = self.inst();
        let id = f64::from(inst.next_note);
        inst.next_note += 1;
        let freq = inst.tuning.freq_of(note);
        Self::post_events(net, vec![event(t, NOTE_ON, ch, id, freq, clamp(vel, 0.0, 1.0))]);
        id
    }

    /// `off(noteId)`.
    fn off(net: &mut dyn Net, ch: u32, id: f64) {
        let t = net.audio_time() + 0.005;
        Self::post_events(net, vec![event(t, NOTE_OFF, ch, id, 0.0, 0.0)]);
    }

    /// `param(name, value)`: untimed, a setter.
    fn param(&mut self, net: &mut dyn Net, ch: u32, name: &str, value: f64) {
        self.param_index(net, name);
        net.kernel_post(&obj([
            ("type", Value::from("channelParam")),
            ("id", num(ch)),
            ("name", Value::from(name)),
            ("value", num(value)),
        ]));
    }

    /// `rampParam(name, value, { seconds })`.
    fn ramp_param(&mut self, net: &mut dyn Net, ch: u32, name: &str, value: f64, seconds: f64) {
        let idx = self.param_index(net, name);
        let t = net.audio_time() + 0.005;
        Self::post_events(net, vec![event(t, PARAM_RAMP, ch, f64::from(idx), value, seconds)]);
    }

    fn fx_chain(net: &mut dyn Net, ch: u32, chain: Vec<Value>) {
        net.kernel_post(&obj([("type", Value::from("channelFx")), ("id", num(ch)), ("chain", Value::array(chain))]));
    }

    fn fx_param(net: &mut dyn Net, ch: u32, name: &str, value: f64) {
        net.kernel_post(&obj([
            ("type", Value::from("fxParam")),
            ("channelId", num(ch)),
            ("fxIndex", num(0)),
            ("name", Value::from(name)),
            ("value", num(value)),
        ]));
    }

    fn send(net: &mut dyn Net, ch: u32, bus: u32, level: f64) {
        net.kernel_post(&obj([
            ("type", Value::from("send")),
            ("channelId", num(ch)),
            ("busId", num(bus)),
            ("level", num(level)),
        ]));
    }

    fn gain(net: &mut dyn Net, ch: u32, gain: f64) {
        net.kernel_post(&obj([("type", Value::from("channelGain")), ("id", num(ch)), ("gain", num(gain))]));
    }

    fn pan(net: &mut dyn Net, ch: u32, pan: f64) {
        net.kernel_post(&obj([("type", Value::from("channelPan")), ("id", num(ch)), ("pan", num(pan))]));
    }

    fn route(net: &mut dyn Net, ch: u32, output: u32) {
        net.kernel_post(&obj([("type", Value::from("channelOutput")), ("id", num(ch)), ("output", num(output))]));
    }

    /// `Instrument.dispose({ releaseSeconds })` (`disposeChannel`): held notes off now, the
    /// channel freed after the release, on the timer clock.
    fn dispose_channel(&mut self, net: &mut dyn Net, ch: u32, release: f64) {
        let now = self.now;
        if release > 0.0 {
            let t = net.audio_time();
            Self::post_events(net, vec![event(t, ALL_NOTES_OFF, ch, 0.0, 0.0, 0.0)]);
            if let Some(inst) = self.instance.as_mut() {
                inst.removals.push((now, release, ch));
            }
            return;
        }
        net.kernel_post(&obj([("type", Value::from("removeChannel")), ("id", num(ch))]));
    }

    /// The deferred removals due by `now` (total time), as the app's timers fire them.
    pub fn fire_timers(&mut self, net: &mut dyn Net, now: f64) {
        self.now = now;
        let Some(inst) = self.instance.as_mut() else { return };
        let due = |since: f64, after: f64| ((now - since) * 1e6).round() / 1e6 >= after;
        let mut fired: Vec<(f64, f64, u32)> = inst.removals.iter().copied().filter(|&(s, a, _)| due(s, a)).collect();
        inst.removals.retain(|&(s, a, _)| !due(s, a));
        fired.sort_by(|x, y| (x.0 + x.1).total_cmp(&(y.0 + y.1)));
        for (_, _, id) in fired {
            net.kernel_post(&obj([("type", Value::from("removeChannel")), ("id", num(id))]));
        }
    }

    /// `Bellows.dispose()`: its timers dropped, its nodes disconnected.
    fn dispose_instance(&mut self, net: &mut dyn Net) {
        let Some(inst) = self.instance.take() else { return };
        net.audio_disconnect(&inst.kernel, None);
        net.audio_disconnect(&inst.analyser, None);
        for (_, g) in inst.output_nodes.iter().chain(&inst.input_nodes) {
            net.audio_disconnect(g, None);
        }
    }

    // ── bellowsManager.ts ───────────────────────────────────────────────────

    /// `getBellows()` for a caller that waits on it.
    fn ask_boot(&mut self, waiter: Waiter) {
        self.boot_asked = true;
        self.waiting.push(waiter);
    }

    /// The boot asked for lands, this frame or once its worklet is loaded: the kernel is up, and
    /// what waited on it goes on.
    pub fn land_boot(&mut self, net: &mut dyn Net) {
        if !self.boot_asked || (self.instance.is_none() && net.audio_module(KERNEL) != Ok(true)) {
            return;
        }
        self.boot_asked = false;
        if self.instance.is_none() {
            self.boot(net);
        }
        for w in std::mem::take(&mut self.waiting) {
            match w {
                Waiter::Voice(id) => {
                    let Some(rec) = self.voices.get_mut(&id) else { continue };
                    if !rec.booting {
                        continue;
                    }
                    rec.booting = false;
                    if let Some(want) = rec.pending_config.take() {
                        self.apply_config(net, &id, &want);
                    }
                    let rec = &mut self.voices[&id];
                    let pending = rec.pending.take();
                    if let (Some(pending), Some(ch)) = (pending, rec.instrument) {
                        for (note, vel) in pending {
                            self.note(net, ch, note, vel);
                        }
                    }
                }
                Waiter::Fx(id) => {
                    if let Some(r) = self.fx.get_mut(&id) {
                        r.booting = false;
                    }
                }
            }
        }
    }

    fn ensure_reverb_bus(&mut self, net: &mut dyn Net) -> u32 {
        if let Some(b) = self.reverb_bus {
            return b;
        }
        let b = self.bus(net, vec![fx_spec("fdn", None)], 0.4);
        self.reverb_bus = Some(b);
        b
    }

    /// `ensureDelayBus(b)`: the shared stereo delay send, its times set by `tuneDelayBus`.
    fn ensure_delay_bus(&mut self, net: &mut dyn Net) -> u32 {
        if let Some(b) = self.delay_bus {
            return b;
        }
        let params = Map::from_iter(
            [("timeL", 0.375), ("timeR", 0.5), ("feedback", 0.35), ("mix", 1.0)].map(|(k, v)| (k.to_owned(), num(v))),
        );
        let b = self.bus(net, vec![fx_spec("delay", Some(&params))], 0.8);
        self.delay_bus = Some(b);
        b
    }

    /// `sharedReverbBus()`: none while no kernel is up.
    pub fn reverb_bus(&mut self, net: &mut dyn Net) -> Option<u32> {
        self.instance.is_some().then(|| self.ensure_reverb_bus(net))
    }

    /// `sharedDelayBus()`.
    pub fn delay_bus(&mut self, net: &mut dyn Net) -> Option<u32> {
        self.instance.is_some().then(|| self.ensure_delay_bus(net))
    }

    /// `tuneDelayBus(bpm)`: a dotted eighth on the left, a quarter on the right.
    pub fn tune_delay_bus(&mut self, net: &mut dyn Net, bpm: f64) {
        let Some(bus) = self.delay_bus(net) else { return };
        if bpm.is_nan() || bpm <= 0.0 {
            return;
        }
        let beat = 60.0 / bpm;
        for (name, value) in [("timeL", (beat * 0.75).min(3.8)), ("timeR", beat.min(3.8))] {
            net.kernel_post(&obj([
                ("type", Value::from("busFxParam")),
                ("busId", num(bus)),
                ("fxIndex", num(0)),
                ("name", Value::from(name)),
                ("value", num(value)),
            ]));
        }
    }

    // ── For the Workstation (services/audio/workstation/workstationManager.ts) ───────────────

    /// `kernelGeneration()`.
    pub fn kernel_generation(&self) -> u32 {
        self.kernel_gen
    }

    /// `currentBellows() !== null`.
    pub fn has_kernel(&self) -> bool {
        self.instance.is_some()
    }

    /// `acquireBellows()` for a caller that lands on its own: boots as the node returns
    /// ([`Manager::land_boot`]) unless a kernel is up.
    pub fn want_kernel(&mut self) {
        if self.instance.is_none() {
            self.boot_asked = true;
        }
    }

    /// `b.voice(engineId, params)`: the channel.
    pub fn new_voice(&mut self, net: &mut dyn Net, engine: &str, params: Map) -> u32 {
        self.voice(net, engine, params)
    }

    /// `inst.fx(...chain)`.
    pub fn channel_fx(net: &mut dyn Net, ch: u32, chain: &[(String, Option<Map>)]) {
        Self::fx_chain(net, ch, chain.iter().map(|(e, p)| fx_spec(e, p.as_ref())).collect());
    }

    pub fn channel_gain(net: &mut dyn Net, ch: u32, gain: f64) {
        Self::gain(net, ch, gain);
    }

    pub fn channel_pan(net: &mut dyn Net, ch: u32, pan: f64) {
        Self::pan(net, ch, pan);
    }

    pub fn channel_send(net: &mut dyn Net, ch: u32, bus: u32, level: f64) {
        Self::send(net, ch, bus, level);
    }

    /// `inst.param(name, value)`.
    pub fn channel_param(&mut self, net: &mut dyn Net, ch: u32, name: &str, value: f64) {
        self.param(net, ch, name, value);
    }

    /// `inst.dispose({ releaseSeconds })`.
    pub fn free_channel(&mut self, net: &mut dyn Net, ch: u32, release: f64) {
        self.dispose_channel(net, ch, release);
    }

    /// `releaseDirectPorts(nodeId)`.
    pub fn release_ports(&mut self, net: &mut dyn Net, id: &str) {
        self.release_direct_ports(net, id);
    }

    /// `releaseKernelIfIdle()`.
    pub fn release_if_idle(&mut self, net: &mut dyn Net) {
        self.release_kernel_if_idle(net);
    }

    // ── For bellows-voice's Singer (registry/audio/bellows-singer/singerManager.ts) ──────────

    /// `paramIndex(name)`: interned on the page, told to this instance's kernel on first use.
    pub fn intern(&mut self, net: &mut dyn Net, name: &str) -> u32 {
        self.param_index(net, name)
    }

    /// `reserveNoteIds(count)`: the first of `count` note ids.
    pub fn reserve_note_ids(&mut self, count: f64) -> f64 {
        let inst = self.inst();
        let first = f64::from(inst.next_note);
        let n = count.floor();
        if n > 0.0 {
            inst.next_note += n as u32;
        }
        first
    }

    /// `postKernelEvents(events)`: nothing for none.
    pub fn post_kernel_events(net: &mut dyn Net, events: Vec<Value>) {
        if !events.is_empty() {
            Self::post_events(net, events);
        }
    }

    /// `freqOf(midi)`: a note through this instance's tuning.
    pub fn freq_of(&self, note: f64) -> f64 {
        self.instance.as_ref().expect("a booted kernel").tuning.freq_of(note)
    }

    /// `noteOnEvent(channel, note, vel, at)`: the note's id.
    pub fn on_at(&mut self, net: &mut dyn Net, ch: u32, note: f64, vel: f64, at: f64) -> f64 {
        let inst = self.inst();
        let id = f64::from(inst.next_note);
        inst.next_note += 1;
        let freq = inst.tuning.freq_of(note);
        Self::post_events(net, vec![event(at, NOTE_ON, ch, id, freq, clamp(vel, 0.0, 1.0))]);
        id
    }

    /// `noteOffEvent(channel, noteId, at)`.
    pub fn off_at(&mut self, net: &mut dyn Net, ch: u32, id: f64, at: f64) {
        Self::post_events(net, vec![event(at, NOTE_OFF, ch, id, 0.0, 0.0)]);
    }

    /// `b.analyser`: the graph node bellows' output passes through.
    pub fn analyser(&self) -> Option<&str> {
        self.instance.as_ref().map(|i| i.analyser.as_str())
    }

    /// How many voice nodes hold the kernel (their records, live or not).
    pub fn set_voice_clients(&mut self, n: usize) {
        self.voice_clients = n;
    }

    /// `registerKernelClient(name, count)`: how many of its nodes hold the kernel now.
    pub fn set_clients(&mut self, name: &'static str, n: usize) {
        self.clients.insert(name, n);
    }

    // ── For the samplers (registry/audio/bellows-soundfont/soundfontManager.ts) ─────────────

    /// `inst.note(note, { dur: '8n', vel })`.
    pub fn channel_note(&mut self, net: &mut dyn Net, ch: u32, note: f64, vel: f64) {
        self.note(net, ch, note, vel);
    }

    /// `inst.on(note, vel)`: the note's id.
    pub fn channel_on(&mut self, net: &mut dyn Net, ch: u32, note: f64, vel: f64) -> f64 {
        self.on(net, ch, note, vel)
    }

    /// `inst.off(noteId)`.
    pub fn channel_off(net: &mut dyn Net, ch: u32, id: f64) {
        Self::off(net, ch, id);
    }

    /// `inst.rampParam(name, value, { seconds })`.
    pub fn channel_ramp(&mut self, net: &mut dyn Net, ch: u32, name: &str, value: f64, seconds: f64) {
        self.ramp_param(net, ch, name, value, seconds);
    }

    /// The channel number the next voice gets (`b.nextChannel`), which `granular()` names its
    /// buffer after.
    pub fn next_channel(&mut self) -> u32 {
        self.inst().next_channel
    }

    /// `granular(data, sampleRate)`'s buffer, sent before its channel is made.
    pub fn grain_bank(&mut self, net: &mut dyn Net, bank_id: &str, data: Arc<Vec<f32>>, sample_rate: f64) {
        net.kernel_post(&obj([
            ("type", Value::from("registerGrain")),
            ("bankId", Value::from(bank_id)),
            ("data", Value::F32(data)),
            ("sampleRate", num(sample_rate)),
        ]));
    }

    /// `samplerInstrument(zones, bankId)`'s bank, sent before its channel is made.
    pub fn sampler_bank(&mut self, net: &mut dyn Net, bank_id: &str, zones: Vec<Value>) {
        net.kernel_post(&obj([
            ("type", Value::from("registerBank")),
            ("bankId", Value::from(bank_id)),
            ("zones", Value::array(zones)),
        ]));
    }

    /// `b.clock.at(subdivision, cb)` for node `owner`: the subscription.
    pub fn clock_at(&mut self, subdivision: f64, owner: &str) -> u64 {
        self.inst().scheduler.at(subdivision, owner)
    }

    /// The unsubscribe `clock.at` gave.
    pub fn clock_off(&mut self, sub: u64) {
        if let Some(inst) = self.instance.as_mut() {
            inst.scheduler.off(sub);
        }
    }

    /// `b.bpm(value)`.
    pub fn clock_bpm(&mut self, net: &mut dyn Net, bpm: f64) {
        let now = net.audio_time();
        self.inst().transport.set_bpm(bpm, now);
    }

    /// `b.swing(amount, subdivision)`.
    pub fn clock_swing(&mut self, amount: f64, subdivision: f64) {
        self.inst().transport.set_swing(amount, subdivision);
    }

    /// `b.start()`: beat 0 50 ms on.
    pub fn clock_start(&mut self, net: &mut dyn Net) {
        let now = net.audio_time();
        let inst = self.inst();
        inst.scheduler.rewind();
        inst.transport.start(now + 0.05);
    }

    /// `currentBellows()?.stop()`: the transport stopped and the kernel told to drop what's queued.
    pub fn clock_stop(&mut self, net: &mut dyn Net) {
        let Some(inst) = self.instance.as_mut() else { return };
        inst.transport.stop();
        net.kernel_post(&obj([("type", Value::from("panic"))]));
    }

    /// The 25 ms timer (`scheduler.tick(ctx.currentTime)` while the transport runs): the clock
    /// callbacks it makes, in order, as (subscriber, tick seconds).
    pub fn clock_tick(&mut self, net: &mut dyn Net) -> Vec<(String, f64)> {
        let Some(inst) = self.instance.as_mut() else { return Vec::new() };
        if inst.transport.state != State::Running {
            return Vec::new();
        }
        let now = net.audio_time();
        inst.scheduler.tick(&mut inst.transport, now)
    }

    /// `engineDefault(engine, name)`: bellows' catalog, then LATCH's table.
    fn engine_default(engine: &str, name: &str) -> Option<f64> {
        defs()
            .catalog
            .get(engine)
            .and_then(|ps| ps.iter().find(|(n, _)| n == name).map(|(_, d)| *d))
            .or_else(|| param_default(engine, name))
    }

    /// `releaseHeld(rec)`.
    fn release_held(net: &mut dyn Net, rec: &mut Voice) {
        if let Some(ch) = rec.instrument {
            if let Some(id) = rec.held_id {
                Self::off(net, ch, id);
            }
            for &id in &rec.poly_held {
                Self::off(net, ch, id);
            }
        }
        rec.held_id = None;
        rec.poly_held.clear();
    }

    /// `retireInstrument(rec, releaseSeconds)`.
    fn retire(&mut self, net: &mut dyn Net, id: &str, release: f64) {
        let rec = self.voices.get_mut(id).expect("a voice");
        Self::release_held(net, rec);
        if let Some(ch) = rec.instrument.take() {
            self.dispose_channel(net, ch, release);
        }
    }

    /// `applyConfig(rec, cfg)`.
    fn apply_config(&mut self, net: &mut dyn Net, id: &str, cfg: &VoiceConfig) {
        if self.instance.is_none() {
            return;
        }
        let d = defs();
        let preset: Option<&Preset> = if cfg.preset.is_empty() { None } else { d.preset(&cfg.preset) };
        let preset_id = if preset.is_some() { cfg.preset.as_str() } else { "" };
        let target = preset.map_or(cfg.engine.as_str(), |p| p.engine_id.as_str()).to_owned();
        let rec = &self.voices[id];
        let fresh = match (&rec.instrument, &rec.applied) {
            (Some(_), Some(prev)) => rec.engine != target || prev.preset != preset_id,
            _ => true,
        };
        if fresh {
            self.retire(net, id, RETIRE_RELEASE_SECONDS);
            let initial = preset.map_or_else(|| cfg.params.clone(), |p| p.params.clone());
            let ch = self.voice(net, &target, initial);
            let rec = &mut self.voices[id];
            rec.instrument = Some(ch);
            rec.engine = target.clone();
            rec.applied = None;
        }
        let rec = &self.voices[id];
        let live = rec.instrument.expect("a channel");
        let applied = rec.applied.clone();

        let mut macro_params = Map::new();
        if let Some(preset) = preset {
            if applied.is_none() && !preset.fx.is_empty() {
                let chain = preset.fx.iter().map(|(e, p)| fx_spec(e, p.as_ref())).collect();
                Self::fx_chain(net, live, chain);
            }
            let base = |name: &str| match preset.params.get(name) {
                Some(Value::Num(v)) => Some(*v),
                _ => Self::engine_default(&target, name),
            };
            let none = Map::new();
            macro_params = preset_macro_params(&target, &base, cfg.macros.as_ref().unwrap_or(&none));
            let prev = applied.as_ref().map_or(&none, |a| &a.params);
            for name in param_removals(Some(prev), &macro_params) {
                if let Some(v) = base(&name) {
                    self.param(net, live, &name, v);
                }
            }
            for (name, value) in param_updates(Some(prev), &macro_params) {
                self.ramp_param(net, live, &name, value, PARAM_RAMP_SECONDS);
            }
        } else {
            if let Some(a) = &applied {
                for name in param_removals(Some(&a.params), &cfg.params) {
                    if let Some(def) = Self::engine_default(&target, &name) {
                        self.param(net, live, &name, def);
                    }
                }
                for (name, value) in param_updates(Some(&a.params), &cfg.params) {
                    if is_stepped_param(&target, &name) {
                        self.param(net, live, &name, value);
                    } else {
                        self.ramp_param(net, live, &name, value, PARAM_RAMP_SECONDS);
                    }
                }
            }
            let rebuild =
                |net: &mut dyn Net| Self::fx_chain(net, live, insert_fx_args(cfg.insert_fx.as_deref(), &cfg.fx_params));
            match &applied {
                None => {
                    if cfg.insert_fx.is_some() {
                        rebuild(net);
                    }
                }
                Some(a) if a.insert_fx != cfg.insert_fx => rebuild(net),
                Some(a) if cfg.insert_fx.is_some() && !same_params(&a.fx_params, &cfg.fx_params) => {
                    if !param_removals(Some(&a.fx_params), &cfg.fx_params).is_empty() {
                        rebuild(net);
                    } else {
                        for (name, value) in param_updates(Some(&a.fx_params), &cfg.fx_params) {
                            Self::fx_param(net, live, &name, value);
                        }
                    }
                }
                Some(_) => {}
            }
        }

        let gain = preset.map_or(cfg.gain, |p| cfg.gain * (p.gain.unwrap_or(0.8) / 0.8));
        if applied.as_ref().is_none_or(|a| a.send != cfg.send) {
            let bus = if cfg.send > 0.0 { Some(self.ensure_reverb_bus(net)) } else { self.reverb_bus };
            if let Some(bus) = bus {
                Self::send(net, live, bus, cfg.send);
            }
        }
        if applied.as_ref().is_none_or(|a| a.gain != gain) {
            Self::gain(net, live, gain);
        }
        if applied.as_ref().is_none_or(|a| a.pan != cfg.pan) {
            Self::pan(net, live, cfg.pan);
        }
        let rec = &mut self.voices[id];
        rec.applied = Some(Applied {
            preset: preset_id.to_owned(),
            params: if preset.is_some() { macro_params } else { cfg.params.clone() },
            insert_fx: if preset.is_some() { None } else { cfg.insert_fx.clone() },
            fx_params: if preset.is_some() { Map::new() } else { cfg.fx_params.clone() },
            send: cfg.send,
            gain,
            pan: cfg.pan,
        });
        rec.error = None;
    }

    /// `configureVoice(nodeId, cfg)`.
    pub fn configure_voice(&mut self, net: &mut dyn Net, id: &str, cfg: VoiceConfig) {
        if !self.voices.contains_key(id) {
            self.voices.insert(
                id.to_owned(),
                Voice {
                    instrument: None,
                    engine: cfg.engine.clone(),
                    held_id: None,
                    held_note: None,
                    poly_held: Vec::new(),
                    applied: None,
                    pending_config: None,
                    error: None,
                    pending: None,
                    booting: false,
                },
            );
        }
        if self.instance.is_some() && !self.voices[id].booting {
            self.apply_config(net, id, &cfg);
            return;
        }
        let rec = &mut self.voices[id];
        rec.pending_config = Some(cfg);
        if !rec.booting && rec.error.is_none() {
            rec.booting = true;
            self.ask_boot(Waiter::Voice(id.to_owned()));
        }
    }

    /// `getVoice(nodeId)?.instrument`.
    pub fn voice_channel(&self, id: &str) -> Option<u32> {
        self.voices.get(id).and_then(|r| r.instrument)
    }

    /// `queueNote(nodeId, note, vel)`.
    pub fn queue_note(&mut self, net: &mut dyn Net, id: &str, note: f64, vel: f64) {
        let Some(rec) = self.voices.get_mut(id) else { return };
        if let Some(ch) = rec.instrument {
            self.note(net, ch, note, vel);
        } else if rec.error.is_none() {
            let q = rec.pending.get_or_insert_with(Vec::new);
            if q.len() < MAX_PENDING_NOTES {
                q.push((note, vel));
            }
        }
    }

    /// `setMonoGate(nodeId, high, note, vel)`.
    pub fn set_mono_gate(&mut self, net: &mut dyn Net, id: &str, high: bool, note: f64, vel: f64) {
        let Some(ch) = self.voice_channel(id) else { return };
        let rec = &mut self.voices[id];
        if high && rec.held_id.is_some() && rec.held_note != Some(note) {
            Self::off(net, ch, rec.held_id.take().expect("held"));
        }
        let rec = &self.voices[id];
        if high && rec.held_id.is_none() {
            let held = self.on(net, ch, note, vel);
            let rec = &mut self.voices[id];
            rec.held_id = Some(held);
            rec.held_note = Some(note);
        } else if !high && let Some(held) = self.voices[id].held_id {
            Self::off(net, ch, held);
            self.voices[id].held_id = None;
        }
    }

    /// `setPolyGate`: the whole chord held while high (taken when the gate rises), every note of it
    /// let go on low.
    pub fn set_poly_gate(&mut self, net: &mut dyn Net, id: &str, high: bool, notes: &[f64], vel: f64) {
        let Some(ch) = self.voice_channel(id) else { return };
        if high && self.voices[id].poly_held.is_empty() && !notes.is_empty() {
            let held: Vec<f64> = notes.iter().map(|n| self.on(net, ch, *n, vel)).collect();
            self.voices[id].poly_held = held;
        } else if !high && !self.voices[id].poly_held.is_empty() {
            for held in std::mem::take(&mut self.voices[id].poly_held) {
                Self::off(net, ch, held);
            }
        }
    }

    // ── Direct ports ────────────────────────────────────────────────────────

    fn free_slot(used: &IndexMap<String, Port>, max: u32) -> u32 {
        (1..=max).find(|k| !used.values().any(|p| p.k == *k)).unwrap_or(0)
    }

    fn dispose_port(net: &mut dyn Net, p: &Port) {
        if let Some(k) = &p.keep_alive {
            net.audio_dispose(k);
        }
        net.audio_dispose(&p.tone);
    }

    /// The silent source that keeps a port's Gain wired.
    fn keep_alive(net: &mut dyn Net, tone: &str) -> String {
        let k = net.audio_new("Signal", &num(0));
        net.audio_connect(&k, tone, 0, 0);
        k
    }

    /// `acquireOutputPort(nodeId, b)`: its Gain.
    fn acquire_output_port(&mut self, net: &mut dyn Net, id: &str) -> Option<(u32, String)> {
        if let Some(have) = self.out_ports.get(id) {
            if have.generation == self.kernel_gen {
                return Some((have.k, have.tone.clone()));
            }
            Self::dispose_port(net, have);
            self.out_ports.shift_remove(id);
        }
        let k = Self::free_slot(&self.out_ports, (SILENT_OUTPUT - 1).min(DIRECT_PORTS));
        if k == 0 {
            return None;
        }
        let tone = net.audio_new("Gain", &num(1));
        let g = self.output_node(net, k);
        net.audio_connect(&g, &tone, 0, 0);
        let keep_alive = Some(Self::keep_alive(net, &tone));
        self.out_ports.insert(
            id.to_owned(),
            Port { k, generation: self.kernel_gen, tone: tone.clone(), keep_alive, source: None },
        );
        Some((k, tone))
    }

    fn release_output_port(&mut self, net: &mut dyn Net, id: &str) {
        if let Some(p) = self.out_ports.shift_remove(id) {
            Self::dispose_port(net, &p);
        }
    }

    /// `routeChannel(nodeId, inst, wired)`: the node's Audio output, if it has one.
    pub fn route_channel(&mut self, net: &mut dyn Net, id: &str, ch: Option<u32>, wired: bool) -> Option<String> {
        let (true, Some(ch)) = (self.instance.is_some(), ch) else {
            return if wired { self.out_ports.get(id).map(|p| p.tone.clone()) } else { None };
        };
        let port = if wired { self.acquire_output_port(net, id) } else { None };
        let want = port.as_ref().map_or(SILENT_OUTPUT, |(k, _)| *k);
        if self.routed.get(&ch).copied().unwrap_or(0) != want {
            Self::route(net, ch, want);
            self.routed.insert(ch, want);
        }
        if !wired {
            self.release_output_port(net, id);
        }
        port.map(|(_, tone)| tone)
    }

    /// `acquireInputPort(nodeId, b)`: its slot.
    fn acquire_input_port(&mut self, net: &mut dyn Net, id: &str) -> Option<u32> {
        if let Some(have) = self.in_ports.get(id) {
            if have.generation == self.kernel_gen {
                return Some(have.k);
            }
            Self::dispose_port(net, have);
            self.in_ports.shift_remove(id);
        }
        let k = Self::free_slot(&self.in_ports, DIRECT_PORTS);
        if k == 0 {
            return None;
        }
        let tone = net.audio_new("Gain", &num(1));
        let g = self.input_node(net, k);
        net.audio_connect(&tone, &g, 0, 0);
        let keep_alive = Some(Self::keep_alive(net, &tone));
        self.in_ports.insert(id.to_owned(), Port { k, generation: self.kernel_gen, tone, keep_alive, source: None });
        Some(k)
    }

    /// `feedInputPort(port, source)`.
    fn feed_input_port(net: &mut dyn Net, port: &mut Port, source: Option<&str>) {
        if port.source.as_deref() == source {
            return;
        }
        if let Some(prev) = port.source.take() {
            net.audio_disconnect(&prev, Some(&port.tone));
        }
        if let Some(src) = source {
            net.audio_connect(src, &port.tone, 0, 0);
            port.source = Some(src.to_owned());
        }
    }

    fn release_input_port(&mut self, net: &mut dyn Net, id: &str) {
        if let Some(mut p) = self.in_ports.shift_remove(id) {
            Self::feed_input_port(net, &mut p, None);
            Self::dispose_port(net, &p);
        }
    }

    fn release_direct_ports(&mut self, net: &mut dyn Net, id: &str) {
        self.release_output_port(net, id);
        self.release_input_port(net, id);
    }

    // ── fxManager.ts ────────────────────────────────────────────────────────

    /// `build(nodeId, rec, b, cfg)`.
    fn build_fx(&mut self, net: &mut dyn Net, id: &str, cfg: &FxConfig) {
        let generation = self.kernel_gen;
        if self.fx[id].failed_gen == Some(generation) {
            return;
        }
        let Some(k) = self.acquire_input_port(net, id) else {
            let rec = &mut self.fx[id];
            rec.error = Some("No free bellows input (16 effect nodes at most)".into());
            rec.failed_gen = Some(generation);
            return;
        };
        let ch = self.input_channel(net, k);
        Self::gain(net, ch, cfg.level);
        Self::fx_chain(net, ch, vec![fx_spec(&cfg.effect, Some(&cfg.params))]);
        let rec = &mut self.fx[id];
        rec.channel = Some(ch);
        rec.generation = Some(generation);
        rec.effect = cfg.effect.clone();
        rec.params = cfg.params.clone();
        rec.level = cfg.level;
        rec.error = None;
        rec.failed_gen = None;
    }

    /// `apply(rec, cfg)`.
    fn apply_fx(net: &mut dyn Net, rec: &mut FxRec, cfg: &FxConfig) {
        let Some(ch) = rec.channel else { return };
        if rec.effect != cfg.effect {
            Self::fx_chain(net, ch, vec![fx_spec(&cfg.effect, Some(&cfg.params))]);
            rec.effect = cfg.effect.clone();
            rec.params = cfg.params.clone();
        } else {
            for (name, value) in &cfg.params {
                let Value::Num(v) = value else { continue };
                if matches!(rec.params.get(name), Some(Value::Num(x)) if x == v) {
                    continue;
                }
                Self::fx_param(net, ch, name, *v);
                set(&mut rec.params, name.clone(), value.clone());
            }
        }
        if rec.level != cfg.level {
            Self::gain(net, ch, cfg.level);
            rec.level = cfg.level;
        }
    }

    /// `runFx(nodeId, cfg, source, wired)`: the node's Audio output, if it has one.
    pub fn run_fx(
        &mut self,
        net: &mut dyn Net,
        id: &str,
        cfg: &FxConfig,
        source: Option<&str>,
        wired: bool,
    ) -> Option<String> {
        if !self.fx.contains_key(id) {
            self.fx.insert(
                id.to_owned(),
                FxRec {
                    channel: None,
                    generation: None,
                    effect: cfg.effect.clone(),
                    params: Map::new(),
                    level: cfg.level,
                    booting: false,
                    error: None,
                    failed_gen: None,
                },
            );
        }
        if self.instance.is_none() {
            let rec = &mut self.fx[id];
            if !rec.booting && rec.error.is_none() {
                rec.booting = true;
                self.ask_boot(Waiter::Fx(id.to_owned()));
            }
            return None;
        }
        let generation = self.kernel_gen;
        let rec = &mut self.fx[id];
        if rec.channel.is_some() && rec.generation != Some(generation) {
            rec.channel = None;
        }
        if rec.channel.is_none() {
            self.build_fx(net, id, cfg);
        } else {
            Self::apply_fx(net, rec, cfg);
        }
        let ch = self.fx[id].channel?;
        if self.acquire_input_port(net, id).is_some() {
            let port = self.in_ports.get_mut(id).expect("just acquired");
            Self::feed_input_port(net, port, source);
        }
        self.route_channel(net, id, Some(ch), wired)
    }

    /// `getVoiceError`, `getFxError`.
    pub fn error(&self, id: &str) -> Option<&str> {
        self.voices
            .get(id)
            .and_then(|r| r.error.as_deref())
            .or_else(|| self.fx.get(id).and_then(|r| r.error.as_deref()))
    }

    // ── Lifecycle ───────────────────────────────────────────────────────────

    /// A Workstation with its clock running (`registerKernelClient`'s count) holds a subscription.
    fn kernel_in_use(&self) -> bool {
        !self.voices.is_empty()
            || !self.fx.is_empty()
            || self.voice_clients > 0
            || self.clients.values().any(|&n| n > 0)
            || self.instance.as_ref().is_some_and(|i| !i.scheduler.is_empty())
    }

    /// `releaseKernelIfIdle()`.
    fn release_kernel_if_idle(&mut self, net: &mut dyn Net) {
        if self.kernel_in_use() {
            return;
        }
        if self.instance.is_some() || self.boot_asked {
            self.dispose_kernel(net);
        }
    }

    /// `disposeKernel()`.
    fn dispose_kernel(&mut self, net: &mut dyn Net) {
        for id in self.out_ports.keys().cloned().collect::<Vec<_>>() {
            self.release_output_port(net, &id);
        }
        for id in self.in_ports.keys().cloned().collect::<Vec<_>>() {
            self.release_input_port(net, &id);
        }
        self.kernel_gen += 1;
        self.dispose_instance(net);
        self.boot_asked = false;
        self.waiting.clear();
        self.reverb_bus = None;
        self.delay_bus = None;
        self.routed.clear();
        if let Some(k) = self.master_keep_alive.take() {
            net.audio_dispose(&k);
        }
    }

    /// `gcBellows`, then `gcFx`: what removed nodes held goes.
    pub fn gc(&mut self, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        // A Bellows Tuning deleted after it tuned a kernel puts the current one back to 12-TET.
        for id in self.tuned.keys().filter(|id| !valid(id)).cloned().collect::<Vec<_>>() {
            if self.tuned.shift_remove(&id).flatten().is_some()
                && let Some(inst) = self.instance.as_mut()
            {
                inst.tuning = Tuning::default12();
            }
        }
        for id in self.voices.keys().cloned().collect::<Vec<_>>() {
            if !valid(&id) {
                self.retire(net, &id, RETIRE_RELEASE_SECONDS);
                self.voices.shift_remove(&id);
                self.release_output_port(net, &id);
            }
        }
        self.release_kernel_if_idle(net);
        let mut removed = false;
        for id in self.fx.keys().cloned().collect::<Vec<_>>() {
            if valid(&id) {
                continue;
            }
            if let Some(ch) = self.fx[&id].channel.take() {
                self.dispose_channel(net, ch, 0.0);
            }
            self.release_direct_ports(net, &id);
            self.fx.shift_remove(&id);
            removed = true;
        }
        if removed {
            self.release_kernel_if_idle(net);
        }
    }

    /// `disposeAllBellows`, then `disposeAllFx` (Stop).
    pub fn dispose_all(&mut self, net: &mut dyn Net) {
        self.tuned.clear();
        for id in self.voices.keys().cloned().collect::<Vec<_>>() {
            self.retire(net, &id, 0.0);
        }
        self.voices.clear();
        self.dispose_kernel(net);
        for id in self.fx.keys().cloned().collect::<Vec<_>>() {
            if let Some(ch) = self.fx[&id].channel.take() {
                self.dispose_channel(net, ch, 0.0);
            }
            self.release_direct_ports(net, &id);
        }
        self.fx.clear();
    }
}

/// `insertFxArgs(id, params)`: `[[id, params]]`, `[id]`, or nothing.
fn insert_fx_args(id: Option<&str>, params: &Map) -> Vec<Value> {
    match id {
        Some(id) if defs().insert_fx.iter().any(|f| f == id) => {
            vec![fx_spec(id, Some(params).filter(|p| !p.is_empty()))]
        }
        _ => Vec::new(),
    }
}
