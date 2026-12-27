//! The user's code in QuickJS.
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

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use latch_core::{Ctx, NodeError, Outputs, outputs};
use latch_value::{Map, Value};
use rquickjs::object::Property;
use rquickjs::{Array, Context, Ctx as Js, Function, Object, Runtime};

use crate::code::CODE_DISABLED_KEY;
use crate::js::{bridge, from_js, message, pairs, to_js};
use crate::{canvas, host, three};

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

const CODE: &str = include_str!("../code.js");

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

/// A node's code: its runtime, made the first time it runs.
#[derive(Default)]
pub struct Code {
    engine: Option<Engine>,
}

impl Code {
    /// The Function node's `code` run once.
    pub fn function(&mut self, ctx: &mut Ctx<'_>, code: &str) -> Result<Outputs, NodeError> {
        let (inputs, controls) = (ctx.inputs, ctx.controls);
        let (t, dt, frame) = (ctx.total_time, ctx.delta_time, ctx.frame_count);
        let engine = engine(&mut self.engine, "functionNode")?;
        let ran = engine.call(ctx, |js, bridge| {
            let assign: Function = bridge.get("assign")?;
            let controls = controls.iter().filter(|(k, _)| *k != "code" && *k != CODE_DISABLED_KEY);
            Ok(vec![
                rquickjs::String::from_str(js.clone(), code)?.into_value(),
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

    /// The Expression node's `expression` run once.
    pub fn expression(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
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
