//! Custom nodes written in JavaScript or TypeScript (`custom-nodes/<package>/executor.js` or
//! `executor.ts`, beside its `definition.json`): what src/renderer/services/customNodes does in
//! the app. The executor is compiled as `compileExecutor` compiles it (`custom.js`) and called
//! each frame with the app's `ExecutionContext`, in the node's own QuickJS runtime, under the same
//! limits as a Function node's code ([`crate::code::MEMORY_LIMIT`], [`crate::code::TIME_LIMIT`]).
//!
//! As in the app: an error thrown or rejected is the node's; a returned object's entries are the
//! outputs, a `Map` as it is, nothing none, and anything else an error; an async executor's promise
//! is waited for. Natively an executor has no host globals (no `fetch`, timers or DOM: a promise
//! that would never settle is an error too) and `ctx.connection()` is `null`. An
//! `executor.ts` comes here with its types stripped (`latch-custom`).

use std::sync::Arc;

use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Map, Value};
use rquickjs::object::Property;
use rquickjs::{Array, Context, Function, Object, Runtime};

use crate::code::{MEMORY_LIMIT, TIME_LIMIT};
use crate::js::{bridge, from_js, message, pairs, to_js};
use crate::limit::Limit;
use crate::quickjs::code::math;
use crate::{canvas, host, three};

const CUSTOM: &str = include_str!("custom.js");
/// Where the runtime keeps the compiled executor. Read-only.
const RUN_GLOBAL: &str = "__latchCustom";
/// A promise with no job left that could settle it.
const NEVER: &str = "it waits for something that never comes (a native node has no fetch or timers)";

/// A custom node's executor: its code (JavaScript) and its definition, as `definition.json` has it.
#[derive(Debug, Clone)]
pub struct CustomCode {
    pub code: Arc<str>,
    pub definition: Value,
}

impl CustomCode {
    /// The executor of a package, compiled once to report what `compileExecutor` reports (a
    /// package that doesn't compile isn't loaded).
    pub fn new(code: impl Into<Arc<str>>, definition: Value) -> Result<CustomCode, String> {
        let custom = CustomCode { code: code.into(), definition };
        Engine::new(&custom).map(drop)?;
        Ok(custom)
    }

    /// A node of this type.
    pub fn node(&self) -> CustomNode {
        CustomNode { code: self.clone(), engine: None }
    }
}

/// One node of a custom type.
pub struct CustomNode {
    code: CustomCode,
    engine: Option<Engine>,
}

struct Engine {
    limit: Limit,
    context: Context,
    _runtime: Runtime,
}

impl Engine {
    fn new(custom: &CustomCode) -> Result<Engine, String> {
        let (runtime, context) = crate::js::runtime(MEMORY_LIMIT).map_err(|e| e.to_string())?;
        let limit = Limit::of(&runtime);
        // Compiling has the frame's time too (top-level code runs as it compiles).
        let made = limit.within(TIME_LIMIT, || {
            context.with(|js| {
                let made = (|| -> rquickjs::Result<()> {
                    host::install(&js)?;
                    canvas::install(&js)?;
                    three::install(&js)?;
                    let make: Function = js.eval(CUSTOM)?;
                    let makers: Object = make.call((math(&js)?,))?;
                    let readers = Object::new(js.clone())?;
                    readers.set("num", Function::new(js.clone(), |id: String, f: f64| read(|c| c.num(&id, f), f))?)?;
                    readers
                        .set("bool", Function::new(js.clone(), |id: String, f: bool| read(|c| c.bool(&id, f), f))?)?;
                    readers.set(
                        "str",
                        Function::new(js.clone(), |id: String, f: String| read(|c| c.str(&id, &f), f.clone()))?,
                    )?;
                    readers.set("trig", Function::new(js.clone(), |id: String| read(|c| c.trig(&id), false))?)?;
                    readers.set("level", Function::new(js.clone(), |id: String| read(|c| c.level(&id), false))?)?;
                    let bridge = bridge(&js)?;
                    let definition = to_js(&js, &bridge, &custom.definition)?;
                    let code = rquickjs::String::from_str(js.clone(), &custom.code)?;
                    let run: Function = makers.get::<_, Function>("customNode")?.call((code, definition, readers))?;
                    js.globals().prop(RUN_GLOBAL, Property::from(run))
                })();
                made.map_err(|e| match e {
                    rquickjs::Error::Exception => message(&js.catch()),
                    e => e.to_string(),
                })
            })
        });
        made?;
        Ok(Engine { limit, context, _runtime: runtime })
    }

