//! Native executors for LATCH's code nodes, Function and Expression: `functionExecutor` and
//! `expressionExecutor` in src/renderer/engine/executors/code.ts. (Template, Counter, Toggle and
//! Value Delay run no code and live in `latch-nodes-pure`.)
//!
//! Each node gets its own QuickJS runtime, which runs the executor's body as the TypeScript has
//! it (`glue.js`), so the node code sees what it sees in the browser: the same context object
//! under `with`, the same preamble shadowing the host globals, the same state across frames.
//! What differs, on purpose:
//! - **Limits.** A runtime has [`MEMORY_LIMIT`] of heap and each frame [`TIME_LIMIT`]; past
//!   either, the error output says so. In the browser a runaway loop hangs the tab.
//! - **Error messages** are QuickJS's, not V8's (`cannot read property 'x' of null` for `Cannot
//!   read properties of null (reading 'x')`): the replay compares the error output for being a
//!   message or not ([`Ported::messages`]).
//! - **Math** (`sin`, `pow`, …) comes from `latch_value::math`, the same bits on every platform,
//!   so within a few ulps of V8's, as the math nodes are. `Math.random`, `Date.now` and
//!   `performance.now` read the frame's random source and clock ([`host`]).
//! - **Globals** are QuickJS's plus `performance` and a silent `console`; there are no timers.
//!   QuickJS has no `Intl`, `structuredClone` or `TextEncoder`; `localeCompare` compares code
//!   units (`'a'.localeCompare('B')` is 1, V8 says -1), `toLocaleString` doesn't group digits,
//!   `Date#toString` has no zone name, and `new Date()` reads the system clock, not the frame's
//!   (`Date.now()` reads the frame's). Locale is the open ICU question in the plan.
//!
//! The `_codeDisabled` trust flag works as in the browser: a node imported with its code
//! disabled never compiles it.

mod host;

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::js_trim;
use latch_value::{Map, Value};
use rquickjs::object::Property;
use rquickjs::{Array, Context, Ctx as Js, Function, Object, Runtime, Type};

/// The trust flag a node imported from an untrusted file carries (`CODE_DISABLED_KEY`).
pub const CODE_DISABLED_KEY: &str = "_codeDisabled";

/// What a node whose code is disabled outputs as its error (`CODE_DISABLED_MESSAGE`).
pub const CODE_DISABLED_MESSAGE: &str =
    "Code disabled: this node came from an imported file. Review the code, then enable it (or edit it) to run.";

/// A runtime's heap.
pub const MEMORY_LIMIT: usize = 64 << 20;
/// One frame's run of a node's code.
pub const TIME_LIMIT: Duration = Duration::from_millis(1000);
/// The JavaScript stack.
const STACK_LIMIT: usize = 1 << 20;
/// How deep a value is followed out of the runtime; deeper is opaque, as the recorder has it.
const DEPTH: usize = 32;

/// `SANDBOX_PREAMBLE`: shadows the host globals node code shouldn't reach.
const PREAMBLE: &str = concat!(
    "const window=undefined,self=undefined,globalThis=undefined,document=undefined,",
    "fetch=undefined,XMLHttpRequest=undefined,WebSocket=undefined,EventSource=undefined,",
    "localStorage=undefined,sessionStorage=undefined,indexedDB=undefined,caches=undefined,",
    "navigator=undefined,location=undefined,history=undefined,parent=undefined,top=undefined,",
    "opener=undefined,frames=undefined,electronAPI=undefined,importScripts=undefined,",
    "Worker=undefined,SharedWorker=undefined,require=undefined,process=undefined,",
    "module=undefined,exports=undefined,global=undefined;"
);

const GLUE: &str = include_str!("glue.js");

/// Where the runtime keeps the glue's helpers, with the node's executor (`functionNode()` or
/// `expressionNode()`, which holds the compiled code and the state) as its `run`. Read-only.
const GLUE_GLOBAL: &str = "__latchGlue";

/// A node's runtime.
struct Engine {
    deadline: Arc<Mutex<Option<Instant>>>,
    // The runtime after the context (fields drop in order).
    context: Context,
    _runtime: Runtime,
}

