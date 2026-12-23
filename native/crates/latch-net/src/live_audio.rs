//! LATCH's audio graph for a host (the `audio` feature): `web-audio-api`'s context (a Rust
//! implementation of the Web Audio spec, playing through cpal), with each Tone node built as
//! Tone 15 builds it (docs/agents/plans/AUDIO_HOST_2026-12-23.md). The nodes make their calls as
//! tests/helpers/fakeAudio.ts logs them; this is what plays them.
//!
//! Built: Gain (Tone's and the context's), the master, Signal, Oscillator, PeriodicWave, the
//! readings (the context's analyser, Meter, FFT, Waveform), and bellows' kernel (`latch_audio`'s, in
//! a worklet as bellowsjs runs its own). A kind not built yet passes what it's
//! fed through unchanged (an effect) or plays nothing (a source), so a flow still plays what it
//! can. The microphone isn't opened (it would ask for permission).
//!
//! With a WAV file to write (`latch run --wav`), the context plays to no device and what the
//! master played is kept and written when the run ends, so a flow's sound can be checked without
//! listening.

use latch_value::Value;
use latch_value::number::to_number;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use web_audio_api::context::{AudioContext, AudioContextOptions, BaseAudioContext};
use web_audio_api::node::{
    AnalyserNode, AudioNode, AudioScheduledSourceNode, ChannelCountMode, ChannelInterpretation, ConstantSourceNode,
    GainNode, OscillatorNode, OscillatorType,
};
use web_audio_api::{AudioParam, PeriodicWave, PeriodicWaveOptions};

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
    /// The speakers.
    Destination,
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
            Built::Wave(_) | Built::Destination => return None,
        })
    }

    /// What it connects onward from.
    fn output(&self) -> Option<&dyn AudioNode> {
        self.input()
    }

    /// A param connected to (`a5.gain`).
    fn param(&self, name: &str) -> Option<&AudioParam> {
        match (self, name) {
            (Built::Gain(g), "gain") => Some(g.gain()),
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
            // Sources not built yet, and the microphone: nothing comes out.
            "Noise" | "Player" | "UserMedia" | "MediaElementSource" | "MediaStreamSource" => {
                Built::Silent(ctx.create_gain())
            }
            // Everything else passes what it's fed through, for now.
            _ => Built::Gain(ctx.create_gain()),
        };
        self.made += 1;
        let name = format!("a{}", self.made);
        self.nodes.insert(name.clone(), built);
        name
    }

    pub(crate) fn connect(&mut self, from: &str, to: &str, output: u32, input: u32) {
        let (to_node, param) = to.split_once('.').map_or((to, None), |(n, p)| (n, Some(p)));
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
        let Some(n) = self.nodes.get_mut(node) else { return };
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match (n, method) {
            (Built::Oscillator { osc, .. }, "start") => osc.start(),
            (Built::Oscillator { osc, .. }, "stop") => osc.stop(),
            _ => {}
        }));
    }

    pub(crate) fn dispose(&mut self, node: &str) {
        if node == "master" || node == "destination" {
            return;
        }
        if let Some(n) = self.nodes.remove(node) {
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
                    _ => {}
                }
            }));
        }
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
    fn gains_and_decibels_convert_as_tone_converts_them() {
        assert_eq!(db_to_gain(0.0), 1.0);
        assert!((gain_to_db(0.5) - -6.020599913279624).abs() < 1e-12);
        assert_eq!(gain_to_db(0.0), f64::NEG_INFINITY);
    }
}
