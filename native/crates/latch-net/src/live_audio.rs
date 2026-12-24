//! LATCH's audio graph for a host (the `audio` feature): `web-audio-api`'s context (a Rust
//! implementation of the Web Audio spec, playing through cpal), with each Tone node built as
//! Tone 15 builds it (docs/agents/plans/AUDIO_HOST_2026-12-23.md). The nodes make their calls as
//! tests/helpers/fakeAudio.ts logs them; this is what plays them.
//!
//! Built: Gain (Tone's and the context's), the master, Signal, Oscillator, PeriodicWave, the
//! readings (the context's analyser, Meter, FFT, Waveform), and bellows' kernel (`latch_audio`'s, in
//! a worklet as bellowsjs runs its own). A kind not built yet passes what it's
//! fed through unchanged (an effect) or plays nothing (a source), so a flow still plays what it
//! can. The microphone opens as Tone's UserMedia (the first open asks for microphone access),
//! and the service's capture contexts listen to a node through a worklet in the same graph.
//!
//! With a WAV file to write (`latch run --wav`), the context plays to no device and what the
//! master played is kept and written when the run ends, so a flow's sound can be checked without
//! listening.

use latch_value::Value;
use latch_value::number::to_number;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use web_audio_api::context::{AudioContext, AudioContextOptions, BaseAudioContext};
use web_audio_api::node::{
    AnalyserNode, AudioBufferSourceNode, AudioNode, AudioScheduledSourceNode, BiquadFilterNode, BiquadFilterType,
    ChannelCountMode, ChannelInterpretation, ConstantSourceNode, ConvolverNode, DelayNode, DistanceModelType,
    DynamicsCompressorNode, GainNode, IIRFilterNode, OscillatorNode, OscillatorType, PannerNode, PanningModelType,
    StereoPannerNode, WaveShaperNode,
};
use web_audio_api::{AudioBuffer, AudioParam, PeriodicWave, PeriodicWaveOptions};

/// What the app's master gain is made with (`AudioManager`'s `_masterVolume`).
const MASTER_VOLUME: f32 = 0.8;

/// Tone's `dbToGain`.
fn db_to_gain(db: f64) -> f64 {
    latch_value::math::pow(10.0, db / 20.0)
}

/// Tone's `gainToDb`.
fn gain_to_db(gain: f64) -> f64 {
    20.0 * (latch_value::math::log(gain) / std::f64::consts::LN_10)
}

/// A Tone frequency: a number of hertz, or a note name (`"A4"`), as `Frequency(v).toFrequency()`
/// reads one. None for anything else.
fn frequency(v: &Value) -> Option<f64> {
    if let Value::Str(s) = v
        && let Some(hz) = note_frequency(s)
    {
        return Some(hz);
    }
    let n = to_number(v);
    n.is_finite().then_some(n)
}

/// Tone's note names: a letter, its accidentals, an octave; A4 is 440 Hz.
fn note_frequency(s: &str) -> Option<f64> {
    let s = s.trim();
    let mut chars = s.chars();
    let letter = chars.next()?.to_ascii_lowercase();
    let step = match letter {
        'c' => 0,
        'd' => 2,
        'e' => 4,
        'f' => 5,
        'g' => 7,
        'a' => 9,
        'b' => 11,
        _ => return None,
    };
    let rest = chars.as_str();
    let digits = rest.find(|c: char| c == '-' || c.is_ascii_digit())?;
    let (accidental, octave) = rest.split_at(digits);
    let shift = match accidental {
        "" => 0,
        "#" | "x" => 1,
        "##" | "#x" | "x#" => 2,
        "###" => 3,
        "b" => -1,
        "bb" => -2,
        "bbb" => -3,
        _ => return None,
    };
    let octave: i32 = octave.parse().ok()?;
    let midi = f64::from((octave + 1) * 12 + step + shift);
    Some(440.0 * latch_value::math::pow(2.0, (midi - 69.0) / 12.0))
}

fn get<'a>(arg: &'a Value, key: &str) -> Option<&'a Value> {
    match arg {
        Value::Object(o) => o.get(key),
        _ => None,
    }
}

fn numbers(v: Option<&Value>) -> Vec<f32> {
    match v {
        Some(Value::Array(a)) => a.iter().map(|x| to_number(x) as f32).collect(),
        Some(Value::F32(a)) => a.to_vec(),
        _ => Vec::new(),
    }
}

/// A node as built.
enum Built {
    /// A Gain (Tone's, the context's, the master's), or a kind not built yet passing its input
    /// through.
    Gain(GainNode),
    /// Tone's Signal: a ConstantSource, started as made.
    Signal(ConstantSourceNode),
    /// Tone's Oscillator: the oscillator into its Volume.
    Oscillator { osc: OscillatorNode, volume: GainNode },
    /// The context's analyser.
    Analyser(AnalyserNode),
    /// Tone's Meter: an analyser of 256 (its first channel), and the level it last read.
    Meter { analyser: AnalyserNode, smoothing: f64, normal: bool, rms: f64 },
    /// Tone's FFT: an analyser's frequency data, in dB or as gain.
    Fft { analyser: AnalyserNode, normal: bool },
    /// Tone's Waveform: an analyser's time-domain data.
    Waveform(AnalyserNode),
    /// A PeriodicWave, given to an Oscillator by name.
    Wave(PeriodicWave),
    /// bellows' kernel in its worklet: 16 direct inputs, the master and 16 direct outputs. Each
    /// input is fed through a DelayNode of 0: bellows routes a channel out of a direct output and
    /// back into a direct input, a cycle the spec mutes unless a DelayNode is in it. In one, the
    /// delay is held to a render quantum, which is what Chrome gives such a cycle (the worklet
    /// reads its own previous block); outside one it delays nothing.
    Kernel { node: web_audio_api::worklet::AudioWorkletNode, inputs: Vec<web_audio_api::node::DelayNode> },
    /// A video's sound (`MediaElementSource`).
    Element(web_audio_api::worklet::AudioWorkletNode),
    /// Tone's Filter (one biquad: nothing sets a rolloff) between its input and output Gains.
    Filter { input: GainNode, filter: BiquadFilterNode, output: GainNode },
    /// Tone's PanVol: a StereoPanner into its Volume.
    PanVol { pan: StereoPannerNode, volume: GainNode },
    /// Tone's Panner3D.
    Panner(PannerNode),
    /// Tone's WaveShaper.
    Shaper(Slot<WaveShaperNode>),
    /// Tone's Follower: Abs (a WaveShaper) into a one-pole lowpass at 1 / smoothing Hz.
    Follower { abs: WaveShaperNode, lowpass: Slot<IIRFilterNode> },
    /// Tone's AmplitudeEnvelope: a Gain its envelope drives.
    Envelope { gain: GainNode, attack: f64, decay: f64, sustain: f64, release: f64 },
    /// Tone's Compressor.
    Compressor(DynamicsCompressorNode),
    /// Tone's Noise: a looped buffer of its colour into its Volume, a source made at each start.
    Noise { buffer: Option<AudioBuffer>, source: Option<AudioBufferSourceNode>, volume: GainNode },
    /// Tone's Player: what it was given (reversed in place, as Tone reverses it), the source
    /// playing it, its Volume, and what each new source is made with.
    Player(Box<Player>),
    /// Tone's wet/dry effects: FeedbackDelay, Distortion, BitCrusher, Reverb.
    Effect(Box<Effect>),
    /// A worklet of LATCH's own (an audio tap, a PCM tap, a Looper), what it posts back, and
    /// whether anything feeds it.
    Worklet {
        node: web_audio_api::worklet::AudioWorkletNode,
        posted: Posted,
        fed: Arc<AtomicBool>,
        params: Option<Params>,
    },
    /// The speakers.
    Destination,
    /// Tone's UserMedia, open: the microphone's stream into its Volume.
    Mic {
        _stream: web_audio_api::media_streams::MediaStream,
        source: web_audio_api::node::MediaStreamAudioSourceNode,
        volume: GainNode,
    },
    /// A source not built yet: nothing comes out.
    Silent(GainNode),
}

impl Built {
    /// Where what's connected to it goes in.
    fn input(&self) -> Option<&dyn AudioNode> {
        Some(match self {
            Built::Gain(g) | Built::Silent(g) => g,
            Built::Oscillator { volume, .. } => volume,
            Built::Signal(s) => s,
            Built::Analyser(a) | Built::Waveform(a) => a,
            Built::Meter { analyser, .. } | Built::Fft { analyser, .. } => analyser,
            Built::Kernel { node, .. } => node,
            Built::Filter { input, .. } => input,
            Built::PanVol { pan, .. } => pan,
            Built::Panner(p) => p,
            Built::Shaper(s) => &s.pre,
            Built::Follower { abs, .. } => abs,
            Built::Envelope { gain, .. } => gain,
            Built::Compressor(c) => c,
            Built::Noise { volume, .. } => volume,
            Built::Player(p) => &p.volume,
            Built::Effect(e) => &e.input,
            Built::Worklet { node, .. } | Built::Element(node) => node,
            Built::Mic { volume, .. } => volume,
            Built::Wave(_) | Built::Destination => return None,
        })
    }

    /// What it connects onward from.
    fn output(&self) -> Option<&dyn AudioNode> {
        Some(match self {
            Built::Filter { output, .. } => output,
            Built::PanVol { volume, .. } => volume,
            Built::Shaper(s) => &s.post,
            Built::Follower { lowpass, .. } => &lowpass.post,
            Built::Effect(e) => &e.output,
            _ => return self.input(),
        })
    }

    /// A param connected to (`a5.gain`).
    fn param(&self, name: &str) -> Option<&AudioParam> {
        match (self, name) {
            (Built::Gain(g), "gain") | (Built::Envelope { gain: g, .. }, "gain") => Some(g.gain()),
            (Built::Oscillator { osc, .. }, "frequency") => Some(osc.frequency()),
            (Built::Oscillator { osc, .. }, "detune") => Some(osc.detune()),
            (Built::Signal(s), "offset") => Some(s.offset()),
            _ => None,
        }
    }
}

/// An analyser as Tone's Analyser makes one: `size` values read, its FFT twice that, the first
/// channel of what feeds it.
fn tone_analyser(ctx: &AudioContext, size: usize) -> AnalyserNode {
    let mut a = ctx.create_analyser();
    a.set_fft_size((size * 2).clamp(32, 32768));
    a.set_channel_count(1);
    a.set_channel_count_mode(ChannelCountMode::Explicit);
    a.set_channel_interpretation(ChannelInterpretation::Discrete);
    a
}

/// `param.value = v` as Tone writes it: what was scheduled cancelled, then set now.
fn write(param: &AudioParam, now: f64, v: f64) {
    if v.is_finite() {
        param.cancel_scheduled_values(now);
        param.set_value_at_time(v as f32, now);
    }
}

/// A node between two fixed Gains, so it can be replaced: a WaveShaper's curve, an IIR filter's
/// coefficients and a buffer source's buffer are each set once.
struct Slot<N: AudioNode> {
    pre: GainNode,
    node: N,
    post: GainNode,
}

