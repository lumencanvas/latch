//! The audio tap (services/audio/tap.ts) and the nodes that listen through it: Loudness
//! (registry/audio/loudness), Key Detect (key-detect) and Audio Features (audio-features).
//!
//! A tap is a worklet node the host posts blocks of what feeds it ([`Net::audio_blocks`]). The app
//! makes it, and the node's analyser, after the frame that first asks (`ensureTapped` is
//! asynchronous), so a node reads nothing until its second frame; here both are made in the first
//! and used from the second.

use super::analysis::{FeatureExtractor, KeyDetector, Loudness};
use super::audio_node;
use latch_core::net::Net;
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};
use std::collections::VecDeque;

/// `TAP_BLOCK`, `TAP_MAX_SECONDS`, and the worklet's processor.
const TAP_BLOCK: f64 = 1024.0;
const TAP_MAX_SECONDS: f64 = 4.0;
const PROCESSOR: &str = "latch-audio-tap";
/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;

/// `createAudioTap()`'s tap: its worklet node and the silent gain that pulls it, what it listens
/// to, and the blocks posted to it not yet drained (`BlockQueue`: at most `TAP_MAX_SECONDS` of
/// them, the oldest dropped).
struct Tap {
    node: String,
    sink: String,
    source: Option<String>,
    sample_rate: f64,
    max_blocks: usize,
    queue: VecDeque<(Vec<f32>, Vec<f32>)>,
}

impl Tap {
    fn new(net: &mut dyn Net) -> Self {
        let node = net.audio_new("worklet", &Value::from(PROCESSOR));
        // A worklet runs only when the graph pulls it: through a silent gain to the speakers.
        let sink = net.audio_new("Gain", &Value::Num(0.0));
        net.audio_connect(&sink, "destination", 0, 0);
        net.audio_connect(&node, &sink, 0, 0);
        let sample_rate = net.audio_sample_rate();
        let max_blocks = ((TAP_MAX_SECONDS * sample_rate) / TAP_BLOCK).ceil() as usize;
        Tap { node, sink, source: None, sample_rate, max_blocks, queue: VecDeque::new() }
    }

    /// `setSource(value)`: anything but an audio node is nothing.
    fn set_source(&mut self, net: &mut dyn Net, value: &Value) {
        let next = audio_node(value).map(str::to_owned);
        if next == self.source {
            return;
        }
        if let Some(s) = &self.source {
            net.audio_disconnect(s, Some(&self.node));
        }
        self.source = next;
        if let Some(s) = &self.source {
            net.audio_connect(s, &self.node, 0, 0);
        }
    }

    /// `drain(fn)`: every block that arrived since, in order; the frames delivered.
    fn drain(&mut self, net: &mut dyn Net, mut f: impl FnMut(&[f32], &[f32])) -> usize {
        for block in net.audio_blocks(&self.node) {
            self.queue.push_back(block);
            while self.queue.len() > self.max_blocks {
                self.queue.pop_front();
            }
        }
        let mut frames = 0;
        for (l, r) in self.queue.drain(..) {
            f(&l, &r);
            frames += l.len();
        }
        frames
    }

    /// `dispose()`: unplugged, its port told to stop, let go of and its gain disposed.
    fn dispose(mut self, net: &mut dyn Net) {
        self.set_source(net, &Value::Null);
        net.audio_call(&self.node, "stop");
        net.audio_disconnect(&self.node, None);
        net.audio_dispose(&self.sink);
    }
}

/// A node's `TapSlot`: its tap and analyser, made on its first run and used from the next.
struct Slot<A>(Option<(Tap, A)>);

impl<A> Default for Slot<A> {
    fn default() -> Self {
        Slot(None)
    }
}

impl<A> Slot<A> {
    /// `ensureTapped(slot, make)` before the tap is made: its retry check reads
    /// `performance.now()` (against a retry time of 0, the host never failing), then the tap and
    /// analyser are made, ready from the next frame.
    fn start(&mut self, ctx: &mut Ctx<'_>, make: impl FnOnce(f64) -> A) {
        ctx.performance_now();
        if let Some(net) = ctx.net() {
            let tap = Tap::new(net);
            let a = make(tap.sample_rate);
            self.0 = Some((tap, a));
        }
    }

    /// `disposeTapSlot`.
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some((tap, _)) = self.0.take() {
            tap.dispose(net);
        }
    }
}

