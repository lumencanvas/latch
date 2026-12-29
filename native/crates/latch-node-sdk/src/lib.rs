//! A LATCH custom node in Rust. Write the node, export it, build it for the web's target, and drop
//! the module beside its `definition.json`:
//!
//! ```ignore
//! use latch_node_sdk::{Ctx, Node, json};
//!
//! #[derive(Default)]
//! struct Double;
//!
//! impl Node for Double {
//!     fn run(&mut self, ctx: &mut Ctx) -> latch_node_sdk::Value {
//!         json!({ "out": ctx.num("in", 0.0) * ctx.num("factor", 2.0) })
//!     }
//! }
//!
//! latch_node_sdk::export_node!(Double);
//! ```
//!
//! ```text
//! cargo build --release --target wasm32-unknown-unknown
//! cp target/wasm32-unknown-unknown/release/my_node.wasm custom-nodes/my-node/executor.wasm
//! ```
//!
//! (`crate-type = ["cdylib"]` in its Cargo.toml.) The desktop app and `latch run --nodes` both run
//! it, with the same ABI (`latch-custom`'s `wasm`): each node its own instance, so the struct is
//! the node's state from frame to frame. [`Ctx`]'s readers are the app's `ctx.num`, `ctx.bool`,
//! `ctx.str`, `ctx.level` and `ctx.trig`; what `run` returns, an object of output port to value,
//! is the node's outputs.

pub use serde_json::{Map, Value, json};
use std::collections::HashMap;

/// The ABI this crate writes.
pub const ABI: i32 = 1;

/// A node: one frame's outputs from its context.
pub trait Node: Default {
    /// The outputs, as an object of port to value (anything else is no outputs).
    fn run(&mut self, ctx: &mut Ctx) -> Value;
}

/// One frame of a node: the app's `ExecutionContext`.
pub struct Ctx<'a> {
    pub node_id: String,
    pub inputs: Map<String, Value>,
    pub controls: Map<String, Value>,
    /// Scene morphs and MIDI CC: they outrank a wired input.
    pub overrides: Option<Map<String, Value>>,
    /// The output ports with a wire.
    pub connected_outputs: Vec<String>,
    pub delta_time: f64,
    pub total_time: f64,
    pub frame_count: f64,
    edges: &'a mut HashMap<String, bool>,
}

impl Ctx<'_> {
    /// What `id` reads: an override, else the input (unless it's null), else the control.
    pub fn read(&self, id: &str) -> &Value {
        const NULL: &Value = &Value::Null;
        if let Some(v) = self.overrides.as_ref().and_then(|o| o.get(id)) {
            return v;
        }
        match self.inputs.get(id) {
            Some(v) if !v.is_null() => v,
            _ => self.controls.get(id).unwrap_or(NULL),
        }
    }

    /// `ctx.num`: a number, a boolean as 0/1, text through `parseFloat`; anything not finite is
    /// `fallback`.
    pub fn num(&self, id: &str, fallback: f64) -> f64 {
        let n = match self.read(id) {
            Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
            Value::Bool(b) => f64::from(u8::from(*b)),
            Value::String(s) => parse_float(s),
            _ => f64::NAN,
        };
        if n.is_finite() { n } else { fallback }
    }

    /// `ctx.bool`: text counts only as `"true"` or `"1"`.
    pub fn bool(&self, id: &str, fallback: bool) -> bool {
        match self.read(id) {
            Value::Null => fallback,
            Value::Bool(b) => *b,
            Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
            Value::String(s) => s == "true" || s == "1",
            _ => true,
        }
    }

    /// `ctx.str`: text, and numbers and booleans as text; anything else is `fallback`.
    pub fn str(&self, id: &str, fallback: &str) -> String {
        match self.read(id) {
            Value::String(s) => s.clone(),
            Value::Number(n) => match n.as_f64() {
                // `String(2)` is "2", where Rust writes 2.0.
                Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{f:.0}"),
                _ => n.to_string(),
            },
            Value::Bool(b) => b.to_string(),
            _ => fallback.to_owned(),
        }
    }

    /// `ctx.level`: whether it's high now (`true`, or a number above 0).
    pub fn level(&self, id: &str) -> bool {
        is_high(self.read(id))
    }

    /// `ctx.trig`: true on the frame it goes from low to high.
    pub fn trig(&mut self, id: &str) -> bool {
        let high = is_high(self.read(id));
        let was = self.edges.insert(id.to_owned(), high).unwrap_or(false);
        high && !was
    }
}

fn is_high(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n > 0.0),
        _ => false,
    }
}

/// JavaScript's `parseFloat`: the longest number at the start, after white space.
fn parse_float(s: &str) -> f64 {
    let s = s.trim_start();
    let (sign, rest) = match s.as_bytes().first() {
        Some(b'-') => (-1.0, &s[1..]),
        Some(b'+') => (1.0, &s[1..]),
        _ => (1.0, s),
    };
    if rest.starts_with("Infinity") {
        return sign * f64::INFINITY;
    }
    let b = rest.as_bytes();
    let digits = |mut i: usize| {
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        i
    };
    let int_end = digits(0);
    let mut end = int_end;
    if b.get(end) == Some(&b'.') {
        let frac_end = digits(end + 1);
        if frac_end > end + 1 || int_end > 0 {
            end = frac_end;
        }
    }
    if end == 0 {
        return f64::NAN;
    }
    if matches!(b.get(end), Some(b'e' | b'E')) {
        let at = end + usize::from(matches!(b.get(end + 1), Some(b'+' | b'-'))) + 1;
        let exp_end = digits(at);
        if exp_end > at {
            end = exp_end;
        }
    }
    rest[..end].parse::<f64>().map_or(f64::NAN, |n| sign * n)
}