impl Engine {
    fn new(executor: &str) -> rquickjs::Result<Engine> {
        let runtime = Runtime::new()?;
        runtime.set_memory_limit(MEMORY_LIMIT);
        runtime.set_max_stack_size(STACK_LIMIT);
        let deadline = Arc::new(Mutex::new(None::<Instant>));
        let watch = Arc::clone(&deadline);
        runtime.set_interrupt_handler(Some(Box::new(move || {
            watch.lock().map_or(true, |d| d.is_some_and(|d| Instant::now() >= d))
        })));
        let context = Context::full(&runtime)?;
        context.with(|js| -> rquickjs::Result<()> {
            let host = Object::new(js.clone())?;
            host.set("random", Function::new(js.clone(), host::random)?)?;
            host.set("dateNow", Function::new(js.clone(), host::date_now)?)?;
            host.set("performanceNow", Function::new(js.clone(), host::performance_now)?)?;
            let math = Object::new(js.clone())?;
            macro_rules! unary {
                ($($f:ident),*) => {$(
                    math.set(stringify!($f), Function::new(js.clone(), |x: f64| latch_value::math::$f(x))?)?;
                )*};
            }
            unary!(acos, asin, atan, cbrt, cos, cosh, exp, expm1, log, log1p, log2, log10, sin, sinh, tan, tanh);
            math.set("atan2", Function::new(js.clone(), |y: f64, x: f64| latch_value::math::atan2(y, x))?)?;
            math.set("pow", Function::new(js.clone(), |x: f64, y: f64| latch_value::number::js_pow(x, y))?)?;
            let make: Function = js.eval(GLUE)?;
            let glue: Object = make.call((host, math, PREAMBLE))?;
            let run: Function = glue.get::<_, Function>(executor)?.call(())?;
            glue.set("run", run)?;
            js.globals().prop(GLUE_GLOBAL, Property::from(glue))
        })?;
        Ok(Engine { deadline, context, _runtime: runtime })
    }

    /// Call the executor with the arguments `args` makes; its outputs, or `Err` with what it
    /// threw (a message) or `Ok(None)` when it ran out of time.
    fn call(
        &self,
        ctx: &mut Ctx<'_>,
        args: impl for<'js> FnOnce(&Js<'js>, &Object<'js>) -> rquickjs::Result<Vec<rquickjs::Value<'js>>>,
    ) -> Result<Option<Outputs>, String> {
        let set = |d| {
            if let Ok(mut slot) = self.deadline.lock() {
                *slot = d;
            }
        };
        set(Some(Instant::now() + TIME_LIMIT));
        let result = host::scoped(ctx, || {
            self.context.with(|js| {
                let attempt = (|| -> rquickjs::Result<Outputs> {
                    let glue: Object = js.globals().get(GLUE_GLOBAL)?;
                    let run: Function = glue.get("run")?;
                    let args = args(&js, &glue)?;
                    let mut call = rquickjs::function::Args::new(js.clone(), args.len());
                    call.push_args(args)?;
                    let pairs: Array = run.call_arg(call)?;
                    let mut out = Map::new();
                    for pair in pairs.iter::<Array>() {
                        let pair = pair?;
                        let key: String = pair.get(0)?;
                        out.insert(key, from_js(&glue, pair.get(1)?, 0)?);
                    }
                    Ok(out)
                })();
                match attempt {
                    Ok(out) => Ok(Some(out)),
                    Err(rquickjs::Error::Exception) => {
                        let thrown = js.catch();
                        if thrown.is_uncatchable_error() || self.timed_out() { Ok(None) } else { Err(message(&thrown)) }
                    }
                    Err(e) => Err(e.to_string()),
                }
            })
        });
        set(None);
        result
    }

    fn timed_out(&self) -> bool {
        self.deadline.lock().is_ok_and(|d| d.is_some_and(|d| Instant::now() >= d))
    }
}

/// What a thrown value says: an error's message, or the value as text.
fn message(thrown: &rquickjs::Value<'_>) -> String {
    if let Some(e) = thrown.as_exception() {
        return e.message().unwrap_or_default();
    }
    if let Some(s) = thrown.as_string() {
        return s.to_string_lossy().unwrap_or_default();
    }
    format!("{thrown:?}")
}