/// Loudness (LUFS).
#[derive(Default)]
pub struct LoudnessNode(Slot<Loudness>);

impl Node for LoudnessNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut v = [-70.0, -70.0, -70.0, f64::NEG_INFINITY];
        if self.0.0.is_none() {
            self.0.start(ctx, Loudness::new);
        } else {
            let audio = ctx.input("audio").clone();
            // Read only once ready, as the app reaches it: its edge is kept from then.
            let reset = ctx.trig("reset");
            if let Some(net) = ctx.net()
                && let Some((tap, meter)) = self.0.0.as_mut()
            {
                tap.set_source(net, &audio);
                if reset {
                    meter.reset();
                }
                tap.drain(net, |l, r| meter.push(l, r));
                v = meter.values();
            }
        }
        let [momentary, short_term, integrated, true_peak] = v;
        Ok(outputs([
            ("momentary", Value::Num(momentary)),
            ("shortTerm", Value::Num(short_term)),
            ("integrated", Value::Num(integrated)),
            ("truePeak", Value::Num(true_peak)),
            ("_error", Value::Null),
        ]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.0.dispose(net);
    }
}

/// Key Detect.
#[derive(Default)]
pub struct KeyDetect(Slot<KeyDetector>);

impl Node for KeyDetect {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut v = ("", "", 0.0, -1.0);
        if self.0.0.is_none() {
            self.0.start(ctx, KeyDetector::new);
        } else {
            let audio = ctx.input("audio").clone();
            let reset = ctx.trig("reset");
            let window = js_max(1.0, js_min(120.0, ctx.num("window", 10.0)));
            if let Some(net) = ctx.net()
                && let Some((tap, key)) = self.0.0.as_mut()
            {
                tap.set_source(net, &audio);
                if reset {
                    key.reset();
                }
                let frames = tap.drain(net, |l, r| key.push(l, r));
                key.update(frames as f64 / tap.sample_rate, window);
                v = key.values();
            }
        }
        let (key, scale, confidence, number) = v;
        Ok(outputs([
            ("key", Value::Str(key.into())),
            ("scale", Value::Str(scale.into())),
            ("confidence", Value::Num(confidence)),
            ("keyNumber", Value::Num(number)),
            ("_error", Value::Null),
        ]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.0.dispose(net);
    }
}

/// Audio Features.
#[derive(Default)]
pub struct AudioFeatures(Slot<FeatureExtractor>);

impl Node for AudioFeatures {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut onset = false;
        let mut nums = [0.0; 5];
        let mut mfcc = None;
        if self.0.0.is_none() {
            self.0.start(ctx, FeatureExtractor::new);
        } else {
            let audio = ctx.input("audio").clone();
            if let Some(net) = ctx.net()
                && let Some((tap, features)) = self.0.0.as_mut()
            {
                tap.set_source(net, &audio);
                tap.drain(net, |l, r| features.push(l, r));
                onset = !features.poll_onsets().is_empty();
                let f = features.values();
                nums = [f.brightness, f.noisiness, f.rolloff, f.zcr, f.onset_strength];
                mfcc = Some(f.mfcc.clone());
            }
        }
        let [brightness, noisiness, rolloff, zcr, strength] = nums.map(Value::Num);
        // Not ready: a new empty list each frame (`v?.mfcc ?? []`).
        let mfcc = mfcc.unwrap_or_else(|| Value::array(Vec::new()));
        Ok(outputs([
            ("brightness", brightness),
            ("noisiness", noisiness),
            ("rolloff", rolloff),
            ("zcr", zcr),
            ("onset", Value::Num(if onset { TRIGGER } else { 0.0 })),
            ("onsetStrength", strength),
            ("mfcc", mfcc),
            ("_error", Value::Null),
        ]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.0.dispose(net);
    }
}

/// Loudness goes through `Math.log10`, the key through `Math.log2` and `Math.exp`, the features
/// through `Math.log`, `Math.exp` and `Math.pow`; their FFTs' twiddles through `Math.cos`/`sin`.
pub const NODES: &[Ported] = &[
    Ported::new::<LoudnessNode>("loudness").parity(Parity::Ulps(4)),
    Ported::new::<KeyDetect>("key-detect").parity(Parity::Ulps(4)),
    Ported::new::<AudioFeatures>("audio-features").parity(Parity::Ulps(4)),
];