impl<N: AudioNode> Slot<N> {
    fn new(ctx: &AudioContext, node: N) -> Self {
        let (pre, post) = (ctx.create_gain(), ctx.create_gain());
        pre.connect(&node);
        node.connect(&post);
        Slot { pre, node, post }
    }

    fn replace(&mut self, node: N) {
        self.pre.connect(&node);
        node.connect(&self.post);
        self.pre.disconnect_dest(&self.node);
        self.node.disconnect();
        self.node = node;
    }

    fn disconnect(&self) {
        self.pre.disconnect();
        self.node.disconnect();
        self.post.disconnect();
    }
}

/// Tone's WaveShaper `setMap`: `length` points of `f` over −1 to 1.
fn map_curve(length: usize, f: impl Fn(f64) -> f64) -> Vec<f32> {
    let last = (length - 1) as f64;
    (0..length).map(|i| f(i as f64 / last * 2.0 - 1.0) as f32).collect()
}

fn shaper(ctx: &AudioContext, curve: Vec<f32>) -> WaveShaperNode {
    let mut s = ctx.create_wave_shaper();
    if curve.len() >= 2 {
        s.set_curve(curve);
    }
    s
}

/// Distortion's curve (Tone's `set distortion`).
fn distortion_curve(amount: f64) -> Vec<f32> {
    let k = amount * 100.0;
    let deg = std::f64::consts::PI / 180.0;
    map_curve(4096, |x| {
        if x.abs() < 0.001 { 0.0 } else { (3.0 + k) * x * 20.0 * deg / (std::f64::consts::PI + k * x.abs()) }
    })
}

/// Tone's OnePoleFilter, a lowpass at `hz`.
fn one_pole(ctx: &AudioContext, hz: f64) -> IIRFilterNode {
    let t = 1.0 / (2.0 * std::f64::consts::PI * hz);
    let a0 = 1.0 / (t * f64::from(ctx.sample_rate()));
    let a0 = if a0.is_finite() && a0 > 0.0 && a0 < 2.0 { a0 } else { 1.0 };
    ctx.create_iir_filter(vec![a0, 0.0], vec![1.0, a0 - 1.0])
}

fn filter_type(v: &Value) -> Option<BiquadFilterType> {
    let Value::Str(s) = v else { return None };
    Some(match s.as_str() {
        "lowpass" => BiquadFilterType::Lowpass,
        "highpass" => BiquadFilterType::Highpass,
        "bandpass" => BiquadFilterType::Bandpass,
        "lowshelf" => BiquadFilterType::Lowshelf,
        "highshelf" => BiquadFilterType::Highshelf,
        "peaking" => BiquadFilterType::Peaking,
        "notch" => BiquadFilterType::Notch,
        "allpass" => BiquadFilterType::Allpass,
        _ => return None,
    })
}

/// A small generator for noise and impulse responses (what they sound like, not which numbers).
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
    }
}

/// Tone's noise buffers: five seconds of two channels, white, pink (Paul Kellet's) or brown.
fn noise_buffer(kind: &str, rate: f32) -> Option<AudioBuffer> {
    let len = 44100 * 5;
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut channels = Vec::new();
    for _ in 0..2 {
        let mut ch = Vec::with_capacity(len);
        match kind {
            "white" => (0..len).for_each(|_| ch.push(rng.next() as f32)),
            "brown" => {
                let mut last = 0.0;
                for _ in 0..len {
                    last = (last + 0.02 * rng.next()) / 1.02;
                    ch.push((last * 3.5) as f32);
                }
            }
            "pink" => {
                let mut b = [0.0f64; 7];
                for _ in 0..len {
                    let w = rng.next();
                    b[0] = 0.99886 * b[0] + w * 0.0555179;
                    b[1] = 0.99332 * b[1] + w * 0.0750759;
                    b[2] = 0.969 * b[2] + w * 0.153852;
                    b[3] = 0.8665 * b[3] + w * 0.3104856;
                    b[4] = 0.55 * b[4] + w * 0.5329522;
                    b[5] = -0.7616 * b[5] - w * 0.016898;
                    ch.push(((b.iter().sum::<f64>() + w * 0.5362) * 0.11) as f32);
                    b[6] = w * 0.115926;
                }
            }
            _ => return None,
        }
        channels.push(ch);
    }
    Some(AudioBuffer::from(channels, rate))
}

/// Reverb's impulse response (Tone's `generate`): noise silent until the pre-delay, then
/// approaching 0 over the decay as `exponentialApproachValueAtTime` does.
fn reverb_buffer(decay: f64, pre_delay: f64, rate: f32) -> Option<AudioBuffer> {
    let (decay, pre_delay) = (decay.max(0.001), pre_delay.max(0.0));
    if !(decay + pre_delay).is_finite() {
        return None;
    }
    let len = (((decay + pre_delay) * f64::from(rate)).ceil() as usize).max(1);
    let tc = latch_value::math::log(decay + 1.0) / latch_value::math::log(200.0);
    let hold = pre_delay + decay * 0.9;
    let held = latch_value::math::exp(-(decay * 0.9) / tc);
    let mut rng = Rng(0x2545_F491_4F6C_DD1D);
    let channels = (0..2)
        .map(|_| {
            (0..len)
                .map(|i| {
                    let t = i as f64 / f64::from(rate);
                    let env = if t < pre_delay {
                        0.0
                    } else if t < hold {
                        latch_value::math::exp(-(t - pre_delay) / tc)
                    } else {
                        held * (1.0 - (t - hold) / (decay * 0.1)).max(0.0)
                    };
                    (rng.next() * env) as f32
                })
                .collect()
        })
        .collect();
    Some(AudioBuffer::from(channels, rate))
}

/// The bits a BitCrusher worklet quantises to, shared with its processor (an f64's bits).
type Bits = std::sync::Arc<std::sync::atomic::AtomicU64>;

/// Tone's bit-crusher worklet: each sample to the nearest step of 0.5^(bits − 1), bits held to
/// 1–16 as its param is.
struct Crusher(Bits);

impl web_audio_api::worklet::AudioWorkletProcessor for Crusher {
    type ProcessorOptions = Bits;

    fn constructor(bits: Bits) -> Self {
        Crusher(bits)
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: web_audio_api::worklet::AudioParamValues<'b>,
        _scope: &'b web_audio_api::worklet::AudioWorkletGlobalScope,
    ) -> bool {
        let bits = f64::from_bits(self.0.load(std::sync::atomic::Ordering::Relaxed));
        let bits = if bits.is_nan() { 12.0 } else { bits.clamp(1.0, 16.0) };
        let step = latch_value::math::pow(0.5, bits - 1.0);
        if let (Some(input), Some(output)) = (inputs.first(), outputs.first_mut()) {
            for (out, inp) in output.iter_mut().zip(input.iter()) {
                for (o, &x) in out.iter_mut().zip(inp.iter()) {
                    *o = (step * (f64::from(x) / step + 0.5).floor()) as f32;
                }
            }
        }
        true
    }
}

struct Player {
    buffer: Option<AudioBuffer>,
    source: Option<AudioBufferSourceNode>,
    volume: GainNode,
    loops: bool,
    loop_start: f64,
    loop_end: f64,
    rate: f64,
    reversed: bool,
}

impl Player {
    /// Tone's `restart`: the source playing stopped, a new one started at `offset` (from the
    /// loop's start when looping, as ToneBufferSource wraps it).
    fn start(&mut self, ctx: &AudioContext, offset: Option<f64>) {
        self.stop();
        let Some(b) = &self.buffer else { return };
        let mut s = ctx.create_buffer_source();
        s.set_buffer(b.clone());
        self.configure(&mut s);
        if self.rate.is_finite() {
            s.playback_rate().set_value(self.rate as f32);
        }
        s.connect(&self.volume);
        let mut offset = offset.map_or(0.0, seconds);
        let end = if self.loop_end > 0.0 { self.loop_end } else { b.duration() };
        if self.loops && offset > end && end > self.loop_start {
            offset = self.loop_start + (offset - self.loop_start) % (end - self.loop_start);
        }
        s.start_at_with_offset(ctx.current_time(), offset);
        self.source = Some(s);
    }

    fn configure(&self, s: &mut AudioBufferSourceNode) {
        s.set_loop(self.loops);
        s.set_loop_start(seconds(self.loop_start));
        s.set_loop_end(seconds(self.loop_end));
    }

    fn stop(&mut self) {
        if let Some(mut s) = self.source.take() {
            s.stop();
            s.disconnect();
        }
    }

    /// `player.buffer = b`: `{ data, stride, count, sampleRate }`, the channels one after another.
    fn set_buffer(&mut self, v: &Value) {
        let data = numbers(get(v, "data"));
        let stride = get(v, "stride").map_or(0.0, to_number);
        let rate = get(v, "sampleRate").map_or(0.0, to_number);
        if !(stride >= 1.0 && (3000.0..=768_000.0).contains(&rate)) {
            self.buffer = None;
            return;
        }
        let channels: Vec<Vec<f32>> = data.chunks(stride as usize).map(<[f32]>::to_vec).collect();
        self.buffer = (!channels.is_empty()).then(|| AudioBuffer::from(channels, rate as f32));
    }

    /// `player.reverse = r`: Tone flips its buffer in place when it changes.
    fn set_reverse(&mut self, reverse: bool) {
        if self.reversed == reverse {
            return;
        }
        self.reversed = reverse;
        if let Some(b) = &self.buffer {
            let channels =
                (0..b.number_of_channels()).map(|c| b.get_channel_data(c).iter().rev().copied().collect()).collect();
            self.buffer = Some(AudioBuffer::from(channels, b.sample_rate()));
        }
    }
}

/// What a worklet's processor posted back, for the main thread to take: a tap's blocks (left,
/// right), or the messages others post.
type Posted = Arc<Mutex<PostedQueue>>;

#[derive(Default)]
struct PostedQueue {
    blocks: std::collections::VecDeque<(Vec<f32>, Vec<f32>)>,
    messages: Vec<Value>,
}

/// The most of a tap's blocks kept for a node that doesn't take them (the node keeps four seconds).
const MAX_POSTED_BLOCKS: usize = 512;

/// Which of LATCH's processors a worklet runs, with its state.
enum Processor {
    /// services/audio/tap.ts: blocks of 1024 frames while something feeds it.
    Tap { l: Vec<f32>, r: Vec<f32>, on: bool },
    /// services/capture/pcmCapture.ts: blocks of 4096, silence counted, the rest flushed on stop.
    Pcm { l: Vec<f32>, r: Vec<f32>, on: bool },
    /// services/audio/looper.ts.
    Looper(Box<Looper>),
    /// services/audio/audioCode.ts: the user's code, P1–P4 (k-rate, set from the main thread).
    Code { script: Box<dyn latch_core::net::AudioScript>, params: Params, dead: bool },
}

/// Audio Code's P1–P4, an f32's bits each.
type Params = Arc<[std::sync::atomic::AtomicU32; 4]>;

fn post_error(posted: &Posted, error: Option<String>) {
    let mut m = latch_value::Map::new();
    m.insert("error".into(), error.map_or(Value::Null, Value::Str));
    posted.lock().unwrap_or_else(|e| e.into_inner()).messages.push(Value::Object(Arc::new(m)));
}

