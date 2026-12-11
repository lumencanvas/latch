//! `string-replace`: src/renderer/registry/string/string-replace/node.ts

use super::str_helpers::RegexCache;
use super::str_helpers::to_str;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::jsstr;
use latch_value::number::to_js_string;

#[derive(Default)]
pub struct StringReplace {
    regex: RegexCache,
}

impl Node for StringReplace {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        // A wired search or replace is used even when empty; otherwise the typed control, raw.
        let search = match ctx.input("search") {
            Value::Undefined => ctx.control_or("search", Value::from("")),
            v => Value::Str(to_str(v)),
        };
        let replace = match ctx.input("replace") {
            Value::Undefined => ctx.control_or("replace", Value::from("")),
            v => Value::Str(to_str(v)),
        };
        let use_regex = ctx.control_or("useRegex", Value::Bool(false)).truthy();
        let replace_all = ctx.control_or("replaceAll", Value::Bool(true)).truthy();
        if input.is_empty() || !search.truthy() {
            return Ok(outputs([("result", Value::Str(input))]));
        }
        let (search, replace) = (to_js_string(&search), to_js_string(&replace));
        let result = if use_regex {
            let flags = if replace_all { "g" } else { "" };
            match self.regex.get(&search, flags) {
                // `$1` / `$&` references are intended here.
                Ok(re) => re.replace(&input, &replace),
                Err(_) => {
                    return Ok(outputs([
                        ("_error", Value::from("Invalid regex pattern")),
                        ("result", Value::Str(input)),
                    ]));
                }
            }
        } else if replace_all {
            jsstr::split(&input, &search, None).join(&replace)
        } else {
            // The first occurrence, replaced literally (a function replacer: no `$` patterns).
            let su = jsstr::units(&input);
            match jsstr::index_of_units(&su, &jsstr::units(&search), 0) {
                Some(pos) => {
                    let mut out = su[..pos].to_vec();
                    out.extend(jsstr::units(&replace));
                    out.extend(&su[pos + jsstr::len(&search)..]);
                    jsstr::from_units(&out)
                }
                None => input,
            }
        };
        Ok(outputs([("result", Value::Str(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringReplace>("string-replace")];
