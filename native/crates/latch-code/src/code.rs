//! The code nodes, Function and Expression: `functionExecutor` and `expressionExecutor` in
//! src/renderer/engine/executors/code.ts. (Template, Counter, Toggle and
//! Value Delay run no code and live in `latch-nodes-pure`.)
//!
//! Each node gets its own QuickJS runtime, which runs the executor's body as the TypeScript has
//! it (`code.js`), so the node code sees what it sees in the browser: the same context object
//! under `with`, the same preamble shadowing the host globals, the same state across frames.
//! What differs, on purpose:
//! - **Limits.** A runtime has [`MEMORY_LIMIT`] of heap and each frame [`TIME_LIMIT`]; past
//!   either, the error output says so. In the browser a runaway loop hangs the tab.
//! - **Error messages** are QuickJS's, not V8's (`cannot read property 'x' of null` for `Cannot
//!   read properties of null (reading 'x')`): the replay compares the error output for being a
//!   message or not ([`Ported::messages`]).
//! - **Math** (`sin`, `pow`, …) comes from `latch_value::math`, the same bits on every platform,
//!   so within a few ulps of V8's, as the math nodes are.
//! - **The clock.** `Math.random`, `Date.now`, `performance.now`, `new Date()` and Date's local
//!   time (getters, setters, `new Date(y, m, …)`, `toString`) read the frame's random source,
//!   clock and zone ([`crate::host`], `clock.js`), on `latch_value::date` as V8 does it, so a DST
//!   change lands where V8's does. Still QuickJS's: `Date.parse` and `new Date(string)`, which
//!   read a string without an offset in the system's zone (the frame's, except under a replay's
//!   clock).
//! - **Globals** are QuickJS's plus `performance` and a silent `console`; there are no timers.
//!   QuickJS has no `Intl`, `structuredClone` or `TextEncoder`; `localeCompare` compares code
//!   units (`'a'.localeCompare('B')` is 1, V8 says -1), `toLocaleString` doesn't group digits,
//!   `Date#toString` has no zone name, and `toLocaleString` on a date is QuickJS's `07/01/2026,
//!   01:05:09 PM` (V8's en-US is `7/1/2026, 1:05:09 PM`). Locale is the open ICU question in the
//!   plan.
//!
//! The `_codeDisabled` trust flag works as in the browser: a node imported with its code
//! disabled never compiles it.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::js_trim;
use latch_value::{Map, Value};
use rquickjs::object::Property;
use rquickjs::{Array, Context, Ctx as Js, Function, Object, Runtime};

use crate::js::{bridge, from_js, message, pairs, to_js};
use crate::{canvas, host, three};

/// The trust flag a node imported from an untrusted file carries, and what such a node outputs as
/// its error (Audio Code's too).
pub use latch_core::trust::{CODE_DISABLED_KEY, CODE_DISABLED_MESSAGE};

/// A runtime's heap.
pub const MEMORY_LIMIT: usize = 64 << 20;
/// One frame's run of a node's code.
pub const TIME_LIMIT: Duration = Duration::from_millis(1000);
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

const CODE: &str = include_str!("code.js");

/// Where the runtime keeps the node's executor (`functionNode()` or `expressionNode()`, which
/// holds the compiled code and the state). Read-only.
const RUN_GLOBAL: &str = "__latchRun";

/// A node's runtime.
struct Engine {
    deadline: Arc<Mutex<Option<Instant>>>,
    // The runtime after the context (fields drop in order).
    context: Context,
    _runtime: Runtime,
}

