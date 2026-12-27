//! `trigger`: `triggerExecutor` in packages/engine-ts/src/executors/input.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Map, Value, json};

#[derive(Default)]
pub struct Trigger {
    /// The Value control last frame, as it was (any value).
    prev: Option<Value>,
}

impl Node for Trigger {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pressed = ctx.control_or("value", Value::Bool(false));
        // Fires on the frame the Value control turns truthy; nothing otherwise.
        let fire = pressed.truthy() && !self.prev.as_ref().is_some_and(Value::truthy);
        self.prev = Some(pressed);
        let mut out = Outputs::new();
        if !fire {
            return Ok(out);
        }
        let output = match ctx.control_or("outputType", Value::from("boolean")) {
            Value::Str(t) if t == "number" => Value::Num(1.0),
            Value::Str(t) if t == "string" => ctx.control_or("stringValue", Value::from("")),
            // `JSON.parse` (of `String(v)` when it isn't text); a failure gives `{}`.
            Value::Str(t) if t == "json" => json::parse_value(&ctx.control_or("jsonValue", Value::from("{}")))
                .unwrap_or_else(|_| Value::object(Map::new())),
            Value::Str(t) if t == "timestamp" => Value::Num(ctx.date_now()),
            _ => Value::Bool(true),
        };
        out.insert("trigger".into(), output);
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Trigger>("trigger")];