/// A value into the runtime: data as JavaScript data, anything else as an object of its class.
fn to_js<'js>(js: &Js<'js>, glue: &Object<'js>, v: &Value) -> rquickjs::Result<rquickjs::Value<'js>> {
    Ok(match v {
        Value::Undefined => rquickjs::Value::new_undefined(js.clone()),
        Value::Null => rquickjs::Value::new_null(js.clone()),
        Value::Bool(b) => rquickjs::Value::new_bool(js.clone(), *b),
        Value::Num(n) => rquickjs::Value::new_float(js.clone(), *n),
        Value::Str(s) => rquickjs::String::from_str(js.clone(), s)?.into_value(),
        Value::Array(items) => {
            let a = Array::new(js.clone())?;
            for (i, x) in items.iter().enumerate() {
                a.set(i, to_js(js, glue, x)?)?;
            }
            a.into_value()
        }
        Value::Object(map) => glue.get::<_, Function>("fromEntries")?.call((pairs(js, glue, map.iter())?,))?,
        Value::Opaque(name) => glue.get::<_, Function>("opaque")?.call((name.as_str(),))?,
        Value::Bytes(b) => {
            glue.get::<_, Function>("bytes")?.call((b.iter().map(|n| u32::from(*n)).collect::<Vec<_>>(),))?
        }
        Value::F32(f) => {
            glue.get::<_, Function>("f32s")?.call((f.iter().map(|x| f64::from(*x)).collect::<Vec<_>>(),))?
        }
    })
}

/// `[[key, value], …]` in the runtime.
fn pairs<'a, 'js>(
    js: &Js<'js>,
    glue: &Object<'js>,
    entries: impl Iterator<Item = (&'a String, &'a Value)>,
) -> rquickjs::Result<Array<'js>> {
    let out = Array::new(js.clone())?;
    for (i, (k, v)) in entries.enumerate() {
        let pair = Array::new(js.clone())?;
        pair.set(0, k.as_str())?;
        pair.set(1, to_js(js, glue, v)?)?;
        out.set(i, pair)?;
    }
    Ok(out)
}

/// A value out of the runtime, as the recorder writes it: plain data as data, anything else
/// opaque under its constructor's name.
fn from_js<'js>(glue: &Object<'js>, v: rquickjs::Value<'js>, depth: usize) -> rquickjs::Result<Value> {
    Ok(match v.type_of() {
        Type::Uninitialized | Type::Undefined => Value::Undefined,
        Type::Null => Value::Null,
        Type::Bool => Value::Bool(v.as_bool().unwrap_or(false)),
        Type::Int | Type::Float => Value::Num(v.as_number().unwrap_or(f64::NAN)),
        Type::String => Value::Str(v.as_string().map(|s| s.to_string_lossy()).transpose()?.unwrap_or_default()),
        Type::Symbol => Value::Opaque("Symbol".into()),
        Type::BigInt => Value::Opaque("BigInt".into()),
        Type::Function | Type::Constructor => Value::Opaque("Function".into()),
        _ if depth > DEPTH => Value::Opaque("object".into()),
        _ if v.is_object() => {
            let kind: String = glue.get::<_, Function>("kind")?.call((v.clone(),))?;
            match kind.as_str() {
                "array" => {
                    let a = v.as_array().cloned().unwrap_or_else(|| unreachable!("kind() said array"));
                    let mut items = Vec::with_capacity(a.len());
                    for x in a.iter::<rquickjs::Value>() {
                        items.push(from_js(glue, x?, depth + 1)?);
                    }
                    Value::array(items)
                }
                "plain" => {
                    let entries: Array = glue.get::<_, Function>("entries")?.call((v,))?;
                    let mut map = Map::new();
                    for pair in entries.iter::<Array>() {
                        let pair = pair?;
                        map.insert(pair.get(0)?, from_js(glue, pair.get(1)?, depth + 1)?);
                    }
                    Value::Object(Arc::new(map))
                }
                "bytes" => {
                    let list: Vec<u8> = glue.get::<_, Function>("byteList")?.call((v,))?;
                    Value::bytes(list)
                }
                "f32" => {
                    let list: Vec<f64> = glue.get::<_, Function>("byteList")?.call((v,))?;
                    Value::f32s(list.into_iter().map(|x| x as f32).collect())
                }
                _ => Value::Opaque(kind),
            }
        }
        _ => Value::Opaque("object".into()),
    })
}