struct Looper {
    max: usize,
    l: Vec<f32>,
    r: Vec<f32>,
    len: usize,
    pos: usize,
    mode: &'static str,
    tick: u64,
    dead: bool,
}

impl Looper {
    fn report(&self) -> Value {
        let mut m = latch_value::Map::new();
        m.insert("mode".into(), Value::from(self.mode));
        m.insert("len".into(), Value::Num(self.len as f64));
        m.insert("pos".into(), Value::Num(self.pos as f64));
        Value::Object(Arc::new(m))
    }

    fn close(&mut self, bar: f64) {
        let mut len = self.pos as f64;
        if bar > 0.0 {
            len = (self.max as f64).min(bar.max((len / bar).round() * bar));
        }
        self.len = (len as usize).max(1);
        self.pos = 0;
        self.mode = "playing";
    }

    /// `command(m)`: whether to report.
    fn command(&mut self, m: &Value) -> bool {
        let cmd = match get(m, "cmd") {
            Some(Value::Str(c)) => c.as_str(),
            _ => "",
        };
        match cmd {
            "dispose" => {
                self.dead = true;
                self.l = Vec::new();
                self.r = Vec::new();
                return false;
            }
            "record" => {
                self.l.fill(0.0);
                self.r.fill(0.0);
                (self.len, self.pos, self.mode) = (0, 0, "recording");
            }
            "close" if self.mode == "recording" => {
                let bar = get(m, "barFrames").map_or(0.0, to_number);
                self.close(if bar.is_nan() { 0.0 } else { bar });
            }
            "overdub" if self.len > 0 => self.mode = "overdubbing",
            "play" if self.len > 0 => {
                if self.mode == "stopped" {
                    self.pos = 0;
                }
                self.mode = "playing";
            }
            "stop" if self.len > 0 => self.mode = "stopped",
            "clear" => {
                self.l.fill(0.0);
                self.r.fill(0.0);
                (self.len, self.pos, self.mode) = (0, 0, "empty");
            }
            _ => {}
        }
        true
    }
}

struct LatchWorklet {
    processor: Processor,
    posted: Posted,
    fed: Arc<AtomicBool>,
}

impl web_audio_api::worklet::AudioWorkletProcessor for LatchWorklet {
    type ProcessorOptions = Option<(Processor, Posted, Arc<AtomicBool>)>;

    fn constructor(opts: Self::ProcessorOptions) -> Self {
        let (processor, posted, fed) = opts.expect("a worklet is made with its processor");
        LatchWorklet { processor, posted, fed }
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: web_audio_api::worklet::AudioParamValues<'b>,
        scope: &'b web_audio_api::worklet::AudioWorkletGlobalScope,
    ) -> bool {
        // Chrome gives a worklet no input channels when nothing is connected to it.
        let input: &[&[f32]] =
            if self.fed.load(Ordering::Relaxed) { inputs.first().copied().unwrap_or(&[]) } else { &[] };
        let (il, ir) = (input.first().copied(), input.get(1).or(input.first()).copied());
        match &mut self.processor {
            Processor::Tap { l, r, on } => {
                if !*on {
                    return false;
                }
                if let (Some(il), Some(ir)) = (il, ir) {
                    for (a, b) in il.iter().zip(ir) {
                        l.push(*a);
                        r.push(*b);
                        if l.len() == 1024 {
                            let mut q = self.posted.lock().unwrap_or_else(|e| e.into_inner());
                            q.blocks.push_back((std::mem::take(l), std::mem::take(r)));
                            while q.blocks.len() > MAX_POSTED_BLOCKS {
                                q.blocks.pop_front();
                            }
                        }
                    }
                }
            }
            Processor::Pcm { l, r, on } => {
                if !*on {
                    return false;
                }
                for i in 0..il.map_or(128, <[f32]>::len) {
                    l.push(il.map_or(0.0, |c| c[i]));
                    r.push(ir.map_or(0.0, |c| c[i]));
                    if l.len() == 4096 {
                        let block = Value::Array(Arc::new(vec![
                            Value::F32(Arc::new(std::mem::take(l))),
                            Value::F32(Arc::new(std::mem::take(r))),
                        ]));
                        self.posted.lock().unwrap_or_else(|e| e.into_inner()).messages.push(block);
                    }
                }
            }
            Processor::Code { script, params, dead } => {
                if *dead {
                    return false;
                }
                let Some(out) = outputs.first_mut() else { return true };
                let silent = [0.0f32; 128];
                let left = il.unwrap_or(&silent);
                let right = ir.unwrap_or(left);
                let (mut ol, mut or) = ([0.0f32; 128], [0.0f32; 128]);
                let p = |i: usize| f32::from_bits(params[i].load(Ordering::Relaxed));
                let block = latch_core::net::AudioBlock {
                    input: [left, right],
                    output: [&mut ol, &mut or],
                    params: [p(0), p(1), p(2), p(3)],
                    sample_rate: scope.sample_rate,
                    time: scope.current_time,
                    frame: scope.current_frame,
                };
                if let Err(e) = script.process(block) {
                    post_error(&self.posted, Some(e));
                    ol.fill(0.0);
                    or.fill(0.0);
                }
                for (j, ch) in out.iter_mut().enumerate() {
                    let src = if j == 0 { &ol } else { &or };
                    for (o, s) in ch.iter_mut().zip(src) {
                        *o = *s;
                    }
                }
            }
            Processor::Looper(lp) => {
                if lp.dead {
                    return false;
                }
                let Some(out) = outputs.first_mut() else { return true };
                for i in 0..out.first().map_or(0, |c| c.len()) {
                    let (a, b) = (il.map_or(0.0, |c| c[i]), ir.map_or(0.0, |c| c[i]));
                    let (mut ol, mut or) = (0.0, 0.0);
                    if lp.mode == "recording" {
                        lp.l[lp.pos] = a;
                        lp.r[lp.pos] = b;
                        lp.pos += 1;
                        if lp.pos >= lp.max {
                            lp.close(0.0);
                            let report = lp.report();
                            self.posted.lock().unwrap_or_else(|e| e.into_inner()).messages.push(report);
                        }
                    } else if (lp.mode == "playing" || lp.mode == "overdubbing") && lp.len > 0 {
                        (ol, or) = (lp.l[lp.pos], lp.r[lp.pos]);
                        if lp.mode == "overdubbing" {
                            lp.l[lp.pos] += a;
                            lp.r[lp.pos] += b;
                        }
                        lp.pos += 1;
                        if lp.pos >= lp.len {
                            lp.pos = 0;
                        }
                    }
                    out[0][i] = ol;
                    if let Some(ch) = out.get_mut(1) {
                        ch[i] = or;
                    }
                }
                // A position report about ten times a second.
                lp.tick += 1;
                if lp.tick.is_multiple_of(32) {
                    let report = lp.report();
                    self.posted.lock().unwrap_or_else(|e| e.into_inner()).messages.push(report);
                }
            }
        }
        true
    }

    fn onmessage(&mut self, msg: &mut dyn std::any::Any) {
        let Some(m) = msg.downcast_ref::<Value>() else { return };
        let stop = matches!(m, Value::Str(s) if s == "stop");
        match &mut self.processor {
            Processor::Tap { on, .. } if stop => *on = false,
            Processor::Pcm { l, r, on } if stop => {
                if !l.is_empty() {
                    let block = Value::Array(Arc::new(vec![
                        Value::F32(Arc::new(std::mem::take(l))),
                        Value::F32(Arc::new(std::mem::take(r))),
                    ]));
                    self.posted.lock().unwrap_or_else(|e| e.into_inner()).messages.push(block);
                }
                *on = false;
            }
            Processor::Code { script, dead, .. } => {
                if get(m, "dispose").is_some_and(Value::truthy) {
                    *dead = true;
                } else {
                    let code = match get(m, "code") {
                        Some(Value::Str(c)) => c.as_str(),
                        _ => "",
                    };
                    if let Some(answer) = script.compile(code) {
                        post_error(&self.posted, answer.err());
                    }
                }
            }
            Processor::Looper(lp) => {
                let report = lp.command(m).then(|| lp.report());
                self.posted.lock().unwrap_or_else(|e| e.into_inner()).messages.extend(report);
            }
            _ => {}
        }
    }
}

/// What sits between an effect's send and return.
enum Inner {
    /// FeedbackDelay: a delay, its return fed back to its send.
    Delay {
        delay: DelayNode,
        feedback: GainNode,
    },
    Distortion(Slot<WaveShaperNode>),
    Crusher {
        node: web_audio_api::worklet::AudioWorkletNode,
        bits: Bits,
    },
    Reverb {
        convolver: ConvolverNode,
        decay: f64,
        pre_delay: f64,
    },
}

/// Tone's Effect: the input to the output dry, and through the effect wet, faded by CrossFade's
/// equal-power curve.
struct Effect {
    input: GainNode,
    dry: GainNode,
    send: GainNode,
    ret: GainNode,
    wet: GainNode,
    output: GainNode,
    inner: Inner,
}

impl Effect {
    fn new(ctx: &AudioContext, wet: f64, inner: Inner) -> Effect {
        let g = || ctx.create_gain();
        let e = Effect { input: g(), dry: g(), send: g(), ret: g(), wet: g(), output: g(), inner };
        e.input.connect(&e.dry);
        e.input.connect(&e.send);
        e.dry.connect(&e.output);
        e.ret.connect(&e.wet);
        e.wet.connect(&e.output);
        match &e.inner {
            Inner::Delay { delay, feedback } => {
                e.send.connect(delay);
                delay.connect(&e.ret);
                e.ret.connect(feedback);
                feedback.connect(&e.send);
            }
            Inner::Distortion(s) => {
                e.send.connect(&s.pre);
                s.post.connect(&e.ret);
            }
            Inner::Crusher { node, .. } => {
                e.send.connect(node);
                node.connect(&e.ret);
            }
            Inner::Reverb { convolver, .. } => {
                e.send.connect(convolver);
                convolver.connect(&e.ret);
            }
        }
        e.set_wet(0.0, wet);
        e
    }

    fn set_wet(&self, now: f64, fade: f64) {
        if !fade.is_finite() {
            return;
        }
        let x = fade.clamp(0.0, 1.0) * std::f64::consts::FRAC_PI_2;
        write(self.dry.gain(), now, latch_value::math::cos(x));
        write(self.wet.gain(), now, latch_value::math::sin(x));
    }

    fn disconnect(&self) {
        for g in [&self.input, &self.dry, &self.send, &self.ret, &self.wet, &self.output] {
            g.disconnect();
        }
        match &self.inner {
            Inner::Delay { delay, feedback } => {
                delay.disconnect();
                feedback.disconnect();
            }
            Inner::Distortion(s) => s.disconnect(),
            Inner::Crusher { node, .. } => node.disconnect(),
            Inner::Reverb { convolver, .. } => convolver.disconnect(),
        }
    }
}

