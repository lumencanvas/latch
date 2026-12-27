//! The two nodes: `format-number` (src/renderer/registry/data/format-number/node.ts) and
//! `array-sort` (src/renderer/registry/data/array-sort/node.ts).

#[cfg(not(target_arch = "wasm32"))]
use crate::number::{NumberFormat, Style};
use latch_core::host::Collation;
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

/// `format-number`.
#[derive(Default)]
pub struct FormatNumber {
    format: Formatter,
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
            Value::Str(s) if s == "percent" => "percent",
            Value::Str(s) if s == "currency" => "currency",
            _ => "decimal",
        };
        Ok(match self.format.format(ctx, value, style, &currency, decimals, &locale) {
            Ok(text) => outputs([("result", Value::Str(text))]),
            Err(why) => outputs([("result", Value::Str(number_to_string(value))), ("_error", Value::Str(why))]),
        })
    }
}

/// `Intl.NumberFormat`, the last one made kept, as the app's node keeps its.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Default)]
struct Formatter {
    cached: Option<(String, NumberFormat)>,
}

#[cfg(not(target_arch = "wasm32"))]
impl Formatter {
    fn format(
        &mut self,
        ctx: &Ctx<'_>,
        value: f64,
        style: &str,
        currency: &str,
        decimals: f64,
        locale: &str,
    ) -> Result<String, String> {
        let key = format!("{locale}|{style}|{currency}|{decimals}|{}", ctx.locale());
        if self.cached.as_ref().is_none_or(|(k, _)| *k != key) {
            let style = match style {
                "percent" => Style::Percent,
                "currency" => Style::Currency,
                _ => Style::Decimal,
            };
            let locale = crate::resolve(locale, ctx.locale())?;
            self.cached = Some((key, NumberFormat::new(&locale, style, currency, decimals as u8)?));
        }
        let (_, f) = self.cached.as_ref().expect("cached above");
        Ok(f.format(value))
    }
}

/// The page's `Intl.NumberFormat`.
#[cfg(target_arch = "wasm32")]
#[derive(Default)]
struct Formatter;

#[cfg(target_arch = "wasm32")]
impl Formatter {
    fn format(
        &mut self,
        ctx: &mut Ctx<'_>,
        value: f64,
        style: &str,
        currency: &str,
        decimals: f64,
        locale: &str,
    ) -> Result<String, String> {
        let scripts = ctx.net().and_then(|n| n.script_host()).ok_or(latch_core::host::NO_SCRIPTS)?;
        scripts.format_number(value, style, currency, decimals, locale)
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

/// `array-sort`.
#[derive(Default)]
pub struct ArraySort;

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
            let by = if is(&sort_type, "natural") { Collation::Natural } else { Collation::Plain };
            // `undefined` is never compared, and goes last.
            let (undefined, compared): (Vec<Value>, Vec<Value>) =
                sorted.into_iter().partition(|v| matches!(v, Value::Undefined));
            let texts: Vec<String> = compared.iter().map(to_js_string).collect();
            let texts: Vec<&str> = texts.iter().map(String::as_str).collect();
            let locale = ctx.locale().to_owned();
            sorted = crate::order(ctx.net(), &locale, by, sign < 0.0, &texts)
                .into_iter()
                .map(|i| compared[i].clone())
                .chain(undefined)
                .collect();
        }
        Ok(outputs([("result", Value::array(sorted))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<FormatNumber>("format-number"), Ported::new::<ArraySort>("array-sort")];
