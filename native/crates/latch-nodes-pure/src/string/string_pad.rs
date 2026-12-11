//! `string-pad`: src/renderer/registry/string/string-pad/node.ts

use super::str_helpers::to_str;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::jsstr;
use latch_value::number::{js_max, js_min, to_js_string};

#[derive(Default)]
pub struct StringPad;

impl Node for StringPad {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        // Clamped: a huge / NaN length threw or allocated gigabytes per frame.
        let length = js_max(0.0, js_min(10000.0, ctx.num("length", 10.0).floor())) as usize;
        let ch = ctx.control_or("char", Value::from(" "));
        let mode = ctx.control_or("mode", Value::from("start"));
        // `char || ' '`, then padStart / padEnd take it as `String(fill)`.
        let fill = if ch.truthy() { to_js_string(&ch) } else { " ".to_owned() };
        let result = jsstr::pad(&input, length, &fill, mode.is_str("start"));
        Ok(outputs([("result", Value::Str(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringPad>("string-pad")];