/// Tone's `exponentialApproachValueAtTime`.
fn approach(param: &AudioParam, value: f64, time: f64, ramp: f64) {
    let tc = latch_value::math::log(ramp + 1.0) / latch_value::math::log(200.0);
    if !(tc > 0.0 && tc.is_finite()) {
        param.set_value_at_time(value as f32, time);
        return;
    }
    param.set_target_at_time(value as f32, time, tc);
    param.cancel_and_hold_at_time(time + ramp * 0.9);
    param.linear_ramp_to_value_at_time(value as f32, time + ramp);
}

/// A time Tone reads as seconds: non-finite or negative as 0.
fn seconds(v: f64) -> f64 {
    if v.is_finite() { v.max(0.0) } else { 0.0 }
}

fn oscillator_type(v: &Value) -> Option<OscillatorType> {
    match v {
        Value::Str(s) => match s.as_str() {
            "sine" => Some(OscillatorType::Sine),
            "square" => Some(OscillatorType::Square),
            "sawtooth" => Some(OscillatorType::Sawtooth),
            "triangle" => Some(OscillatorType::Triangle),
            _ => None,
        },
        _ => None,
    }
}

/// The direct inputs and outputs bellows' worklet is made with (`numberOfInputs` 16,
/// `numberOfOutputs` 17: the master, then the direct outputs), each output stereo.
const KERNEL_IO: usize = 16;

/// bellows' kernel as `bellows-kernel` runs it: the kernel's frame locked to the context's before
/// each block, the master on output 0, the direct inputs and outputs past it, each message posted
/// applied as it arrives.
struct KernelProcessor {
    kernel: Option<latch_audio::kernel::Kernel>,
    master: (Vec<f32>, Vec<f32>),
    inputs: Vec<Vec<Vec<f32>>>,
    outputs: Vec<Vec<Vec<f32>>>,
}

impl web_audio_api::worklet::AudioWorkletProcessor for KernelProcessor {
    type ProcessorOptions = Option<latch_audio::kernel::Kernel>;

    fn constructor(kernel: Self::ProcessorOptions) -> Self {
        KernelProcessor {
            kernel,
            master: (vec![0.0; 128], vec![0.0; 128]),
            inputs: vec![vec![vec![0.0; 128]; 2]; KERNEL_IO],
            outputs: vec![vec![vec![0.0; 128]; 2]; KERNEL_IO],
        }
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: web_audio_api::worklet::AudioParamValues<'b>,
        scope: &'b web_audio_api::worklet::AudioWorkletGlobalScope,
    ) -> bool {
        let Some(k) = self.kernel.as_mut() else { return true };
        k.set_frame(scope.current_frame as f64);
        for (mine, given) in self.inputs.iter_mut().zip(inputs) {
            mine.resize(given.len(), vec![0.0; 128]);
            for (ch, src) in mine.iter_mut().zip(given.iter()) {
                ch.copy_from_slice(src);
            }
        }
        let io = latch_audio::kernel::Io { inputs: &self.inputs, outputs: &mut self.outputs };
        k.process(&mut self.master.0, &mut self.master.1, Some(io));
        if let Some(out) = outputs.first_mut() {
            let (l, r) = (&self.master.0, &self.master.1);
            for (j, ch) in out.iter_mut().enumerate() {
                ch.copy_from_slice(if j == 0 { l } else { r });
            }
        }
        for (out, mine) in outputs.iter_mut().skip(1).zip(&self.outputs) {
            for (ch, src) in out.iter_mut().zip(mine) {
                ch.copy_from_slice(src);
            }
        }
        true
    }

    fn onmessage(&mut self, msg: &mut dyn std::any::Any) {
        if let (Some(k), Some(m)) = (self.kernel.as_mut(), msg.downcast_mut::<latch_audio::message::Message>()) {
            // As the worklet does, a message the kernel refuses is reported, not thrown: nothing
            // here listens for the report.
            let _ = k.apply(m);
        }
    }
}

#[derive(Default)]
pub(crate) struct Audio {
    /// Made with the first node, as Tone's context starts with the first sound.
    ctx: Option<AudioContext>,
    nodes: HashMap<String, Built>,
    made: u64,
    /// Where what the master played is written as the run ends, and what it played so far (left
    /// and right interleaved) with the rate.
    wav: Option<std::path::PathBuf>,
    played: Arc<Mutex<(Vec<f32>, f32)>>,
    /// The capture between the master and the speakers.
    capture: Option<web_audio_api::worklet::AudioWorkletNode>,
    /// Each decode's answer, until it's taken.
    decodes: Vec<Option<Result<latch_core::net::DecodedAudio, String>>>,
    /// What feeds each node (its audio input, not a param), for the worklets that care.
    feeders: HashMap<String, std::collections::HashSet<String>>,
    /// Audio Code's engine, from the host.
    pub(crate) scripts: Option<latch_core::net::AudioScripts>,
    /// The microphone's node (`microphoneSource`), opened or refused, and whether it's open.
    mic: Option<(String, bool)>,
    /// The service's capture contexts, by number: the worklet listening, and the chunks it heard.
    captures: HashMap<u64, (Option<web_audio_api::worklet::AudioWorkletNode>, Chunks)>,
    captures_made: u64,
    /// The takes' feeds, each with whether its take has let go of it.
    feeds: Vec<(web_audio_api::worklet::AudioWorkletNode, Arc<AtomicBool>)>,
}

/// What a capture heard, in 2048-frame chunks, until taken.
type Chunks = Arc<Mutex<Vec<Vec<f32>>>>;

/// The script processor's buffer (`createScriptProcessor(2048, 1, 1)`).
const CAPTURE_CHUNK: usize = 2048;

/// A capture context's script processor: one channel (its input mixed down, as a processor of one
/// input channel mixes), handed on in chunks of 2048.
struct Chunker {
    chunks: Chunks,
    now: Vec<f32>,
}

impl web_audio_api::worklet::AudioWorkletProcessor for Chunker {
    type ProcessorOptions = Chunks;

    fn constructor(chunks: Self::ProcessorOptions) -> Self {
        Chunker { chunks, now: Vec::with_capacity(CAPTURE_CHUNK) }
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        _outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: web_audio_api::worklet::AudioParamValues<'b>,
        _scope: &'b web_audio_api::worklet::AudioWorkletGlobalScope,
    ) -> bool {
        let input = inputs.first().and_then(|c| c.first()).copied();
        for i in 0..input.map_or(128, <[f32]>::len) {
            self.now.push(input.map_or(0.0, |c| c[i]));
            if self.now.len() == CAPTURE_CHUNK {
                let chunk = std::mem::replace(&mut self.now, Vec::with_capacity(CAPTURE_CHUNK));
                let mut chunks = self.chunks.lock().unwrap_or_else(|e| e.into_inner());
                chunks.push(chunk);
                // Nobody took them for a while: keep the last ten seconds or so.
                let excess = chunks.len().saturating_sub(256);
                chunks.drain(..excess);
            }
        }
        true
    }
}

/// A video's sound in the graph (`createMediaElementSource`, [`Audio::element_source`]): the
/// latest run's blocks played while the video plays, at its level; held while it's paused, and
/// silence while none have come.
struct ElementSource {
    sound: latch_core::host::VideoSound,
    run: u64,
    queued: std::collections::VecDeque<f32>,
    ended: bool,
}

impl web_audio_api::worklet::AudioWorkletProcessor for ElementSource {
    type ProcessorOptions = Option<latch_core::host::VideoSound>;

    fn constructor(sound: Self::ProcessorOptions) -> Self {
        let sound = sound.expect("a source is made with its sound");
        ElementSource { sound, run: 0, queued: std::collections::VecDeque::new(), ended: false }
    }

    fn process<'a, 'b>(
        &mut self,
        _inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: web_audio_api::worklet::AudioParamValues<'b>,
        _scope: &'b web_audio_api::worklet::AudioWorkletGlobalScope,
    ) -> bool {
        let state = &self.sound.state;
        // A seek: what's queued is from before it.
        let latest = state.run.load(Ordering::Relaxed);
        if latest != self.run {
            self.queued.clear();
            self.run = latest;
        }
        let Some(out) = outputs.first_mut() else { return true };
        let frames = out.first().map_or(128, |c| c.len());
        let playing = state.playing.load(Ordering::Relaxed);
        if playing {
            while self.queued.len() < frames * 2 && !self.ended {
                match self.sound.blocks.try_recv() {
                    Ok((r, b)) if r >= self.run => {
                        if r > self.run {
                            self.queued.clear();
                            self.run = r;
                        }
                        self.queued.extend(b);
                    }
                    Ok(_) => {}
                    Err(std::sync::mpsc::TryRecvError::Empty) => break,
                    // The video's gone.
                    Err(std::sync::mpsc::TryRecvError::Disconnected) => self.ended = true,
                }
            }
        }
        let level = f32::from_bits(state.level.load(Ordering::Relaxed));
        for i in 0..frames {
            let (l, r) = if playing {
                (self.queued.pop_front().unwrap_or(0.0), self.queued.pop_front().unwrap_or(0.0))
            } else {
                (0.0, 0.0)
            };
            for (j, ch) in out.iter_mut().enumerate() {
                ch[i] = if j == 0 { l * level } else { r * level };
            }
        }
        !(self.ended && self.queued.is_empty())
    }
}

/// Frames in each of a feed's blocks.
const FEED_BLOCK: usize = 1024;

/// A take's sound read off the graph ([`Audio::feed`]): its input (two channels), interleaved,
/// sent in blocks to the recorder. The channel is unbounded, so nothing is lost when the
/// recorder's thread is late, as the library's own `MediaStreamDestination` (one block deep)
/// would lose it. It plays nothing.
struct Feeder {
    send: std::sync::mpsc::Sender<Vec<f32>>,
    block: Vec<f32>,
    gone: Arc<AtomicBool>,
}

impl web_audio_api::worklet::AudioWorkletProcessor for Feeder {
    type ProcessorOptions = Option<(std::sync::mpsc::Sender<Vec<f32>>, Arc<AtomicBool>)>;

    fn constructor(opts: Self::ProcessorOptions) -> Self {
        let (send, gone) = opts.expect("a feed is made with its channel");
        Feeder { send, block: Vec::with_capacity(FEED_BLOCK * 2), gone }
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        _outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: web_audio_api::worklet::AudioParamValues<'b>,
        _scope: &'b web_audio_api::worklet::AudioWorkletGlobalScope,
    ) -> bool {
        if self.gone.load(Ordering::Relaxed) {
            return false;
        }
        let input = inputs.first().copied().unwrap_or(&[]);
        let (l, r) = (input.first().copied(), input.get(1).or(input.first()).copied());
        for i in 0..l.map_or(128, <[f32]>::len) {
            self.block.push(l.map_or(0.0, |c| c[i]));
            self.block.push(r.map_or(0.0, |c| c[i]));
        }
        if self.block.len() >= FEED_BLOCK * 2 {
            let block = std::mem::replace(&mut self.block, Vec::with_capacity(FEED_BLOCK * 2));
            if self.send.send(block).is_err() {
                // The take is over.
                self.gone.store(true, Ordering::Relaxed);
                return false;
            }
        }
        true
    }
}