/// Make a node's runtime the first time it runs; an error making it is the node's.
fn engine<'a>(slot: &'a mut Option<Engine>, executor: &str) -> Result<&'a Engine, NodeError> {
    if slot.is_none() {
        *slot = Some(Engine::new(executor).map_err(|e| NodeError::new(e.to_string()))?);
    }
    Ok(slot.as_ref().unwrap_or_else(|| unreachable!("just made")))
}

fn ran_too_long(fallback: Value) -> Outputs {
    let ms = TIME_LIMIT.as_millis();
    outputs([("result", fallback), ("error", Value::from(format!("Stopped: the code ran longer than {ms} ms")))])
}

/// `function`: `functionExecutor`.
#[derive(Default)]
pub struct FunctionNode {
    engine: Option<Engine>,
}

impl Node for FunctionNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `(ctx.controls.get('code') as string) ?? ''`
        let code = ctx.controls.get("code").filter(|v| !v.is_nullish()).cloned().unwrap_or_else(|| Value::from(""));
        if ctx.controls.contains_key(CODE_DISABLED_KEY) {
            return Ok(outputs([("result", Value::Null), ("error", Value::from(CODE_DISABLED_MESSAGE))]));
        }
        // `code.trim()` on anything but text throws, before the executor's try.
        let Value::Str(code) = code else { return Err(NodeError::new("code.trim is not a function")) };
        if js_trim(&code).is_empty() {
            return Ok(outputs([("result", Value::Null), ("error", Value::Null)]));
        }
        let (inputs, controls) = (ctx.inputs, ctx.controls);
        let (t, dt, frame) = (ctx.total_time, ctx.delta_time, ctx.frame_count);
        let engine = engine(&mut self.engine, "functionNode")?;
        let ran = engine.call(ctx, |js, glue| {
            let assign: Function = glue.get("assign")?;
            let controls = controls.iter().filter(|(k, _)| *k != "code" && *k != CODE_DISABLED_KEY);
            Ok(vec![
                rquickjs::String::from_str(js.clone(), &code)?.into_value(),
                assign.call((pairs(js, glue, inputs.iter())?,))?,
                assign.call((pairs(js, glue, controls)?,))?,
                rquickjs::Value::new_float(js.clone(), t),
                rquickjs::Value::new_float(js.clone(), dt),
                rquickjs::Value::new_float(js.clone(), frame),
            ])
        });
        match ran {
            Ok(Some(out)) => Ok(out),
            Ok(None) => Ok(ran_too_long(Value::Null)),
            Err(e) => Err(NodeError::new(e)),
        }
    }
}

/// `expression`: `expressionExecutor`.
#[derive(Default)]
pub struct ExpressionNode {
    engine: Option<Engine>,
}

impl Node for ExpressionNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if ctx.controls.contains_key(CODE_DISABLED_KEY) {
            return Ok(outputs([("result", Value::Num(0.0)), ("error", Value::from(CODE_DISABLED_MESSAGE))]));
        }
        let (inputs, controls) = (ctx.inputs, ctx.controls);
        let (t, dt, frame) = (ctx.total_time, ctx.delta_time, ctx.frame_count);
        let engine = engine(&mut self.engine, "expressionNode")?;
        let ran = engine.call(ctx, |js, glue| {
            let undefined = Value::Undefined;
            let abcd = Array::new(js.clone())?;
            for (i, id) in ["a", "b", "c", "d"].into_iter().enumerate() {
                abcd.set(i, to_js(js, glue, inputs.get(id).unwrap_or(&undefined))?)?;
            }
            Ok(vec![
                to_js(js, glue, controls.get("expression").unwrap_or(&undefined))?,
                abcd.into_value(),
                rquickjs::Value::new_float(js.clone(), t),
                rquickjs::Value::new_float(js.clone(), dt),
                rquickjs::Value::new_float(js.clone(), frame),
            ])
        });
        match ran {
            Ok(Some(out)) => Ok(out),
            Ok(None) => Ok(ran_too_long(Value::Num(0.0))),
            Err(e) => Err(NodeError::new(e)),
        }
    }
}

/// The ulps `Math` may differ by, as for the math nodes; the error output's text is QuickJS's.
pub const NODES: &[Ported] = &[
    Ported::new::<FunctionNode>("function").parity(Parity::Ulps(4)).messages(&["error"]),
    Ported::new::<ExpressionNode>("expression").parity(Parity::Ulps(4)).messages(&["error"]),
];

