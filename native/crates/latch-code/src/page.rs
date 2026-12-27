//! The nodes' engine in a page: its own, which its host lends ([`ScriptHost`]). `crate::quickjs` has
//! the same functions natively.

use latch_core::Ctx;
use latch_core::host::{NO_SCRIPTS, ScriptHost};

fn scripts<'c>(ctx: &'c mut Ctx<'_>) -> Result<&'c mut dyn ScriptHost, String> {
    ctx.net().and_then(|net| net.script_host()).ok_or_else(|| NO_SCRIPTS.to_owned())
}

pub mod code {
    use super::scripts;
    use latch_core::{Ctx, NodeError, Outputs};
    use latch_value::number::to_js_string;

    /// A node's code: the page keeps what it compiled and its state, by node, until Stop.
    #[derive(Default)]
    pub struct Code;

    fn time(ctx: &Ctx<'_>) -> [f64; 3] {
        [ctx.total_time, ctx.delta_time, ctx.frame_count]
    }

    impl Code {
        pub fn function(&mut self, ctx: &mut Ctx<'_>, code: &str) -> Result<Outputs, NodeError> {
            let (node, inputs, controls, time) = (ctx.node_id, ctx.inputs, ctx.controls, time(ctx));
            Ok(scripts(ctx).map_err(NodeError::new)?.function(node, code, inputs, controls, time))
        }

        pub fn expression(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
            // `${ctx.controls.get('expression') ?? 'a + b'}`.
            let expression = to_js_string(&ctx.control_or("expression", "a + b".into()));
            let (node, inputs, time) = (ctx.node_id, ctx.inputs, time(ctx));
            Ok(scripts(ctx).map_err(NodeError::new)?.expression(node, &expression, inputs, time))
        }
    }
}

pub mod cron {
    use super::scripts;
    use latch_core::Ctx;

    pub fn next(ctx: &mut Ctx<'_>, pattern: &str, from: f64) -> Result<Option<f64>, String> {
        scripts(ctx)?.cron_next(pattern, from)
    }
}

pub mod formats {
    use super::scripts;
    use latch_core::{Ctx, NodeError};
    use latch_value::Value;

    pub fn ready(ctx: &mut Ctx<'_>, kind: &str) -> Result<bool, String> {
        scripts(ctx)?.format_ready(kind)
    }

    pub fn call(ctx: &mut Ctx<'_>, name: &str, args: &[Value]) -> Result<Value, NodeError> {
        scripts(ctx).and_then(|s| s.format(name, args)).map_err(NodeError::new)
    }
}

pub mod structured {
    use super::scripts;
    use latch_core::Ctx;
    use latch_value::Value;

    /// A node's shape, which the page keeps by node.
    pub struct Shape {
        pub schema: Value,
    }

    impl Shape {
        pub fn new(ctx: &mut Ctx<'_>, input: &Value) -> Result<Shape, String> {
            let node = ctx.node_id;
            Ok(Shape { schema: scripts(ctx)?.shape(node, input)? })
        }

        pub fn read(&self, ctx: &mut Ctx<'_>, text: &str) -> Result<Option<(Value, Vec<String>)>, String> {
            let node = ctx.node_id;
            scripts(ctx)?.read_shaped(node, text)
        }
    }
}