/// What passes through it kept, left and right interleaved (`--wav`). It sits between the master
/// and the destination, so the renderer always pulls it.
struct Capture {
    played: Arc<Mutex<(Vec<f32>, f32)>>,
}

impl web_audio_api::worklet::AudioWorkletProcessor for Capture {
    type ProcessorOptions = Arc<Mutex<(Vec<f32>, f32)>>;

    fn constructor(played: Self::ProcessorOptions) -> Self {
        Capture { played }
    }

    fn process<'a, 'b>(
        &mut self,
        inputs: &'b [&'a [&'a [f32]]],
        outputs: &'b mut [&'a mut [&'a mut [f32]]],
        _params: web_audio_api::worklet::AudioParamValues<'b>,
        scope: &'b web_audio_api::worklet::AudioWorkletGlobalScope,
    ) -> bool {
        let input = inputs[0];
        for (out, inp) in outputs[0].iter_mut().zip(input.iter()) {
            out.copy_from_slice(inp);
        }
        let mut p = self.played.lock().unwrap_or_else(|e| e.into_inner());
        p.1 = scope.sample_rate;
        match input.len() {
            0 => p.0.extend(std::iter::repeat_n(0.0, 2 * 128)),
            1 => input[0].iter().for_each(|&s| p.0.extend([s, s])),
            _ => input[0].iter().zip(input[1]).for_each(|(&l, &r)| p.0.extend([l, r])),
        }
        true
    }
}

impl Drop for Audio {
    fn drop(&mut self) {
        let Some(path) = self.wav.take() else { return };
        if let Some(ctx) = self.ctx.take() {
            ctx.close_sync();
        }
        self.capture = None;
        let played = self.played.lock().unwrap_or_else(|e| e.into_inner());
        if let Err(e) = write_wav(&path, &played.0, played.1) {
            eprintln!("latch: --wav {}: {e}", path.display());
        }
    }
}

/// A 32-bit float WAV, two channels.
fn write_wav(path: &std::path::Path, samples: &[f32], rate: f32) -> std::io::Result<()> {
    let rate = rate as u32;
    let data = (samples.len() * 4) as u32;
    let mut out = Vec::with_capacity(44 + samples.len() * 4);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&3u16.to_le_bytes()); // IEEE float
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 8).to_le_bytes());
    out.extend_from_slice(&8u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    std::fs::write(path, out)
}

impl Audio {
    /// What the master plays is written to `path` as the run ends, and nothing plays aloud.
    pub(crate) fn record_to(&mut self, path: Option<std::path::PathBuf>) {
        self.wav = path;
    }

    /// The context, the master and the speakers, made on first use.
    fn context(&mut self) -> Option<&AudioContext> {
        if self.ctx.is_none() {
            let mut opts = AudioContextOptions::default();
            if self.wav.is_some() {
                opts.sink_id = "none".into();
            }
            let ctx = std::panic::catch_unwind(|| AudioContext::new(opts)).ok()?;
            let master = ctx.create_gain();
            master.gain().set_value(MASTER_VOLUME);
            if self.wav.is_some() {
                let opts = web_audio_api::worklet::AudioWorkletNodeOptions {
                    processor_options: Arc::clone(&self.played),
                    ..Default::default()
                };
                let capture = web_audio_api::worklet::AudioWorkletNode::new::<Capture>(&ctx, opts);
                master.connect(&capture);
                capture.connect(&ctx.destination());
                self.capture = Some(capture);
            } else {
                master.connect(&ctx.destination());
            }
            self.nodes.insert("master".into(), Built::Gain(master));
            self.nodes.insert("destination".into(), Built::Destination);
            self.ctx = Some(ctx);
        }
        self.ctx.as_ref()
    }

    pub(crate) fn time(&self) -> f64 {
        self.ctx.as_ref().map_or(0.0, |c| c.current_time())
    }

    pub(crate) fn sample_rate(&self) -> f64 {
        self.ctx.as_ref().map_or(48000.0, |c| f64::from(c.sample_rate()))
    }