/// Every ported node of this crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    NODES.iter()
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::errors::ErrorEvents;
    use latch_core::net::NoNet;
    use latch_core::shared::SharedState;
    use latch_core::{Clock, EdgeState, Env, RandomSource};

    struct Fixed;
    impl Clock for Fixed {
        fn date_now(&mut self) -> f64 {
            1_800_000_000_000.0
        }
        fn performance_now(&mut self) -> f64 {
            1234.5
        }
    }
    struct Counting(f64);
    impl RandomSource for Counting {
        fn next_f64(&mut self) -> f64 {
            self.0 += 0.125;
            self.0
        }
    }

    fn map(pairs: &[(&str, Value)]) -> Map {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), v.clone())).collect()
    }

    fn run(node: &mut dyn Node, inputs: &[(&str, Value)], controls: &[(&str, Value)]) -> Result<Outputs, NodeError> {
        let (inputs, controls) = (map(inputs), map(controls));
        let (mut random, mut clock, errors, mut shared, mut net) =
            (Counting(0.0), Fixed, ErrorEvents::default(), SharedState::default(), NoNet);
        let mut edges = EdgeState::default();
        let env = Env {
            delta_time: 0.016,
            total_time: 2.0,
            frame_count: 7.0,
            random: &mut random,
            clock: &mut clock,
            errors: &errors,
            shared: &mut shared,
            net: &mut net,
        };
        let mut ctx = Ctx::running("n", &inputs, &controls, None, &mut edges, env);
        node.run(&mut ctx)
    }

    fn function(code: &str, inputs: &[(&str, Value)]) -> Outputs {
        run(&mut FunctionNode::default(), inputs, &[("code", Value::from(code))]).unwrap()
    }

    fn num(n: f64) -> Value {
        Value::Num(n)
    }

    #[test]
    fn a_function_computes_from_its_inputs_and_keeps_state() {
        let out = function("return inputs.a + inputs.b", &[("a", num(2.0)), ("b", num(3.0))]);
        assert_eq!(out, outputs([("result", num(5.0)), ("error", Value::Null)]));
        let mut node = FunctionNode::default();
        let code = [("code", Value::from("setState('n', getState('n', 0) + 1); return getState('n')"))];
        for want in [1.0, 2.0, 3.0] {
            assert_eq!(run(&mut node, &[], &code).unwrap()["result"], num(want));
        }
    }

    #[test]
    fn an_object_spreads_into_outputs_and_values_round_trip() {
        let out = function(
            "return { x: [1, 'a', null, { k: true }], o: inputs.a, p: inputs.p, m: new Map(), f: () => 1, neg: -0 }",
            &[
                ("a", Value::Object(Arc::new(map(&[("__proto__", num(1.0)), ("z", Value::Undefined)])))),
                ("p", Value::Opaque("Texture".into())),
            ],
        );
        assert_eq!(
            out["x"],
            Value::array(vec![
                num(1.0),
                Value::from("a"),
                Value::Null,
                Value::Object(Arc::new(map(&[("k", Value::Bool(true))])))
            ])
        );
        assert_eq!(out["o"], Value::Object(Arc::new(map(&[("__proto__", num(1.0)), ("z", Value::Undefined)]))));
        assert_eq!(out["p"], Value::Opaque("Texture".into()));
        assert_eq!(out["m"], Value::Opaque("Map".into()));
        assert_eq!(out["f"], Value::Opaque("Function".into()));
        assert!(matches!(out["neg"], Value::Num(n) if n == 0.0 && n.is_sign_negative()));
    }

    #[test]
    fn the_frame_clock_and_random_source_are_the_engine_s() {
        let out = function(
            "return [Math.random(), Math.random(), Date.now(), performance.now(), time, deltaTime, frame]",
            &[],
        );
        assert_eq!(
            out["result"],
            Value::array(vec![
                num(0.125),
                num(0.25),
                num(1_800_000_000_000.0),
                num(1234.5),
                num(2.0),
                num(0.016),
                num(7.0)
            ])
        );
    }

    #[test]
    fn math_is_the_shared_libm() {
        let out = function("return [Math.sin('1'), Math.pow(2, 0.5), Math.atan2(1, 2), String(Math.cos())]", &[]);
        assert_eq!(
            out["result"],
            Value::array(vec![
                num(latch_value::math::sin(1.0)),
                num(latch_value::number::js_pow(2.0, 0.5)),
                num(latch_value::math::atan2(1.0, 2.0)),
                Value::from("NaN"),
            ])
        );
    }

    #[test]
    fn host_globals_are_shadowed_and_errors_reach_the_error_output() {
        for g in ["window", "globalThis", "fetch", "require", "process", "setTimeout"] {
            assert_eq!(function(&format!("return typeof {g}"), &[])["result"], Value::from("undefined"), "{g}");
        }
        let out = function("return null.x", &[]);
        assert_eq!(out["result"], Value::Null);
        assert!(matches!(&out["error"], Value::Str(s) if !s.is_empty()));
        // A syntax error, and something thrown that isn't an Error.
        assert!(matches!(&function("return (", &[])["error"], Value::Str(_)));
        assert_eq!(function("throw 5", &[])["error"], Value::from("5"));
    }

    #[test]
    fn code_that_is_not_text_throws_and_empty_code_does_nothing() {
        let err = run(&mut FunctionNode::default(), &[], &[("code", num(5.0))]).unwrap_err();
        assert_eq!(err.0, "code.trim is not a function");
        assert_eq!(function("  \n", &[]), outputs([("result", Value::Null), ("error", Value::Null)]));
    }

    #[test]
    fn disabled_code_never_runs() {
        let controls = [("code", Value::from("while (true) {}")), (CODE_DISABLED_KEY, Value::Bool(false))];
        let out = run(&mut FunctionNode::default(), &[], &controls).unwrap();
        assert_eq!(out, outputs([("result", Value::Null), ("error", Value::from(CODE_DISABLED_MESSAGE))]));
        let controls = [("expression", Value::from("a")), (CODE_DISABLED_KEY, Value::Bool(true))];
        let out = run(&mut ExpressionNode::default(), &[], &controls).unwrap();
        assert_eq!(out, outputs([("result", num(0.0)), ("error", Value::from(CODE_DISABLED_MESSAGE))]));
    }

    #[test]
    fn a_runaway_loop_stops_at_the_time_limit_and_the_node_runs_again() {
        let mut node = FunctionNode::default();
        let start = Instant::now();
        let out = run(&mut node, &[], &[("code", Value::from("while (true) {}"))]).unwrap();
        assert!(start.elapsed() < TIME_LIMIT * 3);
        assert_eq!(out["result"], Value::Null);
        assert!(matches!(&out["error"], Value::Str(s) if s.starts_with("Stopped")));
        // Its own try/catch can't keep it going.
        let out = run(&mut node, &[], &[("code", Value::from("for (;;) { try { for (;;) {} } catch {} }"))]).unwrap();
        assert!(matches!(&out["error"], Value::Str(s) if s.starts_with("Stopped")));
        assert_eq!(run(&mut node, &[], &[("code", Value::from("return 1"))]).unwrap()["result"], num(1.0));
    }

    #[test]
    fn memory_is_limited() {
        let out = function("const a = []; for (;;) a.push(new Array(1e5).fill(1))", &[]);
        assert_eq!(out["result"], Value::Null);
        assert!(matches!(&out["error"], Value::Str(s) if !s.is_empty()), "{out:?}");
    }

    #[test]
    fn an_expression_reads_a_to_d_and_its_helpers() {
        let mut node = ExpressionNode::default();
        let controls = [("expression", Value::from("mod(a, 3) + smoothstep(0, 1, b) + t"))];
        let out = run(&mut node, &[("a", num(-1.0)), ("b", num(0.5))], &controls).unwrap();
        assert_eq!(out, outputs([("result", num(2.0 + 0.5 + 2.0)), ("error", Value::Null)]));
        // The default, and a result that isn't a number.
        assert_eq!(run(&mut node, &[("a", num(1.0)), ("b", num(2.0))], &[]).unwrap()["result"], num(3.0));
        let out = run(&mut node, &[], &[("expression", Value::from("'x'"))]).unwrap();
        assert_eq!(out, outputs([("result", num(0.0)), ("error", Value::Null)]));
        let out = run(&mut node, &[], &[("expression", Value::from("a +"))]).unwrap();
        assert_eq!(out["result"], num(0.0));
        assert!(matches!(&out["error"], Value::Str(_)));
    }
}