/// What [`export_node!`] keeps: the node, the buffer the host writes into, the last outputs, and
/// the edges [`Ctx::trig`] reads.
#[doc(hidden)]
#[derive(Default)]
pub struct Runner<N: Node> {
    node: N,
    input: Vec<u8>,
    output: Vec<u8>,
    edges: HashMap<String, bool>,
}

impl<N: Node> Runner<N> {
    /// `latch_alloc`: room for the context.
    pub fn alloc(&mut self, len: i32) -> i32 {
        self.input = vec![0; usize::try_from(len).unwrap_or(0)];
        self.input.as_mut_ptr() as usize as i32
    }

    /// `latch_run`: the frame, from the context written into [`Runner::alloc`]'s room.
    pub fn run_raw(&mut self, _ptr: i32, len: i32) -> i64 {
        let len = usize::try_from(len).unwrap_or(0).min(self.input.len());
        let text = String::from_utf8_lossy(&self.input[..len]).into_owned();
        self.output = self.run_json(&text).into_bytes();
        ((self.output.as_ptr() as usize as i64) << 32) | self.output.len() as i64
    }

    /// One frame, its context and outputs as JSON.
    pub fn run_json(&mut self, context: &str) -> String {
        let c: Value = serde_json::from_str(context).unwrap_or(Value::Null);
        let object = |k: &str| c.get(k).and_then(Value::as_object).cloned();
        let number = |k: &str| c.get(k).and_then(Value::as_f64).unwrap_or(0.0);
        let mut ctx = Ctx {
            node_id: c.get("nodeId").and_then(Value::as_str).unwrap_or_default().to_owned(),
            inputs: object("inputs").unwrap_or_default(),
            controls: object("controls").unwrap_or_default(),
            overrides: object("overrides"),
            connected_outputs: c
                .get("connectedOutputs")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect())
                .unwrap_or_default(),
            delta_time: number("deltaTime"),
            total_time: number("totalTime"),
            frame_count: number("frameCount"),
            edges: &mut self.edges,
        };
        let out = self.node.run(&mut ctx);
        serde_json::to_string(&out).unwrap_or_else(|_| "{}".into())
    }
}

/// Export `$node` (a [`Node`]) as the module's executor: `latch_alloc`, `latch_run` and
/// `latch_abi`. Once per crate.
#[macro_export]
macro_rules! export_node {
    ($node:ty) => {
        ::std::thread_local! {
            static LATCH_NODE: ::std::cell::RefCell<$crate::Runner<$node>> =
                ::std::cell::RefCell::new(::std::default::Default::default());
        }

        #[unsafe(no_mangle)]
        pub extern "C" fn latch_alloc(len: i32) -> i32 {
            LATCH_NODE.with(|n| n.borrow_mut().alloc(len))
        }

        #[unsafe(no_mangle)]
        pub extern "C" fn latch_run(ptr: i32, len: i32) -> i64 {
            LATCH_NODE.with(|n| n.borrow_mut().run_raw(ptr, len))
        }

        #[unsafe(no_mangle)]
        pub extern "C" fn latch_abi() -> i32 {
            $crate::ABI
        }
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Counter {
        n: f64,
    }

    impl Node for Counter {
        fn run(&mut self, ctx: &mut Ctx) -> Value {
            if ctx.trig("reset") {
                self.n = 0.0;
            }
            self.n += ctx.num("step", 1.0);
            json!({ "count": self.n, "label": ctx.str("label", "none"), "on": ctx.bool("on", false) })
        }
    }

    #[test]
    fn a_node_keeps_its_state_and_reads_as_the_app_s_ctx_does() {
        let mut r = Runner::<Counter>::default();
        let frame = |r: &mut Runner<Counter>, inputs: &str| -> Value {
            let ctx =
                format!(r#"{{"nodeId":"n","inputs":{inputs},"controls":{{"step":2,"label":"x"}},"frameCount":1}}"#);
            serde_json::from_str(&r.run_json(&ctx)).unwrap()
        };
        assert_eq!(frame(&mut r, "{}"), json!({"count": 2.0, "label": "x", "on": false}));
        assert_eq!(frame(&mut r, r#"{"step":"3.5px","on":"1","label":null}"#)["count"], json!(5.5));
        assert_eq!(frame(&mut r, r#"{"reset":true}"#)["count"], json!(2.0));
        assert_eq!(frame(&mut r, r#"{"reset":true}"#)["count"], json!(4.0), "an edge, not a level");
        assert_eq!(frame(&mut r, r#"{"label":2.0}"#)["label"], json!("2"), "as String(2)");
    }

    #[test]
    fn parse_float_reads_as_javascript_s() {
        for (s, want) in
            [("3.5px", 3.5), ("  -2e3x", -2000.0), (".5", 0.5), ("5.", 5.0), ("1e", 1.0), ("Infinityx", f64::INFINITY)]
        {
            assert_eq!(parse_float(s), want, "{s}");
        }
        assert!(parse_float("x1").is_nan() && parse_float(".").is_nan() && parse_float("").is_nan());
    }
}