impl Engine {
    fn new(executor: &str) -> rquickjs::Result<Engine> {
        let (runtime, context) = crate::js::runtime(MEMORY_LIMIT)?;
        let deadline = Arc::new(Mutex::new(None::<Instant>));
        let watch = Arc::clone(&deadline);
        runtime.set_interrupt_handler(Some(Box::new(move || {
            watch.lock().map_or(true, |d| d.is_some_and(|d| Instant::now() >= d))
        })));
        context.with(|js| -> rquickjs::Result<()> {
            host::install(&js)?;
            canvas::install(&js)?;
            three::install(&js)?;
            let math = math(&js)?;
            let make: Function = js.eval(CODE)?;
            let makers: Object = make.call((math, PREAMBLE))?;
            let run: Function = makers.get::<_, Function>(executor)?.call(())?;
            js.globals().prop(RUN_GLOBAL, Property::from(run))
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
                    let bridge = bridge(&js)?;
                    let run: Function = js.globals().get(RUN_GLOBAL)?;
                    let args = args(&js, &bridge)?;
                    let mut call = rquickjs::function::Args::new(js.clone(), args.len());
                    call.push_args(args)?;
                    let pairs: Array = run.call_arg(call)?;
                    let mut out = Map::new();
                    for pair in pairs.iter::<Array>() {
                        let pair = pair?;
                        let key: String = pair.get(0)?;
                        out.insert(key, from_js(&bridge, pair.get(1)?)?);
                    }
                    canvas::flush(&js)?;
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

/// The libm functions node code's `Math` is given (as V8 computes them, on every platform).
pub(crate) fn math<'js>(js: &Js<'js>) -> rquickjs::Result<Object<'js>> {
    let math = Object::new(js.clone())?;
    macro_rules! unary {
        ($($f:ident),*) => {$(
            math.set(stringify!($f), Function::new(js.clone(), |x: f64| latch_value::math::$f(x))?)?;
        )*};
    }
    unary!(
        acos, acosh, asin, asinh, atan, atanh, cbrt, cos, cosh, exp, expm1, log, log1p, log2, log10, sin, sinh, tan,
        tanh
    );
    math.set("atan2", Function::new(js.clone(), |y: f64, x: f64| latch_value::math::atan2(y, x))?)?;
    math.set("pow", Function::new(js.clone(), |x: f64, y: f64| latch_value::number::js_pow(x, y))?)?;
    // QuickJS's own is C's hypot, which differs from V8's by platform (Bubble Garden counted a
    // bubble more on Linux).
    math.set(
        "hypot",
        Function::new(js.clone(), |values: rquickjs::function::Rest<rquickjs::convert::Coerced<f64>>| {
            latch_value::number::js_hypot(&values.0.iter().map(|v| v.0).collect::<Vec<_>>())
        })?,
    )?;
    Ok(math)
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
        let ran = engine.call(ctx, |js, bridge| {
            let assign: Function = bridge.get("assign")?;
            let controls = controls.iter().filter(|(k, _)| *k != "code" && *k != CODE_DISABLED_KEY);
            Ok(vec![
                rquickjs::String::from_str(js.clone(), &code)?.into_value(),
                assign.call((pairs(js, bridge, inputs.iter())?,))?,
                assign.call((pairs(js, bridge, controls)?,))?,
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
        let ran = engine.call(ctx, |js, bridge| {
            let undefined = Value::Undefined;
            let abcd = Array::new(js.clone())?;
            for (i, id) in ["a", "b", "c", "d"].into_iter().enumerate() {
                abcd.set(i, to_js(js, bridge, inputs.get(id).unwrap_or(&undefined))?)?;
            }
            Ok(vec![
                to_js(js, bridge, controls.get("expression").unwrap_or(&undefined))?,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{map, run};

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
    fn math_is_v8_s_on_every_platform() {
        // Math.hypot takes any number of arguments and sums as V8 does (Kahan, scaled by the
        // largest); QuickJS's own is the platform's C hypot.
        let out = function(
            "return [Math.hypot(3, 4), Math.hypot(1, 2, 2), Math.hypot(), Math.hypot('3', [4]), Math.hypot(1, NaN, Infinity), \
             Math.hypot(0.1, 0.2), Math.acosh(1), Math.asinh(0), Math.atanh(0)]",
            &[],
        );
        let want = [5.0, 3.0, 0.0, 5.0, f64::INFINITY, latch_value::number::js_hypot(&[0.1, 0.2]), 0.0, 0.0, 0.0];
        assert_eq!(out["result"], Value::array(want.iter().map(|&n| num(n)).collect()));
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

    // What V8 gives in St. John's (testing.rs's clock), from `TZ=America/St_Johns node`.
    #[test]
    fn dates_are_on_the_frame_s_clock_and_zone() {
        let out = function(
            "return [new Date().getTime(), Date(), new Date().getHours(), new Date().getTimezoneOffset()]",
            &[],
        );
        assert_eq!(
            out["result"],
            Value::array(vec![
                num(1_800_000_000_000.0),
                Value::from("Fri Jan 15 2027 04:30:00 GMT-0330"),
                num(4.0),
                num(210.0)
            ])
        );
        // The locale strings keep QuickJS's layout (V8's en-US is 7/1/2026, 1:05:09 PM).
        let out = function(
            "const d = new Date(2026, 6, 1, 13, 5, 9); return [d.getTime(), d.toLocaleString(), d.toLocaleDateString(), \
             d.toLocaleTimeString(), new Date(-5, 0, 1).toLocaleDateString(), new Date(NaN).toLocaleString()]",
            &[],
        );
        assert_eq!(
            out["result"],
            Value::array(vec![
                num(1_782_920_109_000.0),
                Value::from("07/01/2026, 01:05:09 PM"),
                Value::from("07/01/2026"),
                Value::from("01:05:09 PM"),
                Value::from("01/01/-0005"),
                Value::from("Invalid Date"),
            ])
        );
    }

    #[test]
    fn dates_survive_node_code_replacing_the_builtins_they_use() {
        let out = function(
            "const saved = [Array.prototype.map, Function.prototype.call, Function.prototype.apply, \
               Array.prototype[Symbol.iterator], Date.prototype.setTime, Date.prototype.valueOf, Math.trunc, \
               Reflect.construct, Reflect.apply, Object.defineProperty]
             const restore = () => {
               Array.prototype.map = saved[0]; Function.prototype.call = saved[1]; Function.prototype.apply = saved[2]
               Array.prototype[Symbol.iterator] = saved[3]; Date.prototype.setTime = saved[4]
               Date.prototype.valueOf = saved[5]; Math.trunc = saved[6]; Reflect.construct = saved[7]
               Reflect.apply = saved[8]; Object.defineProperty = saved[9]
             }
             const broken = () => { throw new Error('replaced') }
             Array.prototype.map = Function.prototype.call = Function.prototype.apply = broken
             Array.prototype[Symbol.iterator] = Date.prototype.setTime = Date.prototype.valueOf = broken
             Math.trunc = Reflect.construct = Reflect.apply = Object.defineProperty = broken
             let r
             try { r = [new Date(2026, 0).getTime(), new Date(0).setHours(1), new Date(0).setYear(5), String(new Date(0))] }
             finally { restore() }
             return r",
            &[],
        );
        assert_eq!(out["error"], Value::Null);
        assert_eq!(
            out["result"],
            Value::array(vec![
                num(1_767_238_200_000.0),
                num(-68_400_000.0),
                num(-2_019_686_348_000.0),
                Value::from("Wed Dec 31 1969 20:30:00 GMT-0330"),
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
