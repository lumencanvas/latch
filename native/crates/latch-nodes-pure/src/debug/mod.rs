//! The debug nodes that run without a screen: `monitorExecutor` and `oscilloscopeExecutor` in
//! src/renderer/engine/executors/debug.ts. Their views draw from these outputs.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

/// `monitor`: the last defined value it was given, shown and passed on.
pub struct Monitor {
    last: Value,
}

impl Default for Monitor {
    fn default() -> Self {
        Monitor { last: Value::Undefined }
    }
}

impl Node for Monitor {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value");
        if *value != Value::Undefined {
            self.last = value.clone();
        }
        Ok(outputs([("display", self.last.clone()), ("value", self.last.clone())]))
    }
}

/// `oscilloscope`: a number signal for its view to plot. An audio input (an audio node, which
/// has `connect`) is drawn from a Tone.js analyser, which needs the audio engine: not native yet.
#[derive(Default)]
pub struct Oscilloscope;

impl Node for Oscilloscope {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if let Value::Object(o) = ctx.input("audio")
            && o.contains_key("connect")
        {
            return Err(NodeError(
                "the oscilloscope's audio input needs the audio engine, which isn't native yet".into(),
            ));
        }
        let signal = match ctx.input("signal") {
            v if v.is_nullish() => Value::Num(0.0),
            v => v.clone(),
        };
        Ok(outputs([("_input_signal", signal), ("_input_waveform", Value::Null), ("_mode", Value::from("signal"))]))
    }
}

/// This category's nodes, all in this file (one TypeScript source).
pub const NODES: &[&[Ported]] = &[&[
    Ported::new::<Monitor>("monitor"),
    Ported::new::<Oscilloscope>("oscilloscope").no_outputs("its outputs are for its own view"),
]];
