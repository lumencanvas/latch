//! `string-match`: src/renderer/registry/string/string-match/node.ts

use super::str_helpers::RegexCache;
use super::str_helpers::to_str;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::jsstr;
use latch_value::number::to_js_string;

#[derive(Default)]
pub struct StringMatch {
    regex: RegexCache,
}

impl Node for StringMatch {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        let pattern = to_js_string(&ctx.control_or("pattern", Value::from(".*")));
        let flags = ctx.control_or("flags", Value::from(""));
        let failed = || {
            outputs([
                ("match", Value::Num(0.0)),
                ("groups", Value::array(Vec::new())),
                ("fullMatch", Value::from("")),
                ("_error", Value::from("Invalid regex pattern")),
            ])
        };
        // `flags.replace(/g/g, '')` throws for flags that aren't a string; either way, caught.
        let Value::Str(flags) = flags else { return Ok(failed()) };
        // Without g: one match and its groups.
        let flags = flags.replace('g', "");
        let Ok(re) = self.regex.get(&pattern, &flags) else { return Ok(failed()) };
        let su = jsstr::units(&input);
        Ok(match re.exec(&su) {
            Some(m) => {
                let groups =
                    (1..=m.captures.len()).map(|i| m.group(&su, i).map_or(Value::Undefined, Value::Str)).collect();
                let full = m.group(&su, 0).unwrap_or_default();
                outputs([("match", Value::Num(1.0)), ("groups", Value::array(groups)), ("fullMatch", Value::Str(full))])
            }
            None => outputs([
                ("match", Value::Num(0.0)),
                ("groups", Value::array(Vec::new())),
                ("fullMatch", Value::from("")),
            ]),
        })
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringMatch>("string-match")];