    /// The frame's outputs, or why there are none.
    fn run(&self, ctx: &mut Ctx<'_>) -> Result<Outputs, String> {
        let (inputs, controls, overrides, wired) = (ctx.inputs, ctx.controls, ctx.overrides, ctx.wired_outputs());
        let (node, t, dt, frame) = (ctx.node_id.to_owned(), ctx.total_time, ctx.delta_time, ctx.frame_count);
        let run = || {
            self.context.with(|js| {
                let attempt = (|| -> rquickjs::Result<Result<Outputs, String>> {
                    let bridge = bridge(&js)?;
                    let run: Function = js.globals().get(RUN_GLOBAL)?;
                    let overrides = match overrides {
                        Some(o) => pairs(&js, &bridge, o.iter())?.into_value(),
                        None => rquickjs::Value::new_null(js.clone()),
                    };
                    let wired: Vec<&str> = wired.iter().map(String::as_str).collect();
                    let args = [
                        rquickjs::String::from_str(js.clone(), &node)?.into_value(),
                        pairs(&js, &bridge, inputs.iter())?.into_value(),
                        pairs(&js, &bridge, controls.iter())?.into_value(),
                        overrides,
                        rquickjs::IntoJs::into_js(wired, &js)?,
                        rquickjs::Value::new_float(js.clone(), t),
                        rquickjs::Value::new_float(js.clone(), dt),
                        rquickjs::Value::new_float(js.clone(), frame),
                    ];
                    let mut call = rquickjs::function::Args::new(js.clone(), args.len());
                    call.push_args(args)?;
                    let out: rquickjs::Value = run.call_arg(call)?;
                    let list: Array = match out.as_promise() {
                        // Waited for: its jobs run now, within the frame's time.
                        Some(p) => match p.finish::<Array>() {
                            Ok(list) => list,
                            Err(rquickjs::Error::WouldBlock) => return Ok(Err(NEVER.to_owned())),
                            Err(e) => return Err(e),
                        },
                        None => Array::from_value(out)?,
                    };
                    let mut map = Map::new();
                    for pair in list.iter::<Array>() {
                        let pair = pair?;
                        map.insert(pair.get::<String>(0)?, from_js(&bridge, pair.get(1)?)?);
                    }
                    canvas::flush(&js)?;
                    three::flush(&js)?;
                    Ok(Ok(map))
                })();
                match attempt {
                    Ok(out) => out,
                    Err(rquickjs::Error::Exception) => {
                        let thrown = js.catch();
                        if thrown.is_uncatchable_error() || self.limit.passed() {
                            Err(format!("Stopped: the node ran longer than {} ms", TIME_LIMIT.as_millis()))
                        } else {
                            Err(message(&thrown))
                        }
                    }
                    Err(e) => Err(e.to_string()),
                }
            })
        };
        self.limit.within(TIME_LIMIT, || host::scoped(ctx, run))
    }
}

