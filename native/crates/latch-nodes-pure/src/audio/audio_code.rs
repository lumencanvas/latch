//! Audio Code (registry/audio/audio-code) on its worklet (services/audio/audioCode.ts): the node
//! sends the user's code to the host's processor ([`Net::audio_post`]), sets P1–P4 on it, and
//! shows the errors the processor posts back ([`Net::audio_received`]).
//!
//! The processor itself (compiling `process(input, output, params)` and running it every 128
//! samples) is the host's: the browser runs it in V8 in the audio thread. A native audio host
//! would run it in its own engine, whose error messages may read differently.

use super::audio_value;
use super::tap::rewire;
use super::tone::options;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::trust::{CODE_DISABLED_KEY, CODE_DISABLED_MESSAGE};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::object::get as prop;

const PROCESSOR: &str = "latch-audio-code";

/// `AUDIO_CODE_PARAMS`.
const PARAMS: [&str; 4] = ["p1", "p2", "p3", "p4"];

/// `AUDIO_CODE_STARTER`: a soft-clip drive on P1.
pub const STARTER: &str = "// Runs for every block of 128 samples, in the audio thread.
// input, output: [left, right] arrays of samples (-1 to 1).
// params: p1–p4 (the node's inputs), sampleRate, time, frame,
//         state (an object kept between blocks, for filters and phases).
function process(input, output, params) {
  const drive = 1 + params.p1 * 20
  for (let ch = 0; ch < output.length; ch++) {
    for (let i = 0; i < output[ch].length; i++) {
      output[ch][i] = Math.tanh(input[ch][i] * drive) * 0.8
    }
  }
}";

/// `createAudioCode()`'s voice: its worklet node, the Gain it plays through, what feeds it, the
/// processor's last error (`null` when fine), and each param's last value set.
struct Voice {
    node: String,
    output: String,
    input: Option<String>,
    error: Option<String>,
    last: [Option<f64>; 4],
}

impl Voice {
    fn new(net: &mut dyn Net) -> Self {
        let node = net.audio_new("worklet", &options(&[("processor", Value::from(PROCESSOR))]));
        let output = net.audio_new("Gain", &Value::Num(1.0));
        net.audio_connect(&node, &output, 0, 0);
        Voice { node, output, input: None, error: None, last: [None; 4] }
    }

    /// The port's messages since: each `{ error }`, the latest standing.
    fn take_errors(&mut self, net: &mut dyn Net) {
        for m in net.audio_received(&self.node) {
            self.error = match &*prop(&m, "error") {
                Value::Str(e) => Some(e.clone()),
                _ => None,
            };
        }
    }

    /// `setCode(code)`: compiled by the processor (empty stops it).
    fn set_code(&mut self, net: &mut dyn Net, code: &str) {
        self.error = None;
        net.audio_post(&self.node, &options(&[("code", Value::from(code))]));
    }

    /// `setParam(name, value)`: only when it changed (`===`).
    fn set_param(&mut self, net: &mut dyn Net, i: usize, value: f64) {
        if self.last[i] == Some(value) {
            return;
        }
        self.last[i] = Some(value);
        net.audio_set(&self.node, PARAMS[i], &Value::Num(value));
    }

    /// `dispose()`: unplugged, the processor told to let go of its code, let go of; its Gain
    /// disposed.
    fn dispose(mut self, net: &mut dyn Net) {
        rewire(net, &mut self.input, &Value::Null, &self.node);
        net.audio_post(&self.node, &options(&[("dispose", Value::Bool(true))]));
        net.audio_disconnect(&self.node, None);
        net.audio_dispose(&self.output);
    }
}

/// An Audio Code's `audioCodeState`: its voice, and the code last sent (`sent`, none at first).
#[derive(Default)]
pub struct AudioCode {
    voice: Option<Voice>,
    /// Asked for this frame: made after it (`createAudioCode`'s promise lands then).
    asked: bool,
    /// Why there's no voice (`s.error`).
    failed: Option<String>,
    sent: Option<String>,
}

impl Node for AudioCode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Fails closed: only "Enable code" removes the flag.
        let disabled = ctx.controls.contains_key(CODE_DISABLED_KEY);
        // The app makes its voice after the frame that asks (the worklet loads asynchronously):
        // asked for here, made after the frame, and used from the next.
        let ready = self.voice.is_some();
        if !ready {
            // `performance.now() >= retryAt`, a time the host keeps.
            ctx.performance_now();
            if let Some(net) = ctx.net() {
                self.asked = true;
                if let Err(e) = net.audio_module(PROCESSOR) {
                    self.failed = Some(e);
                }
            }
        }
        let mut out = None;
        if ready {
            // A disabled node (imported from a file, not yet reviewed) never sends its code to run.
            let code = if disabled { String::new() } else { ctx.str("code", STARTER) };
            let audio = ctx.input("audio").clone();
            let params = PARAMS.map(|p| ctx.num(p, 0.0));
            if let Some(net) = ctx.net()
                && let Some(v) = self.voice.as_mut()
            {
                v.take_errors(net);
                if self.sent.as_deref() != Some(code.as_str()) {
                    v.set_code(net, &code);
                    self.sent = Some(code);
                }
                rewire(net, &mut v.input, &audio, &v.node);
                for (i, p) in params.into_iter().enumerate() {
                    v.set_param(net, i, p);
                }
                out = Some((audio_value(Some(v.output.clone())), v.error.clone()));
            }
        }
        let (audio, error) = out.unwrap_or_else(|| (Value::Null, self.failed.clone()));
        let error = if disabled { CODE_DISABLED_MESSAGE.to_owned() } else { error.unwrap_or_default() };
        Ok(outputs([("audio", audio), ("error", Value::Str(error))]))
    }

    /// `createAudioCode()` landing.
    fn after_frame(&mut self, net: &mut dyn Net) {
        if self.asked && net.audio_module(PROCESSOR) == Ok(true) {
            self.asked = false;
            self.failed = None;
            self.voice = Some(Voice::new(net));
        }
    }

    /// The state's `dispose`: its voice let go of.
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(v) = self.voice.take() {
            v.dispose(net);
        }
        *self = AudioCode::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<AudioCode>("audio-code")];
