//! The debug nodes that run without a screen: `monitorExecutor`, `oscilloscopeExecutor`,
//! `equalizerExecutor`, `graphExecutor` and `consoleExecutor` in
//! packages/engine-ts/src/executors/debug.ts. Their views draw from these outputs; Console prints
//! through the host.

use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::to_js_string;
use latch_value::{Map, Value, js_lt, json, strict_eq};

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

/// An analyser a node keeps on its audio input (`scopeAnalyzers`, `eqAnalyzers`): made at the
/// first audio and again for each new one, the old one let go (`disposeAnalyzer`).
#[derive(Default)]
struct Analyser {
    /// The analyser, and the audio it was last fed (kept when feeding a new one threw, as the app
    /// keeps it).
    node: Option<String>,
    prev: Option<String>,
}

impl Analyser {
    /// `disposeAnalyzer(node, prevAudio)`: the analyser unfed and disposed.
    fn release(&mut self, net: &mut dyn Net) {
        if let Some(n) = self.node.take() {
            if let Some(p) = &self.prev {
                net.audio_disconnect(p, Some(&n));
            }
            net.audio_dispose(&n);
        }
    }

    /// Read on `source` (`audio.connect` on what isn't an audio node throws, once the new
    /// analyser, a `kind` of `size`, is made): `size` values, or `silent` with no audio host.
    fn read(
        &mut self,
        ctx: &mut Ctx<'_>,
        source: Option<&str>,
        kind: &str,
        size: usize,
        silent: f64,
    ) -> Result<Vec<f64>, NodeError> {
        let Some(net) = ctx.net() else { return Ok(vec![silent; size]) };
        if self.node.is_none() || source.is_none() || self.prev.as_deref() != source {
            self.release(net);
            let n = net.audio_new(kind, &Value::Num(size as f64));
            self.node = Some(n.clone());
            let Some(src) = source else { return Err(NodeError::new("audio.connect is not a function")) };
            net.audio_connect(src, &n, 0, 0);
            self.prev = Some(src.to_owned());
        }
        let n = self.node.clone().unwrap_or_default();
        Ok(net.audio_read(&n, size))
    }

    /// No audio: let go.
    fn off(&mut self, ctx: &mut Ctx<'_>) {
        if self.node.is_some()
            && let Some(net) = ctx.net()
        {
            self.release(net);
        }
        self.node = None;
        self.prev = None;
    }

    /// Stop or delete.
    fn dispose(&mut self, net: &mut dyn Net) {
        self.release(net);
        self.prev = None;
    }
}

/// `audio && typeof audio === 'object' && 'connect' in audio`: an audio node (its name), or an
/// object that only looks like one (`Some(None)`).
fn audio_like(audio: &Value) -> Option<Option<&str>> {
    match crate::audio::audio_node(audio) {
        Some(n) => Some(Some(n)),
        None if matches!(audio, Value::Object(o) if o.contains_key("connect")) => Some(None),
        None => None,
    }
}

/// `oscilloscope` (packages/engine-ts/src/executors/debug.ts): a number signal for its view to plot, or an audio
/// input's waveform, read from an analyser (`Tone.Waveform(256)`) it keeps on that input.
#[derive(Default)]
pub struct Oscilloscope {
    scope: Analyser,
}

impl Node for Oscilloscope {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        if let Some(source) = audio_like(&audio) {
            let samples = self.scope.read(ctx, source, "Waveform", 256, 0.0)?;
            return Ok(outputs([
                ("_input_waveform", Value::array(samples.into_iter().map(Value::Num).collect())),
                ("_input_signal", Value::Null),
                ("_mode", Value::from("audio")),
            ]));
        }
        self.scope.off(ctx);
        let signal = match ctx.input("signal") {
            v if v.is_nullish() => Value::Num(0.0),
            v => v.clone(),
        };
        Ok(outputs([("_input_signal", signal), ("_input_waveform", Value::Null), ("_mode", Value::from("signal"))]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.scope.dispose(net);
    }
}

/// `equalizer` (packages/engine-ts/src/executors/debug.ts): its audio input's spectrum, for its view's bars, from
/// a 1024-bin FFT it keeps on that input.
#[derive(Default)]
pub struct Equalizer {
    fft: Analyser,
}

impl Node for Equalizer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        if let Some(source) = audio_like(&audio) {
            let bins = self.fft.read(ctx, source, "FFT", 1024, f64::NEG_INFINITY)?;
            return Ok(outputs([("_fft_data", Value::array(bins.into_iter().map(Value::Num).collect()))]));
        }
        self.fft.off(ctx);
        Ok(outputs([("_fft_data", Value::Null)]))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.fft.dispose(net);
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

/// Version 2: how many points a node with no count of its own has. Its view drew three then, and
/// only the first was ever plotted.
fn migrate_graph(data: &Map, from: u32) -> Map {
    let mut out = data.clone();
    if from < 2 && matches!(data.get("pointCount"), None | Some(Value::Undefined)) {
        out.insert("pointCount".into(), Value::Num(3.0));
    }
    out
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
    Ported::new::<Graph>("graph").no_outputs("its points are for its own view").migrate(migrate_graph),
    Ported::new::<Monitor>("monitor"),
    Ported::new::<Oscilloscope>("oscilloscope").no_outputs("its outputs are for its own view"),
    Ported::new::<Equalizer>("equalizer").no_outputs("its outputs are for its own view"),
]];
