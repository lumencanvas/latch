//! The two nodes: `format-number` (src/renderer/registry/data/format-number/node.ts) and
//! `array-sort` (src/renderer/registry/data/array-sort/node.ts).

use crate::collate::Collator;
use crate::number::{NumberFormat, Style};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_trim, number_to_string, string_to_number, to_js_string};
use latch_value::sort::sort_values_by;

/// `(ctx.controls.get(id) as string) ?? fallback` then `.trim()`: anything but a string throws as
/// V8 does.
fn trimmed(ctx: &Ctx<'_>, id: &str, fallback: &str, expression: &str) -> Result<String, NodeError> {
    match ctx.control_or(id, Value::from(fallback)) {
        Value::Str(s) => Ok(js_trim(&s).to_owned()),
        _ => Err(NodeError::new(format!("{expression}.trim is not a function"))),
    }
}

/// `format-number`: the cached formatter is rebuilt when its key changes, as the app's is.
#[derive(Default)]
pub struct FormatNumber {
    cached: Option<(String, NumberFormat)>,
}

impl Node for FormatNumber {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.num("value", 0.0);
        let style = ctx.control_or("style", Value::from("decimal"));
        let currency = trimmed(ctx, "currency", "USD", "(ctx.controls.get(...) ?? \"USD\")")?;
        let currency = if currency.is_empty() { "USD".to_owned() } else { currency };
        let decimals = js_max(0.0, js_min(20.0, ctx.num("decimals", 2.0).floor()));
        let locale = trimmed(ctx, "locale", "", "(ctx.controls.get(...) ?? \"\")")?;
        let style = match &style {
            Value::Str(s) if s == "percent" => Style::Percent,
            Value::Str(s) if s == "currency" => Style::Currency,
            _ => Style::Decimal,
        };
        let key = format!("{locale}|{style:?}|{currency}|{decimals}|{}", ctx.locale());
        if self.cached.as_ref().is_none_or(|(k, _)| *k != key) {
            let made = crate::resolve(&locale, ctx.locale())
                .and_then(|l| NumberFormat::new(&l, style, &currency, decimals as u8));
            match made {
                Ok(f) => self.cached = Some((key, f)),
                Err(why) => {
                    return Ok(outputs([("result", Value::Str(number_to_string(value))), ("_error", Value::Str(why))]));
                }
            }
        }
        let (_, f) = self.cached.as_ref().expect("cached above");
        Ok(outputs([("result", Value::Str(f.format(value)))]))
    }
}

/// `toSortNumber`: a finite number for a number or a numeric string.
fn sort_number(v: &Value) -> Option<f64> {
    let n = match v {
        Value::Num(n) => *n,
        Value::Str(s) if !js_trim(s).is_empty() => string_to_number(s),
        _ => return None,
    };
    n.is_finite().then_some(n)
}

/// `array-sort`. The collators are the module's, made once in the default locale.
#[derive(Default)]
pub struct ArraySort {
    collators: Option<(String, Collator, Collator)>,
}

impl Node for ArraySort {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let Value::Array(array) = ctx.input("array") else {
            return Ok(outputs([("result", Value::array(Vec::new()))]));
        };
        let array = array.clone();
        let direction = ctx.control_or("direction", Value::from("ascending"));
        let sort_type = ctx.control_or("type", Value::from("auto"));
        let is = |v: &Value, s: &str| matches!(v, Value::Str(x) if x == s);
        // (`array.length > 0`, which the app checks too, changes nothing: an empty array sorts the
        // same either way.)
        let numeric =
            is(&sort_type, "numeric") || (is(&sort_type, "auto") && array.iter().all(|v| sort_number(v).is_some()));
        let sign = if is(&direction, "descending") { -1.0 } else { 1.0 };
        let mut sorted: Vec<Value> = array.iter().cloned().collect();
        if numeric {
            sort_values_by(&mut sorted, |a, b| match (sort_number(a), sort_number(b)) {
                (Some(x), Some(y)) => sign * (x - y),
                (None, None) => 0.0,
                (None, Some(_)) => 1.0,
                (Some(_), None) => -1.0,
            });
        } else {
            let locale = ctx.locale();
            if self.collators.as_ref().is_none_or(|(l, ..)| l != locale) {
                let resolved = crate::resolve("", locale).expect("the default locale resolves");
                self.collators =
                    Some((locale.to_owned(), Collator::new(&resolved, false), Collator::new(&resolved, true)));
            }
            let (_, plain, natural) = self.collators.as_ref().expect("made above");
            let collator = if is(&sort_type, "natural") { natural } else { plain };
            sort_values_by(&mut sorted, |a, b| {
                sign * collator.compare(&to_js_string(a), &to_js_string(b)) as i8 as f64
            });
        }
        Ok(outputs([("result", Value::array(sorted))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<FormatNumber>("format-number"), Ported::new::<ArraySort>("array-sort")];
