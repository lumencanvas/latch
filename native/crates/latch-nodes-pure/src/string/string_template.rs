//! `string-template`: src/renderer/registry/string/string-template/node.ts

use super::str_helpers::to_str;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct StringTemplate;

impl Node for StringTemplate {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let values = [ctx.input("a"), ctx.input("b"), ctx.input("c"), ctx.input("d")];
        // `(ctx.controls.get('template') as string) ?? ''` then `template.replace(...)`: a
        // template that isn't a string has no `replace`, and the executor throws.
        let template = match ctx.control("template") {
            Value::Str(s) => s.as_str(),
            Value::Undefined | Value::Null => "",
            _ => return Err(NodeError::new("template.replace is not a function")),
        };

        // `/\{([abcd])\}/g` with a function replacer: one left-to-right pass, values inserted
        // as they are (no `$&` patterns).
        let bytes = template.as_bytes();
        let mut out = String::with_capacity(template.len());
        let mut last = 0;
        let mut i = 0;
        while i + 2 < bytes.len() {
            if bytes[i] == b'{' && matches!(bytes[i + 1], b'a'..=b'd') && bytes[i + 2] == b'}' {
                out.push_str(&template[last..i]);
                out.push_str(&to_str(values[usize::from(bytes[i + 1] - b'a')]));
                i += 3;
                last = i;
            } else {
                i += 1;
            }
        }
        out.push_str(&template[last..]);
        Ok(outputs([("result", Value::Str(out))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringTemplate>("string-template")];
