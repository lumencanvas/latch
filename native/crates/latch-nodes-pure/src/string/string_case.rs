//! `string-case`: src/renderer/registry/string/string-case/node.ts

use super::str_helpers::to_str;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::Ported;
use latch_value::Value;
use latch_value::jsstr;
use latch_value::regexp::RegExp;
use std::sync::LazyLock;

static CASE_BOUNDARY: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"(\p{Ll}|\p{N})(\p{Lu})", "gu").expect("valid"));
static ACRONYM_END: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"(\p{Lu}+)(\p{Lu}\p{Ll})", "gu").expect("valid"));
static NON_WORD: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"[^\p{L}\p{N}]+", "u").expect("valid"));
static WORD_START: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"(^|\s)(\p{L})", "gu").expect("valid"));

/// Words on case boundaries ("helloWorld", "HTTPServer"), digits→letters, and runs of
/// non-alphanumerics.
fn words(s: &str) -> Vec<String> {
    let s = CASE_BOUNDARY.replace(s, "$1 $2");
    let s = ACRONYM_END.replace(&s, "$1 $2");
    NON_WORD.split(&s, None).into_iter().flatten().filter(|w| !w.is_empty()).collect()
}

/// `w[0].toUpperCase() + w.slice(1).toLowerCase()`: on code units, so a first character outside
/// the BMP (two units, each a lone surrogate on its own) stays as it is.
fn capitalise(w: &str) -> String {
    let mut chars = w.chars();
    let Some(first) = chars.next() else { return String::new() };
    let head = if first.len_utf16() == 2 { first.to_string() } else { first.to_uppercase().collect() };
    head + &jsstr::to_lower(chars.as_str())
}

fn camel_case(s: &str) -> String {
    words(s).iter().enumerate().map(|(i, w)| if i == 0 { jsstr::to_lower(w) } else { capitalise(w) }).collect()
}

/// The first letter of each whitespace-separated word, upper-cased ("it's" → "It's").
fn title_case(s: &str) -> String {
    WORD_START.replace_with(s, |m, su| {
        let pre = m.group(su, 1).unwrap_or_default();
        let ch = m.group(su, 2).unwrap_or_default();
        jsstr::units(&(pre + &jsstr::to_upper(&ch)))
    })
}

#[derive(Default)]
pub struct StringCase;

impl Node for StringCase {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = to_str(ctx.input("input"));
        let mode = ctx.control_or("mode", Value::from("UPPER"));
        let name = if let Value::Str(s) = &mode { s.as_str() } else { "" };
        let result = match name {
            "UPPER" => jsstr::to_upper(&input),
            "lower" => jsstr::to_lower(&input),
            "Title" => title_case(&input),
            "camelCase" => camel_case(&input),
            "snake_case" => words(&input).iter().map(|w| jsstr::to_lower(w)).collect::<Vec<_>>().join("_"),
            "kebab-case" => words(&input).iter().map(|w| jsstr::to_lower(w)).collect::<Vec<_>>().join("-"),
            _ => input,
        };
        Ok(outputs([("result", Value::Str(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StringCase>("string-case")];