/// A reader on the frame's context; `fallback` outside one (which can't happen).
fn read<R>(f: impl FnOnce(&mut Ctx<'static>) -> R, fallback: R) -> R {
    crate::host::with(f).unwrap_or(fallback)
}

impl Node for CustomNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if self.engine.is_none() {
            self.engine = Some(Engine::new(&self.code).map_err(NodeError::new)?);
        }
        let engine = self.engine.as_ref().unwrap_or_else(|| unreachable!("just made"));
        engine.run(ctx).map_err(NodeError::new)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::outputs;

    fn custom(code: &str) -> CustomNode {
        let def = Value::Object(Arc::new([("id".to_owned(), Value::from("my-node"))].into_iter().collect()));
        CustomCode::new(code, def).expect("compiles").node()
    }

    fn run(node: &mut CustomNode, inputs: &[(&str, Value)], controls: &[(&str, Value)]) -> Outputs {
        crate::testing::run(node, inputs, controls).expect("runs")
    }

    #[test]
    fn an_executor_compiles_and_runs_as_the_app_s() {
        let mut node = custom(
            "export default function (ctx) {\n  const f = ctx.num('factor', 2)\n  return new Map([['out', ctx.inputs.get('in') * f], ['id', ctx.definition.id]])\n}",
        );
        let out = run(&mut node, &[("in", Value::Num(4.0))], &[("factor", Value::Num(3.0))]);
        assert_eq!(out, outputs([("out", Value::Num(12.0)), ("id", Value::from("my-node"))]));
        // An arrow, a plain object, ctx.str's fallback.
        let mut node = custom("export default (ctx) => ({ s: ctx.str('missing', 'none'), t: ctx.frameCount })");
        assert_eq!(run(&mut node, &[], &[])["s"], Value::from("none"));
    }

    #[test]
    fn a_scene_s_object_on_a_wire_is_three_s() {
        use latch_core::three::{Three, handle};
        let mut shared = latch_core::shared::SharedState::default();
        let three = shared.get::<Three>();
        let (group, mesh) = (three.make("Group"), three.make("Mesh"));
        three.add(group, mesh);
        let mut node = custom(
            "export default (ctx) => {\n  const m = ctx.inputs.get('in').children[0]\n  m.position.set(1, 2, 2).multiplyScalar(2)\n  m.userData.seen = (m.userData.seen ?? 0) + 1\n  return { far: m.position.length(), seen: m.userData.seen, same: m }\n}",
        );
        let mut frame = || crate::testing::run_in(&mut shared, &mut node, &[("in", handle(group))], &[]).expect("runs");
        assert_eq!(frame(), outputs([("far", Value::Num(6.0)), ("seen", Value::Num(1.0)), ("same", handle(mesh))]));
        assert_eq!(frame()["seen"], Value::Num(2.0));
        let kept = shared.get::<Three>().get(mesh).map(|m| (m.vec_num("position"), m.user_data()));
        assert_eq!(kept, Some(([2.0, 4.0, 4.0], crate::testing::map(&[("seen", Value::Num(2.0))]))));
    }

    #[test]
    fn errors_are_the_node_s_and_promises_are_waited_for() {
        let error = |code: &str| crate::testing::run(&mut custom(code), &[], &[]).unwrap_err().0;
        assert_eq!(error("export default () => { throw new Error('no') }"), "no");
        assert_eq!(error("export default () => Promise.reject(new Error('later'))"), "later");
        assert_eq!(error("export default () => 5"), "it returned a number: return an object of outputs, by port id");
        assert_eq!(
            error("export default async () => [1]"),
            "it returned an array: return an object of outputs, by port id"
        );
        assert_eq!(error("export default () => new Promise(() => {})"), NEVER);
        assert_eq!(error("export default () => { for (;;) {} }"), "Stopped: the node ran longer than 1000 ms");
        assert!(run(&mut custom("export default () => {}"), &[], &[]).is_empty());
        let mut later = custom("export default async (ctx) => { await null; return { v: await Promise.resolve(7) } }");
        assert_eq!(run(&mut later, &[], &[]), outputs([("v", Value::Num(7.0))]));
    }

    #[test]
    fn helpers_may_come_before_or_after_the_export() {
        let mut node = custom(
            ";\nconst twice = (n) => n * 2\n\nexport default function scale(ctx) {\n  return { out: twice(ctx.num('in', 0)) + bias }\n}\nconst bias = 1\n",
        );
        assert_eq!(run(&mut node, &[("in", Value::Num(4.0))], &[]), outputs([("out", Value::Num(9.0))]));
        let mut bare = custom("(ctx) => ({ out: 1 })");
        assert_eq!(run(&mut bare, &[], &[]), outputs([("out", Value::Num(1.0))]));
        let mut named = custom("function f(ctx) { return { out: 2 } }\nexport default f");
        assert_eq!(run(&mut named, &[], &[]), outputs([("out", Value::Num(2.0))]));
    }

    #[test]
    fn code_that_isn_t_an_executor_is_refused_as_compile_executor_refuses_it() {
        let def = Value::Object(Arc::new([("id".to_owned(), Value::from("x"))].into_iter().collect()));
        let e = CustomCode::new("const a = 1", def.clone()).unwrap_err();
        assert!(e.contains("Invalid executor format for node \"x\""), "{e}");
        assert!(CustomCode::new("export default function (ctx) {", def.clone()).is_err());
        let e = CustomCode::new("export default 5", def).unwrap_err();
        assert!(e.contains("must export a function"), "{e}");
    }
}