    pub(crate) fn new_node(&mut self, kind: &str, arg: &Value) -> String {
        let kernel_lives = self.nodes.values().any(|n| matches!(n, Built::Kernel { .. }));
        let scripts = self.scripts.clone();
        let Some(ctx) = self.context() else { return String::new() };
        let built = match kind {
            "Gain" | "gain" => {
                let g = ctx.create_gain();
                g.gain().set_value(get_number(arg).unwrap_or(1.0) as f32);
                Built::Gain(g)
            }
            "Signal" => {
                let mut s = ctx.create_constant_source();
                s.offset().set_value(get_number(arg).unwrap_or(0.0) as f32);
                s.start();
                Built::Signal(s)
            }
            "Oscillator" => {
                let mut osc = ctx.create_oscillator();
                if let Some(hz) = get(arg, "frequency").and_then(frequency) {
                    osc.frequency().set_value(hz as f32);
                }
                if let Some(t) = get(arg, "type").and_then(oscillator_type) {
                    osc.set_type(t);
                }
                let volume = ctx.create_gain();
                let db = get(arg, "volume").map_or(0.0, to_number);
                volume.gain().set_value(db_to_gain(db) as f32);
                osc.connect(&volume);
                Built::Oscillator { osc, volume }
            }
            "PeriodicWave" => {
                let real = numbers(get(arg, "real"));
                let imag = numbers(get(arg, "imag"));
                let opts = PeriodicWaveOptions { real: Some(real), imag: Some(imag), disable_normalization: false };
                match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| ctx.create_periodic_wave(opts))) {
                    Ok(w) => Built::Wave(w),
                    Err(_) => Built::Silent(ctx.create_gain()),
                }
            }
            "analyser" => Built::Analyser(ctx.create_analyser()),
            "kernel" => {
                // One kernel at a time, as the module allows: a second is never made while one lives.
                if kernel_lives {
                    Built::Silent(ctx.create_gain())
                } else {
                    let rate = f64::from(ctx.sample_rate());
                    let opts = web_audio_api::worklet::AudioWorkletNodeOptions {
                        number_of_inputs: KERNEL_IO,
                        number_of_outputs: KERNEL_IO + 1,
                        output_channel_count: vec![2; KERNEL_IO + 1],
                        processor_options: latch_audio::kernel::Kernel::new(rate, 128).ok(),
                        ..Default::default()
                    };
                    let node = web_audio_api::worklet::AudioWorkletNode::new::<KernelProcessor>(ctx, opts);
                    let inputs = (0..KERNEL_IO)
                        .map(|k| {
                            let d = ctx.create_delay(1.0);
                            d.connect_from_output_to_input(&node, 0, k);
                            d
                        })
                        .collect();
                    Built::Kernel { node, inputs }
                }
            }
            "Meter" => Built::Meter {
                analyser: tone_analyser(ctx, 256),
                smoothing: get(arg, "smoothing").map_or(0.8, to_number),
                normal: get(arg, "normalRange").is_some_and(Value::truthy),
                rms: 0.0,
            },
            "FFT" => {
                let size = get_number(arg).or_else(|| get(arg, "size").map(to_number)).unwrap_or(1024.0);
                let mut analyser = tone_analyser(ctx, size as usize);
                analyser.set_smoothing_time_constant(0.8);
                Built::Fft { analyser, normal: get(arg, "normalRange").is_some_and(Value::truthy) }
            }
            "Waveform" => {
                let size = get_number(arg).or_else(|| get(arg, "size").map(to_number)).unwrap_or(1024.0);
                Built::Waveform(tone_analyser(ctx, size as usize))
            }
            "Filter" => {
                let (input, output) = (ctx.create_gain(), ctx.create_gain());
                let mut filter = ctx.create_biquad_filter();
                filter.set_type(get(arg, "type").and_then(filter_type).unwrap_or(BiquadFilterType::Lowpass));
                filter.frequency().set_value(get(arg, "frequency").and_then(frequency).unwrap_or(350.0) as f32);
                filter.q().set_value(get(arg, "Q").map_or(1.0, to_number) as f32);
                filter.gain().set_value(get(arg, "gain").map_or(0.0, to_number) as f32);
                input.connect(&filter);
                filter.connect(&output);
                Built::Filter { input, filter, output }
            }
            "PanVol" => {
                let (p, v) = match arg {
                    Value::Array(a) => (a.first().map_or(0.0, to_number), a.get(1).map_or(0.0, to_number)),
                    _ => (get(arg, "pan").map_or(0.0, to_number), get(arg, "volume").map_or(0.0, to_number)),
                };
                let pan = ctx.create_stereo_panner();
                pan.pan().set_value(p as f32);
                let volume = ctx.create_gain();
                volume.gain().set_value(db_to_gain(v) as f32);
                pan.connect(&volume);
                Built::PanVol { pan, volume }
            }
            "Panner3D" => {
                let mut p = ctx.create_panner();
                p.set_panning_model(match get(arg, "panningModel") {
                    Some(Value::Str(s)) if s == "equalpower" => PanningModelType::EqualPower,
                    _ => PanningModelType::HRTF,
                });
                p.set_distance_model(match get(arg, "distanceModel") {
                    Some(Value::Str(s)) if s == "linear" => DistanceModelType::Linear,
                    Some(Value::Str(s)) if s == "exponential" => DistanceModelType::Exponential,
                    _ => DistanceModelType::Inverse,
                });
                Built::Panner(p)
            }
            "WaveShaper" => {
                let curve = match arg {
                    Value::Array(_) | Value::F32(_) => numbers(Some(arg)),
                    _ => numbers(get(arg, "curve")),
                };
                Built::Shaper(Slot::new(ctx, shaper(ctx, curve)))
            }
            "Follower" => {
                let smoothing = get_number(arg).or_else(|| get(arg, "smoothing").map(to_number)).unwrap_or(0.05);
                let abs = shaper(ctx, map_curve(1024, |x| if x.abs() < 0.001 { 0.0 } else { x.abs() }));
                let lowpass = Slot::new(ctx, one_pole(ctx, 1.0 / smoothing));
                abs.connect(&lowpass.pre);
                Built::Follower { abs, lowpass }
            }
            "AmplitudeEnvelope" => {
                let gain = ctx.create_gain();
                gain.gain().set_value(0.0);
                let n = |k: &str, d: f64| get(arg, k).map_or(d, to_number);
                Built::Envelope {
                    gain,
                    attack: n("attack", 0.01),
                    decay: n("decay", 0.1),
                    sustain: n("sustain", 1.0),
                    release: n("release", 1.0),
                }
            }
            "Compressor" => {
                let c = ctx.create_dynamics_compressor();
                let n = |k: &str, d: f64| get(arg, k).map_or(d, to_number) as f32;
                c.threshold().set_value(n("threshold", -24.0));
                c.ratio().set_value(n("ratio", 12.0));
                c.attack().set_value(n("attack", 0.003));
                c.release().set_value(n("release", 0.25));
                c.knee().set_value(n("knee", 30.0));
                Built::Compressor(c)
            }
            "Noise" => {
                let kind = match arg {
                    Value::Str(s) => s.as_str(),
                    _ => match get(arg, "type") {
                        Some(Value::Str(s)) => s.as_str(),
                        _ => "white",
                    },
                };
                Built::Noise { buffer: noise_buffer(kind, ctx.sample_rate()), source: None, volume: ctx.create_gain() }
            }
            "FeedbackDelay" => {
                let delay = ctx.create_delay(1.0);
                delay.delay_time().set_value(seconds(get(arg, "delayTime").map_or(0.25, to_number)) as f32);
                let feedback = ctx.create_gain();
                feedback.gain().set_value(get(arg, "feedback").map_or(0.125, to_number) as f32);
                let wet = get(arg, "wet").map_or(1.0, to_number);
                Built::Effect(Box::new(Effect::new(ctx, wet, Inner::Delay { delay, feedback })))
            }
            "Distortion" => {
                let amount = get(arg, "distortion").map_or(0.4, to_number);
                let s = Slot::new(ctx, shaper(ctx, distortion_curve(amount)));
                let wet = get(arg, "wet").map_or(1.0, to_number);
                Built::Effect(Box::new(Effect::new(ctx, wet, Inner::Distortion(s))))
            }
            "BitCrusher" => {
                let bits: Bits = Arc::new(get(arg, "bits").map_or(4.0, to_number).to_bits().into());
                let opts = web_audio_api::worklet::AudioWorkletNodeOptions {
                    processor_options: Arc::clone(&bits),
                    ..Default::default()
                };
                let node = web_audio_api::worklet::AudioWorkletNode::new::<Crusher>(ctx, opts);
                let wet = get(arg, "wet").map_or(1.0, to_number);
                Built::Effect(Box::new(Effect::new(ctx, wet, Inner::Crusher { node, bits })))
            }
            "Reverb" => {
                let decay = get(arg, "decay").map_or(1.5, to_number);
                let pre_delay = get(arg, "preDelay").map_or(0.01, to_number);
                let mut convolver = ctx.create_convolver();
                if let Some(b) = reverb_buffer(decay, pre_delay, ctx.sample_rate()) {
                    convolver.set_buffer(b);
                }
                let wet = get(arg, "wet").map_or(1.0, to_number);
                Built::Effect(Box::new(Effect::new(ctx, wet, Inner::Reverb { convolver, decay, pre_delay })))
            }
            "worklet" => {
                let processor =
                    match get(arg, "processor") {
                        Some(Value::Str(p)) if p == "latch-audio-tap" => {
                            Some(Processor::Tap { l: Vec::with_capacity(1024), r: Vec::with_capacity(1024), on: true })
                        }
                        Some(Value::Str(p)) if p == "latch-pcm-tap" => {
                            Some(Processor::Pcm { l: Vec::with_capacity(4096), r: Vec::with_capacity(4096), on: true })
                        }
                        Some(Value::Str(p)) if p == "latch-looper" => {
                            let max = get(arg, "maxFrames").map_or(1.0, to_number).max(1.0) as usize;
                            Some(Processor::Looper(Box::new(Looper {
                                max,
                                l: vec![0.0; max],
                                r: vec![0.0; max],
                                len: 0,
                                pos: 0,
                                mode: "empty",
                                tick: 0,
                                dead: false,
                            })))
                        }
                        Some(Value::Str(p)) if p == "latch-audio-code" => scripts.as_ref().map(|make| {
                            Processor::Code { script: make(), params: Arc::new(Default::default()), dead: false }
                        }),
                        _ => None,
                    };
                match processor {
                    Some(processor) => {
                        let posted = Posted::default();
                        let fed = Arc::new(AtomicBool::new(false));
                        let opts = web_audio_api::worklet::AudioWorkletNodeOptions {
                            number_of_inputs: 1,
                            number_of_outputs: 1,
                            output_channel_count: vec![2],
                            processor_options: Some((processor, Arc::clone(&posted), Arc::clone(&fed))),
                            audio_node_options: web_audio_api::node::AudioNodeOptions {
                                channel_count: 2,
                                channel_count_mode: ChannelCountMode::Explicit,
                                channel_interpretation: ChannelInterpretation::Speakers,
                            },
                            ..Default::default()
                        };
                        let params = match &opts.processor_options {
                            Some((Processor::Code { params, .. }, ..)) => Some(Arc::clone(params)),
                            _ => None,
                        };
                        let node = web_audio_api::worklet::AudioWorkletNode::new::<LatchWorklet>(ctx, opts);
                        Built::Worklet { node, posted, fed, params }
                    }
                    // Processors not built yet (Audio Code, bellows' voice probe): silent.
                    None => Built::Silent(ctx.create_gain()),
                }
            }
            "Player" => {
                let n = |k: &str, d: f64| get(arg, k).map_or(d, to_number);
                let volume = ctx.create_gain();
                volume.gain().set_value(db_to_gain(n("volume", 0.0)) as f32);
                Built::Player(Box::new(Player {
                    buffer: None,
                    source: None,
                    volume,
                    loops: get(arg, "loop").is_some_and(Value::truthy),
                    loop_start: n("loopStart", 0.0),
                    loop_end: n("loopEnd", 0.0),
                    rate: n("playbackRate", 1.0),
                    reversed: get(arg, "reverse").is_some_and(Value::truthy),
                }))
            }
            // Sources not built yet: nothing comes out. (The microphone is `mic_request`'s.)
            "UserMedia" | "MediaElementSource" | "MediaStreamSource" => Built::Silent(ctx.create_gain()),
            // Everything else passes what it's fed through, for now.
            _ => Built::Gain(ctx.create_gain()),
        };
        self.made += 1;
        let name = format!("a{}", self.made);
        self.nodes.insert(name.clone(), built);
        name
    }

    /// `requestMicrophoneAccess()`: the open microphone closed, a new one opened (Tone's
    /// `UserMedia`: the stream into its Volume); its node, or the error's name. A refused one
    /// stays the microphone's node, playing nothing, until the next request.
    pub(crate) fn mic_request(&mut self) -> Result<String, String> {
        if let Some((old, _)) = self.mic.take() {
            self.dispose(&old);
        }
        if self.context().is_none() {
            return Err("NotSupportedError".into());
        }
        let has_input = std::panic::catch_unwind(web_audio_api::media_devices::enumerate_devices_sync)
            .map(|d| d.iter().any(|d| d.kind() == web_audio_api::media_devices::MediaDeviceInfoKind::AudioInput))
            .unwrap_or(false);
        let opened = has_input
            .then(|| {
                std::panic::catch_unwind(|| {
                    web_audio_api::media_devices::get_user_media_sync(
                        web_audio_api::media_devices::MediaStreamConstraints::Audio,
                    )
                })
                .ok()
            })
            .flatten();
        let ctx = self.ctx.as_ref().expect("made above");
        let (built, open, refusal) = match opened {
            Some(stream) => {
                let source = ctx.create_media_stream_source(&stream);
                let volume = ctx.create_gain();
                source.connect(&volume);
                (Built::Mic { _stream: stream, source, volume }, true, None)
            }
            None => {
                let name = if has_input { "NotAllowedError" } else { "NotFoundError" };
                (Built::Silent(ctx.create_gain()), false, Some(name))
            }
        };
        self.made += 1;
        let name = format!("a{}", self.made);
        self.nodes.insert(name.clone(), built);
        self.mic = Some((name.clone(), open));
        match refusal {
            None => Ok(name),
            Some(e) => Err(e.into()),
        }
    }

    /// `hasMicrophone`: the microphone open and started.
    pub(crate) fn mic_live(&self) -> bool {
        self.mic.as_ref().is_some_and(|(n, open)| *open && self.nodes.contains_key(n))
    }

    /// `microphoneSource`.
    pub(crate) fn mic_source(&self) -> Option<String> {
        self.mic.as_ref().filter(|(n, _)| self.nodes.contains_key(n)).map(|(n, _)| n.clone())
    }

    /// Whether `node` holds a stream of its own (an open microphone).
    pub(crate) fn has_stream(&self, node: &str) -> bool {
        matches!(self.nodes.get(node), Some(Built::Mic { .. }))
    }

    /// `new AudioContext()` for a capture: its number and rate (the graph's: it listens in the
    /// same context).
    pub(crate) fn capture_new(&mut self) -> Result<(u64, f64), String> {
        if self.context().is_none() {
            return Err("AudioContext isn't available on this host".into());
        }
        self.captures_made += 1;
        self.captures.insert(self.captures_made, (None, Chunks::default()));
        Ok((self.captures_made, self.sample_rate()))
    }

    /// Node `stream`'s sound into capture `capture`'s processor, chunks from now.
    pub(crate) fn capture_source(&mut self, capture: u64, stream: &str) {
        let Some(ctx) = self.ctx.as_ref() else { return };
        let Some(src) = self.nodes.get(stream).and_then(Built::output) else { return };
        let Some((worklet, chunks)) = self.captures.get_mut(&capture) else { return };
        let opts = web_audio_api::worklet::AudioWorkletNodeOptions {
            number_of_outputs: 1,
            output_channel_count: vec![1],
            processor_options: Arc::clone(chunks),
            audio_node_options: web_audio_api::node::AudioNodeOptions {
                channel_count: 1,
                channel_count_mode: ChannelCountMode::Explicit,
                channel_interpretation: ChannelInterpretation::Speakers,
            },
            ..Default::default()
        };
        let node = web_audio_api::worklet::AudioWorkletNode::new::<Chunker>(ctx, opts);
        // Pulled by the speakers, to which it plays nothing (as the processor's silent gain).
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            src.connect(&node);
            node.connect(&ctx.destination());
        }));
        if let Some(old) = worklet.replace(node) {
            old.disconnect();
        }
    }

    /// The graph's rate, its context made if it isn't yet: what a video's sound is decoded at.
    pub(crate) fn rate_now(&mut self) -> Option<f64> {
        self.context().map(|c| f64::from(c.sample_rate()))
    }

    /// `createMediaElementSource(video)`: a node playing the video's sound.
    pub(crate) fn element_source(&mut self, sound: latch_core::host::VideoSound) -> String {
        let Some(ctx) = self.context() else { return String::new() };
        let opts = web_audio_api::worklet::AudioWorkletNodeOptions {
            number_of_inputs: 0,
            number_of_outputs: 1,
            output_channel_count: vec![2],
            processor_options: Some(sound),
            ..Default::default()
        };
        let node = web_audio_api::worklet::AudioWorkletNode::new::<ElementSource>(ctx, opts);
        self.made += 1;
        let name = format!("a{}", self.made);
        self.nodes.insert(name.clone(), Built::Element(node));
        name
    }

    /// A take's sound: what reaches `stream` (a `MediaStreamDestination`) from now on.
    pub(crate) fn feed(&mut self, stream: &str) -> Option<latch_core::host::AudioFeed> {
        // The feeds of takes that are over, let go of.
        self.feeds.retain(|(node, gone)| {
            let over = gone.load(Ordering::Relaxed);
            if over {
                node.disconnect();
            }
            !over
        });
        let ctx = self.ctx.as_ref()?;
        let src = self.nodes.get(stream).and_then(Built::output)?;
        let (send, blocks) = std::sync::mpsc::channel();
        let gone = Arc::new(AtomicBool::new(false));
        let opts = web_audio_api::worklet::AudioWorkletNodeOptions {
            number_of_outputs: 1,
            output_channel_count: vec![1],
            processor_options: Some((send, Arc::clone(&gone))),
            audio_node_options: web_audio_api::node::AudioNodeOptions {
                channel_count: 2,
                channel_count_mode: ChannelCountMode::Explicit,
                channel_interpretation: ChannelInterpretation::Speakers,
            },
            ..Default::default()
        };
        let node = web_audio_api::worklet::AudioWorkletNode::new::<Feeder>(ctx, opts);
        // Pulled by the speakers, to which it plays nothing.
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            src.connect(&node);
            node.connect(&ctx.destination());
        }));
        let sample_rate = f64::from(ctx.sample_rate());
        self.feeds.push((node, gone));
        Some(latch_core::host::AudioFeed { sample_rate, blocks })
    }

    /// What capture `capture` heard since the last call, oldest first.
    pub(crate) fn capture_chunks(&mut self, capture: u64) -> Vec<Vec<f32>> {
        self.captures
            .get(&capture)
            .map(|(_, c)| std::mem::take(&mut *c.lock().unwrap_or_else(|e| e.into_inner())))
            .unwrap_or_default()
    }

    /// `audioContext.close()`.
    pub(crate) fn capture_close(&mut self, capture: u64) {
        if let Some((Some(node), _)) = self.captures.remove(&capture) {
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| node.disconnect()));
        }
    }

    pub(crate) fn connect(&mut self, from: &str, to: &str, output: u32, input: u32) {
        let (to_node, param) = to.split_once('.').map_or((to, None), |(n, p)| (n, Some(p)));
        if param.is_none() && self.nodes.contains_key(from) {
            self.feeders.entry(to_node.to_owned()).or_default().insert(from.to_owned());
            self.refeed(to_node);
        }
        let Some(src) = self.nodes.get(from).and_then(Built::output) else { return };
        let Some(dest) = self.nodes.get(to_node) else { return };
        // A Signal on a param overrides it, as Tone's connectSignal sets the param to 0 first.
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match (param, dest) {
            (Some(p), d) => {
                if let Some(param) = d.param(p) {
                    if matches!(self.nodes.get(from), Some(Built::Signal(_))) {
                        param.set_value(0.0);
                    }
                    src.connect(param);
                }
            }
            (None, Built::Destination) => {
                if let Some(ctx) = &self.ctx {
                    src.connect(&ctx.destination());
                }
            }
            (None, Built::Kernel { inputs, .. }) => {
                if let Some(d) = inputs.get(input as usize) {
                    src.connect_from_output_to_input(d, output as usize, 0);
                }
            }
            (None, d) => {
                if let Some(dest) = d.input() {
                    src.connect_from_output_to_input(dest, output as usize, input as usize);
                }
            }
        }));
        let _ = result;
    }

    pub(crate) fn disconnect(&mut self, from: &str, to: Option<&str>) {
        self.unfeed(from, to);
        let Some(src) = self.nodes.get(from).and_then(Built::output) else { return };
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match to {
            None => src.disconnect(),
            Some(to) => {
                let (to_node, param) = to.split_once('.').map_or((to, None), |(n, p)| (n, Some(p)));
                match (self.nodes.get(to_node), param) {
                    (Some(d), Some(p)) => {
                        if let Some(param) = d.param(p) {
                            src.disconnect_dest(param);
                        }
                    }
                    (Some(Built::Destination), None) => {
                        if let Some(ctx) = &self.ctx {
                            src.disconnect_dest(&ctx.destination());
                        }
                    }
                    (Some(Built::Kernel { inputs, .. }), None) => {
                        for d in inputs {
                            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| src.disconnect_dest(d)));
                        }
                    }
                    (Some(d), None) => {
                        if let Some(dest) = d.input() {
                            src.disconnect_dest(dest);
                        }
                    }
                    (None, _) => {}
                }
            }
        }));
    }

    pub(crate) fn set(&mut self, node: &str, what: &str, value: &Value) {
        let now = self.time();
        let waves = &self.nodes;
        let wave = match (what, value) {
            ("periodicWave", Value::Str(w)) => match waves.get(w.as_str()) {
                Some(Built::Wave(w)) => Some(w.clone()),
                _ => None,
            },
            _ => None,
        };
        let Some(n) = self.nodes.get_mut(node) else { return };
        match (n, what) {
            (Built::Gain(g), "gain") => write(g.gain(), now, to_number(value)),
            (Built::Signal(s), "value") => write(s.offset(), now, to_number(value)),
            (Built::Oscillator { osc, .. }, "frequency") => {
                if let Some(hz) = frequency(value) {
                    write(osc.frequency(), now, hz);
                }
            }
            (Built::Oscillator { osc, .. }, "detune") => write(osc.detune(), now, to_number(value)),
            (Built::Oscillator { osc, .. }, "type") => {
                if let Some(t) = oscillator_type(value) {
                    osc.set_type(t);
                }
            }
            (Built::Oscillator { osc, .. }, "periodicWave") => {
                if let Some(w) = wave {
                    osc.set_periodic_wave(w);
                }
            }
            (Built::Oscillator { volume, .. }, "volume") => write(volume.gain(), now, db_to_gain(to_number(value))),
            (Built::Meter { smoothing, .. }, "smoothing") => *smoothing = to_number(value),
            (Built::Filter { filter, .. }, "type") => {
                if let Some(t) = filter_type(value) {
                    filter.set_type(t);
                }
            }
            (Built::Filter { filter, .. }, "frequency") => {
                if let Some(hz) = frequency(value) {
                    write(filter.frequency(), now, hz);
                }
            }
            (Built::Filter { filter, .. }, "Q") => write(filter.q(), now, to_number(value)),
            (Built::Filter { filter, .. }, "gain") => write(filter.gain(), now, to_number(value)),
            (Built::PanVol { pan, .. }, "pan") => write(pan.pan(), now, to_number(value)),
            (Built::PanVol { volume, .. }, "volume") | (Built::Noise { volume, .. }, "volume") => {
                write(volume.gain(), now, db_to_gain(to_number(value)));
            }
            (Built::Panner(p), "positionX") => write(p.position_x(), now, to_number(value)),
            (Built::Panner(p), "positionY") => write(p.position_y(), now, to_number(value)),
            (Built::Panner(p), "positionZ") => write(p.position_z(), now, to_number(value)),
            (Built::Panner(p), "refDistance") => {
                let v = to_number(value);
                if v.is_finite() && v >= 0.0 {
                    p.set_ref_distance(v);
                }
            }
            (Built::Panner(p), "rolloffFactor") => {
                let v = to_number(value);
                if v.is_finite() && v >= 0.0 {
                    p.set_rolloff_factor(v);
                }
            }
            (Built::Panner(p), "panningModel") => {
                if let Value::Str(s) = value {
                    p.set_panning_model(if s == "equalpower" {
                        PanningModelType::EqualPower
                    } else {
                        PanningModelType::HRTF
                    });
                }
            }
            (Built::Shaper(s), "curve") => {
                if let Some(ctx) = &self.ctx {
                    s.replace(shaper(ctx, numbers(Some(value))));
                }
            }
            (Built::Follower { lowpass, .. }, "smoothing") => {
                if let Some(ctx) = &self.ctx {
                    lowpass.replace(one_pole(ctx, 1.0 / to_number(value)));
                }
            }
            (Built::Envelope { attack, .. }, "attack") => *attack = to_number(value),
            (Built::Envelope { decay, .. }, "decay") => *decay = to_number(value),
            (Built::Envelope { sustain, .. }, "sustain") => *sustain = to_number(value),
            (Built::Envelope { release, .. }, "release") => *release = to_number(value),
            (Built::Compressor(c), k) => {
                let param = match k {
                    "threshold" => c.threshold(),
                    "ratio" => c.ratio(),
                    "attack" => c.attack(),
                    "release" => c.release(),
                    "knee" => c.knee(),
                    _ => return,
                };
                write(param, now, to_number(value));
            }
            (Built::Player(p), k) => match k {
                "buffer" => p.set_buffer(value),
                "reverse" => p.set_reverse(value.truthy()),
                "volume" => write(p.volume.gain(), now, db_to_gain(to_number(value))),
                "playbackRate" => {
                    p.rate = to_number(value);
                    if let Some(s) = &p.source {
                        write(s.playback_rate(), now, p.rate);
                    }
                }
                "loop" | "loopStart" | "loopEnd" => {
                    match k {
                        "loop" => p.loops = value.truthy(),
                        "loopStart" => p.loop_start = to_number(value),
                        _ => p.loop_end = to_number(value),
                    }
                    if let Some(mut s) = p.source.take() {
                        p.configure(&mut s);
                        p.source = Some(s);
                    }
                }
                _ => {}
            },
            (Built::Worklet { params: Some(params), .. }, k) => {
                let i = match k {
                    "p1" => 0,
                    "p2" => 1,
                    "p3" => 2,
                    "p4" => 3,
                    _ => return,
                };
                params[i].store((to_number(value) as f32).to_bits(), Ordering::Relaxed);
            }
            (Built::Effect(e), "wet") => e.set_wet(now, to_number(value)),
            (Built::Effect(e), k) => {
                let v = to_number(value);
                match (&mut e.inner, k) {
                    (Inner::Delay { delay, .. }, "delayTime") => write(delay.delay_time(), now, seconds(v)),
                    (Inner::Delay { feedback, .. }, "feedback") => write(feedback.gain(), now, v),
                    (Inner::Distortion(s), "distortion") => {
                        if let Some(ctx) = &self.ctx {
                            s.replace(shaper(ctx, distortion_curve(v)));
                        }
                    }
                    (Inner::Crusher { bits, .. }, "bits") => {
                        bits.store(v.to_bits(), std::sync::atomic::Ordering::Relaxed)
                    }
                    (Inner::Reverb { convolver, decay, pre_delay }, "decay" | "preDelay") => {
                        if k == "decay" {
                            *decay = v
                        } else {
                            *pre_delay = v
                        }
                        if let Some(b) =
                            self.ctx.as_ref().and_then(|c| reverb_buffer(*decay, *pre_delay, c.sample_rate()))
                        {
                            convolver.set_buffer(b);
                        }
                    }
                    _ => {}
                }
            }
            (Built::Fft { analyser, .. }, "smoothing") => {
                let v = to_number(value);
                if (0.0..=1.0).contains(&v) {
                    analyser.set_smoothing_time_constant(v);
                }
            }
            _ => {}
        }
    }

    pub(crate) fn call(&mut self, node: &str, method: &str) {
        self.call_with(node, method, &[]);
    }

    /// A call with its arguments: a Player's `start` and `restart` take an offset.
    pub(crate) fn call_with(&mut self, node: &str, method: &str, args: &[Value]) {
        let now = self.time();
        let Some(ctx) = self.ctx.as_ref() else { return };
        let Some(n) = self.nodes.get_mut(node) else { return };
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match (n, method) {
            (Built::Oscillator { osc, .. }, "start") => osc.start(),
            (Built::Oscillator { osc, .. }, "stop") => osc.stop(),
            (Built::Noise { buffer: Some(b), source, volume }, "start") => {
                if let Some(mut s) = source.take() {
                    s.stop();
                }
                let mut s = ctx.create_buffer_source();
                s.set_buffer(b.clone());
                s.set_loop(true);
                s.connect(volume);
                s.start();
                *source = Some(s);
            }
            (Built::Player(p), "start" | "restart") => {
                let offset = match args.first() {
                    Some(Value::Num(o)) => Some(*o),
                    _ => None,
                };
                p.start(ctx, offset);
            }
            (Built::Player(p), "stop") => p.stop(),
            (Built::Noise { source, .. }, "stop") => {
                if let Some(mut s) = source.take() {
                    s.stop();
                }
            }
            // Tone's Envelope: a linear attack to 1 (shortened by what's already there), an
            // exponential approach to the sustain, an exponential approach to 0 on release.
            (Built::Envelope { gain, attack, decay, sustain, .. }, "triggerAttack") => {
                let p = gain.gain();
                let current = f64::from(p.value());
                let mut attack = seconds(*attack);
                if current > 0.0 && attack > 0.0 {
                    attack *= 1.0 - current;
                }
                p.cancel_and_hold_at_time(now);
                if attack < 1.0 / f64::from(ctx.sample_rate()) {
                    p.set_value_at_time(1.0, now);
                } else {
                    p.set_value_at_time(current as f32, now);
                    p.linear_ramp_to_value_at_time(1.0, now + attack);
                }
                let sustain = if sustain.is_finite() { sustain.clamp(0.0, 1.0) } else { 1.0 };
                if *decay > 0.0 && sustain < 1.0 {
                    approach(p, sustain, now + attack, seconds(*decay));
                }
            }
            (Built::Envelope { gain, release, .. }, "triggerRelease") => {
                let p = gain.gain();
                let current = f64::from(p.value());
                if current > 0.0 {
                    p.cancel_and_hold_at_time(now);
                    let release = seconds(*release);
                    if release < 1.0 / f64::from(ctx.sample_rate()) {
                        p.set_value_at_time(0.0, now);
                    } else {
                        p.set_value_at_time(current as f32, now);
                        approach(p, 0.0, now, release);
                    }
                }
            }
            _ => {}
        }));
    }

    pub(crate) fn dispose(&mut self, node: &str) {
        if node == "master" || node == "destination" {
            return;
        }
        self.unfeed(node, None);
        if let Some(n) = self.nodes.remove(node) {
            if let Built::Worklet { node, .. } = &n {
                // As the app does on dispose: the processor told to stop.
                node.port().post_message(Value::from("stop"));
            }
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                if let Some(out) = n.output() {
                    out.disconnect();
                }
                match n {
                    Built::Oscillator { mut osc, volume } => {
                        osc.stop();
                        volume.disconnect();
                    }
                    Built::Signal(mut s) => s.stop(),
                    Built::Mic { source, .. } => source.disconnect(),
                    Built::Filter { input, filter, .. } => {
                        input.disconnect();
                        filter.disconnect();
                    }
                    Built::PanVol { pan, .. } => pan.disconnect(),
                    Built::Shaper(s) => s.disconnect(),
                    Built::Follower { abs, lowpass } => {
                        abs.disconnect();
                        lowpass.disconnect();
                    }
                    Built::Noise { source: Some(mut s), .. } => s.stop(),
                    Built::Player(mut p) => p.stop(),
                    Built::Effect(e) => e.disconnect(),
                    _ => {}
                }
            }));
        }
    }

    /// `from` no longer feeding `to` (or anything).
    fn unfeed(&mut self, from: &str, to: Option<&str>) {
        let targets: Vec<String> = match to {
            Some(t) => vec![t.split_once('.').map_or(t, |(n, _)| n).to_owned()],
            None => self.feeders.keys().cloned().collect(),
        };
        for t in targets {
            if let Some(f) = self.feeders.get_mut(&t) {
                f.remove(from);
            }
            self.refeed(&t);
        }
    }

    /// Tell a worklet whether anything feeds it.
    fn refeed(&self, node: &str) {
        if let Some(Built::Worklet { fed, .. }) = self.nodes.get(node) {
            fed.store(self.feeders.get(node).is_some_and(|f| !f.is_empty()), Ordering::Relaxed);
        }
    }

    /// A message posted to a worklet's port.
    pub(crate) fn post(&mut self, node: &str, msg: &Value) {
        if let Some(Built::Worklet { node, .. }) = self.nodes.get(node) {
            node.port().post_message(msg.clone());
        }
    }

    /// A tap's blocks since last asked.
    pub(crate) fn blocks(&mut self, node: &str) -> Vec<(Vec<f32>, Vec<f32>)> {
        match self.nodes.get(node) {
            Some(Built::Worklet { posted, .. }) => {
                posted.lock().unwrap_or_else(|e| e.into_inner()).blocks.drain(..).collect()
            }
            _ => Vec::new(),
        }
    }

    /// What a worklet's processor posted since last asked.
    pub(crate) fn received(&mut self, node: &str) -> Vec<Value> {
        match self.nodes.get(node) {
            Some(Built::Worklet { posted, .. }) => {
                std::mem::take(&mut posted.lock().unwrap_or_else(|e| e.into_inner()).messages)
            }
            _ => Vec::new(),
        }
    }

    /// `decodeAudioData(bytes)` at `rate`: decoded now (symphonia, through web-audio-api) and
    /// resampled to the rate, answered when asked.
    pub(crate) fn decode(&mut self, bytes: &[u8], rate: f64) -> u64 {
        let answer = if (3000.0..=768_000.0).contains(&rate) {
            let ctx = web_audio_api::context::OfflineAudioContext::new(1, 1, rate as f32);
            match ctx.decode_audio_data_sync(std::io::Cursor::new(bytes.to_vec())) {
                Ok(b) if b.length() > 0 => Ok(latch_core::net::DecodedAudio {
                    sample_rate: f64::from(b.sample_rate()),
                    channels: (0..b.number_of_channels()).map(|c| b.get_channel_data(c).to_vec()).collect(),
                }),
                _ => Err(latch_core::wav::UNDECODABLE.to_owned()),
            }
        } else {
            Err(latch_core::wav::UNDECODABLE.to_owned())
        };
        self.decodes.push(Some(answer));
        self.decodes.len() as u64
    }

    pub(crate) fn decoded(&mut self, ticket: u64) -> Option<Result<latch_core::net::DecodedAudio, String>> {
        let i = usize::try_from(ticket).ok()?.checked_sub(1)?;
        self.decodes.get_mut(i)?.take()
    }

    /// A message posted to bellows' kernel.
    pub(crate) fn kernel_post(&mut self, msg: &Value) {
        let Ok(m) = latch_audio::message::Message::from_value(msg) else { return };
        if let Some(Built::Kernel { node, .. }) = self.nodes.values().find(|n| matches!(n, Built::Kernel { .. })) {
            node.port().post_message(m);
        }
    }

    /// `getValue()`: an FFT's bins or a meter's level in dB (or as gain), a waveform's samples.
    pub(crate) fn read(&mut self, node: &str, n: usize) -> Vec<f64> {
        let silent = vec![f64::NEG_INFINITY; n];
        let Some(b) = self.nodes.get_mut(node) else { return silent };
        match b {
            Built::Meter { analyser, smoothing, normal, rms } => {
                let mut buf = vec![0f32; 256];
                analyser.get_float_time_domain_data(&mut buf);
                let total: f64 = buf.iter().map(|&x| f64::from(x) * f64::from(x)).sum();
                let now = (total / buf.len() as f64).sqrt();
                *rms = now.max(*rms * *smoothing);
                let v = if *normal { *rms } else { gain_to_db(*rms) };
                vec![v; n.max(1)]
            }
            Built::Fft { analyser, normal } => {
                let mut buf = vec![0f32; analyser.frequency_bin_count()];
                analyser.get_float_frequency_data(&mut buf);
                let mut out: Vec<f64> =
                    buf.iter().map(|&v| if *normal { db_to_gain(f64::from(v)) } else { f64::from(v) }).collect();
                out.resize(n, f64::NEG_INFINITY);
                out
            }
            Built::Envelope { gain, .. } => vec![f64::from(gain.gain().value()); n.max(1)],
            Built::Compressor(c) => vec![f64::from(c.reduction()); n.max(1)],
            Built::Waveform(a) | Built::Analyser(a) => {
                let mut buf = vec![0f32; n];
                a.get_float_time_domain_data(&mut buf);
                buf.into_iter().map(f64::from).collect()
            }
            _ => silent,
        }
    }

    /// `getByteFrequencyData`.
    pub(crate) fn read_bytes(&mut self, node: &str, n: usize) -> Vec<f64> {
        match self.nodes.get_mut(node) {
            Some(Built::Analyser(a)) => {
                let mut buf = vec![0u8; n];
                a.get_byte_frequency_data(&mut buf);
                buf.into_iter().map(f64::from).collect()
            }
            _ => vec![0.0; n],
        }
    }
}

