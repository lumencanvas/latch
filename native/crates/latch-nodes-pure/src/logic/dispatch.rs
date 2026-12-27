//! `dispatch`: packages/engine-ts/src/executors/utility.ts (dispatchExecutor, getNestedValue,
//! evaluateCondition)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_trim, number_to_string, to_js_string, to_number};
use latch_value::regexp::RegExp;
use latch_value::{Value, js_ge, js_gt, js_le, js_lt, json, object, strict_eq};

#[derive(Default)]
pub struct Dispatch;

/// `getNestedValue`: follow a dotted path through objects and arrays.
fn get_nested(obj: &Value, path: &str) -> Value {
    let mut current = obj.clone();
    for part in path.split('.') {
        if current.is_nullish() {
            return Value::Undefined;
        }
        match &current {
            Value::Array(_) | Value::Object(_) | Value::Opaque(_) | Value::Bytes(_) | Value::F32(_) => {
                current = object::get(&current, part).into_owned()
            }
            _ => return Value::Undefined,
        }
    }
    current
}

/// `evaluateCondition`, including where it throws: destructuring null or undefined, and
/// `condValue.trim()` on a value that numbers but isn't a string.
fn evaluate(test_value: &Value, condition: &Value) -> Result<bool, NodeError> {
    if condition.is_nullish() {
        // V8's message for `const { operator, value } = condition`, which the badge shows.
        let what = if *condition == Value::Null { "null" } else { "undefined" };
        return Err(NodeError::new(format!("Cannot destructure property 'operator' of 'condition' as it is {what}.")));
    }
    let prop = |k: &str| object::get(condition, k).into_owned();
    let (operator, cond_value, cond_type) = (prop("operator"), prop("value"), prop("type"));
    let op = if let Value::Str(s) = &operator { s.as_str() } else { "" };
    match op {
        "otherwise" => return Ok(true),
        "is true" => return Ok(test_value.truthy()),
        "is empty" => {
            return Ok(test_value.is_nullish()
                || matches!(test_value, Value::Str(s) if s.is_empty())
                || matches!(test_value, Value::Array(a) if a.is_empty()));
        }
        "is type" => return Ok(strict_eq(&Value::from(test_value.type_of()), &cond_value)),
        _ => {}
    }
    let numeric = cond_type.is_str("number")
        || (!to_number(&cond_value).is_nan()
            && match &cond_value {
                Value::Str(s) => !js_trim(s).is_empty(),
                _ => return Err(NodeError::new("condValue.trim is not a function")),
            });
    let (test, target) = if numeric {
        (Value::Num(to_number(test_value)), Value::Num(to_number(&cond_value)))
    } else {
        (test_value.clone(), cond_value.clone())
    };
    Ok(match op {
        "==" => strict_eq(&test, &target),
        "!=" => !strict_eq(&test, &target),
        ">" => js_gt(&test, &target),
        ">=" => js_ge(&test, &target),
        "<" => js_lt(&test, &target),
        "<=" => js_le(&test, &target),
        "contains" => to_js_string(test_value).contains(&to_js_string(&cond_value)),
        "matches regex" => {
            // `new RegExp(undefined)` is the empty pattern, which matches everything.
            let pattern = if cond_value == Value::Undefined { String::new() } else { to_js_string(&cond_value) };
            RegExp::new(&pattern, "").is_ok_and(|re| re.test(&to_js_string(test_value)))
        }
        _ => false,
    })
}

impl Node for Dispatch {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        let conditions_json = ctx.control_or("conditions", Value::from("[]"));
        let property = ctx.control_or("property", Value::from(""));
        let check_all = ctx.control_or("checkAll", Value::Bool(false)).truthy();
        let conditions = json::parse_value(&conditions_json).unwrap_or(Value::array(Vec::new()));
        let test_value = if property.truthy() {
            match &property {
                Value::Str(p) => get_nested(&value, p),
                _ => return Err(NodeError::new("path.split is not a function")),
            }
        } else {
            value.clone()
        };
        if conditions.is_nullish() {
            return Err(NodeError::new("Cannot read properties of null (reading 'length')"));
        }
        // `for (let i = 0; i < conditions.length; i++)`, over whatever the JSON held.
        let length = object::get(&conditions, "length").into_owned();
        let mut out = Outputs::new();
        let mut i = 0.0;
        while js_lt(&Value::Num(i), &length) {
            let condition = object::get(&conditions, &number_to_string(i)).into_owned();
            if evaluate(&test_value, &condition)? {
                out.insert(format!("out-{}", number_to_string(i)), value.clone());
                if !check_all {
                    break;
                }
            }
            i += 1.0;
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Dispatch>("dispatch")];
