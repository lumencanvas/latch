//! `parse-int`: src/renderer/registry/data/parse-int/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_trim, parse_int};
use latch_value::regexp::RegExp;
use std::sync::LazyLock;

static HEX: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"^([+-]?)(?:#|0x)", "i").expect("valid"));
static BIN: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"^([+-]?)0b", "i").expect("valid"));
static OCT: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"^([+-]?)0o", "i").expect("valid"));

#[derive(Default)]
pub struct ParseInt;

impl Node for ParseInt {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let raw = js_trim(&ctx.str("value", "")).to_owned();
        // Radix outside 2-36 would make every input NaN.
        let radix = js_max(2.0, js_min(36.0, ctx.num("radix", 10.0).floor()));
        // The conventional base prefixes, keeping a sign: '#ff0000' / '0x1f', '0b1010', '0o17'.
        let prefix = match radix as u32 {
            16 => Some(&*HEX),
            2 => Some(&*BIN),
            8 => Some(&*OCT),
            _ => None,
        };
        let value = prefix.map_or(raw.clone(), |re| re.replace(&raw, "$1"));
        let parsed = parse_int(&value, radix);
        if parsed.is_nan() {
            let default = ctx.control_or("default", Value::Num(0.0));
            return Ok(outputs([("result", default), ("valid", Value::Num(0.0))]));
        }
        Ok(outputs([("result", Value::Num(parsed)), ("valid", Value::Num(1.0))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ParseInt>("parse-int")];