/// A number given as the argument itself (`new Tone.Gain(0.5)`).
fn get_number(arg: &Value) -> Option<f64> {
    match arg {
        Value::Num(n) => Some(*n),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_read_as_tone_reads_them() {
        assert_eq!(note_frequency("A4"), Some(440.0));
        assert!((note_frequency("C4").unwrap() - 261.6255653005986).abs() < 1e-9);
        assert!((note_frequency("Bb3").unwrap() - 233.08188075904496).abs() < 1e-9);
        assert_eq!(note_frequency("H4"), None);
        assert_eq!(frequency(&Value::Num(220.0)), Some(220.0));
        assert_eq!(frequency(&Value::Str("x".into())), None);
    }

    #[test]
    fn curves_and_impulses_are_made_as_tone_makes_them() {
        // Tone's Distortion at 0.4: k 40, the last point (x 1) is 43 · 20° / (π + 40).
        let c = distortion_curve(0.4);
        assert_eq!(c.len(), 4096);
        let want = 43.0 * 20.0 * std::f64::consts::PI / 180.0 / (std::f64::consts::PI + 40.0);
        assert!((f64::from(c[4095]) - want).abs() < 1e-6);
        assert_eq!(c[2047], 0.0);
        // 1.5 s of decay after 0.01 s of silence.
        let ir = reverb_buffer(1.5, 0.01, 48000.0).unwrap();
        assert_eq!(ir.length(), 72480);
        assert!(ir.get_channel_data(0)[..480].iter().all(|&x| x == 0.0));
        assert!(ir.get_channel_data(0)[480..2000].iter().any(|&x| x.abs() > 0.1));
        assert!(noise_buffer("bogus", 48000.0).is_none());
    }

    #[test]
    fn gains_and_decibels_convert_as_tone_converts_them() {
        assert_eq!(db_to_gain(0.0), 1.0);
        assert!((gain_to_db(0.5) - -6.020599913279624).abs() < 1e-12);
        assert_eq!(gain_to_db(0.0), f64::NEG_INFINITY);
    }
}
