//! The debug nodes that run without a screen: `monitorExecutor`, `oscilloscopeExecutor`,
//! `graphExecutor` and `consoleExecutor` in src/renderer/engine/executors/debug.ts. Their views
//! draw from these outputs; Console prints through the host.

use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::to_js_string;
use latch_value::{Value, js_lt, json, strict_eq};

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

/// `oscilloscope` (engine/executors/debug.ts): a number signal for its view to plot, or an audio
/// input's waveform, read from an analyser (`Tone.Waveform(256)`) it keeps on that input.
#[derive(Default)]
pub struct Oscilloscope {
    /// `scopeAnalyzers`' entry: the analyser, and the audio it was last fed (kept when feeding a
    /// new one threw, as the app keeps it).
    waveform: Option<String>,
    prev: Option<String>,
}

/// The analyser's samples.
const WAVEFORM_SIZE: usize = 256;

impl Oscilloscope {
    /// `disposeAnalyzer(waveform, prevAudio)`: the analyser unfed and disposed.
    fn release(&mut self, net: &mut dyn Net) {
        if let Some(w) = self.waveform.take() {
            if let Some(p) = &self.prev {
                net.audio_disconnect(p, Some(&w));
            }
            net.audio_dispose(&w);
        }
    }
}

impl Node for Oscilloscope {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        let source = crate::audio::audio_node(&audio).map(str::to_owned);
        // `audio && typeof audio === 'object' && 'connect' in audio`.
        if source.is_some() || matches!(&audio, Value::Object(o) if o.contains_key("connect")) {
            let samples = match ctx.net() {
                Some(net) => {
                    if self.waveform.is_none() || source.is_none() || self.prev != source {
                        self.release(net);
                        let w = net.audio_new("Waveform", &Value::Num(WAVEFORM_SIZE as f64));
                        self.waveform = Some(w.clone());
                        let Some(src) = &source else {
                            return Err(NodeError::new("audio.connect is not a function"));
                        };
                        net.audio_connect(src, &w, 0, 0);
                        self.prev = Some(src.clone());
                    }
                    let w = self.waveform.clone().unwrap_or_default();
                    net.audio_read(&w, WAVEFORM_SIZE)
                }
                // No audio host: a silent analyser.
                None => vec![0.0; WAVEFORM_SIZE],
            };
            let samples = samples.into_iter().map(Value::Num).collect();
            return Ok(outputs([
                ("_input_waveform", Value::array(samples)),
                ("_input_signal", Value::Null),
                ("_mode", Value::from("audio")),
            ]));
        }
        // Audio unwired: the analyser let go.
        if self.waveform.is_some()
            && let Some(net) = ctx.net()
        {
            self.release(net);
        }
        self.waveform = None;
        self.prev = None;
        let signal = match ctx.input("signal") {
            v if v.is_nullish() => Value::Num(0.0),
            v => v.clone(),
        };
        Ok(outputs([("_input_signal", signal), ("_input_waveform", Value::Null), ("_mode", Value::from("signal"))]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.release(net);
        self.prev = None;
    }
}

/// `graph`: each point's X and Y for its view to plot (`_point<i>_x`, `_point<i>_y`), for every
/// count below Points as JavaScript's `<` compares them (`'2'` is 2, `2.5` makes three). Like the
/// app, it doesn't bound Points: the editor keeps it to 1–8.
#[derive(Default)]
pub struct Graph;

impl Node for Graph {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `(ctx.controls.get('pointCount') as number) ?? 1`.
        let count = match ctx.controls.get("pointCount") {
            Some(v) if !v.is_nullish() => v.clone(),
            _ => Value::Num(1.0),
        };
        // `(ctx.inputs.get(id) as number) ?? 0`.
        let at = |id: String| match ctx.inputs.get(&id) {
            Some(v) if !v.is_nullish() => v.clone(),
            _ => Value::Num(0.0),
        };
        let mut out = Outputs::new();
        let mut i = 0u64;
        while js_lt(&Value::Num(i as f64), &count) {
            out.insert(format!("_point{i}_x"), at(format!("x{i}")));
            out.insert(format!("_point{i}_y"), at(format!("y{i}")));
            i += 1;
        }
        Ok(out)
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
    Ported::new::<Graph>("graph").no_outputs("its points are for its own view"),
    Ported::new::<Monitor>("monitor"),
    Ported::new::<Oscilloscope>("oscilloscope").no_outputs("its outputs are for its own view"),
]];
