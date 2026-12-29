//! The nodes' engine in a page: its own, which its host lends ([`ScriptHost`]). `crate::quickjs` has
//! the same functions natively.

use latch_core::Ctx;
use latch_core::host::{NO_SCRIPTS, ScriptHost};
use latch_core::three::Three;

fn scripts<'c>(ctx: &'c mut Ctx<'_>) -> Result<&'c mut dyn ScriptHost, String> {
    ctx.net().and_then(|net| net.script_host()).ok_or_else(|| NO_SCRIPTS.to_owned())
}

/// The page's code run on the node's inputs: what it does to the 3D objects in them is done to the
/// flow's, and those it gives are the flow's too.
fn on_inputs<R>(ctx: &mut Ctx<'_>, run: impl FnOnce(&mut dyn ScriptHost) -> R) -> Result<R, String> {
    let inputs = ctx.inputs;
    let (three, net, _) = ctx.shared_net::<Three>();
    let net = net.ok_or_else(|| NO_SCRIPTS.to_owned())?;
    if let Some(scene) = net.scene_host() {
        scene.lend(three, inputs);
    }
    let got = run(net.script_host().ok_or_else(|| NO_SCRIPTS.to_owned())?);
    if let Some(scene) = net.scene_host() {
        scene.back(three);
    }
    Ok(got)
}

pub mod code {
    use super::on_inputs;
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
            on_inputs(ctx, |s| s.function(node, code, inputs, controls, time)).map_err(NodeError::new)
        }

        pub fn expression(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
            // `${ctx.controls.get('expression') ?? 'a + b'}`.
            let expression = to_js_string(&ctx.control_or("expression", "a + b".into()));
            let (node, inputs, time) = (ctx.node_id, ctx.inputs, time(ctx));
            on_inputs(ctx, |s| s.expression(node, &expression, inputs, time)).map_err(NodeError::new)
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
