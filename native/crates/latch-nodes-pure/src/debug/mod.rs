//! The debug nodes that run without a screen: `monitorExecutor`, `oscilloscopeExecutor` and
//! `consoleExecutor` in src/renderer/engine/executors/debug.ts. Their views draw from these
//! outputs; Console prints through the host.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::to_js_string;
use latch_value::{Value, json, strict_eq};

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

/// `console`: prints `[label]` and its value through the host (`console.log` in the browser,
/// stderr natively) when the value changes, or every frame it has one with On Change off.
pub struct Console {
    /// What the last print was of (`consolePrevValues`): the value, or an object's JSON. None
    /// yet reads as `undefined`, as the map's `get` does.
    prev: Value,
}

impl Default for Console {
    fn default() -> Self {
        Console { prev: Value::Undefined }
    }
}

impl Node for Console {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        if matches!(value, Value::Undefined) {
            return Ok(Outputs::new());
        }
        let on_change = match ctx.control("logOnChange") {
            v if v.is_nullish() => true,
            v => v.truthy(),
        };
        // `typeof value === 'object'`: compared by its JSON (`undefined` when there is none). A
        // handle's JSON in the app is a texture's own, with its uuid, or a throw that leaves the
        // object itself: either way, the same handle is the same key.
        let key = match &value {
            Value::Array(_) | Value::Object(_) | Value::Bytes(_) | Value::F32(_) => {
                json::stringify(&value).map_or(Value::Undefined, Value::from)
            }
            v => v.clone(),
        };
        if !on_change || !strict_eq(&self.prev, &key) {
            self.prev = key;
            let label = match ctx.control("label") {
                v if v.is_nullish() => "Log".to_owned(),
                v => to_js_string(v),
            };
            let line = format!("[{label}]");
            match ctx.net() {
                Some(net) => net.console_log(&line, &value),
                None => eprintln!("{line} {}", latch_core::net::display(&value)),
            }
        }
        Ok(Outputs::new())
    }
}

/// This category's nodes, all in this file (one TypeScript source).
pub const NODES: &[&[Ported]] = &[&[
    Ported::new::<Console>("console").no_outputs("it prints through the host"),
    Ported::new::<Monitor>("monitor"),
    Ported::new::<Oscilloscope>("oscilloscope").no_outputs("its outputs are for its own view"),
]];
