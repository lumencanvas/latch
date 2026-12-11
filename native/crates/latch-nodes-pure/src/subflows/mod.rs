//! The subflow nodes: src/renderer/registry/subflows/. `latch_core::expand` replaces a Subflow
//! node with its subflow's nodes before the engine runs, so these executors only pass values
//! across the boundary, gather a Replicator's lists, and report what couldn't be expanded.

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, to_js_string, to_number};

fn expand_error(ctx: &Ctx<'_>) -> Option<String> {
    match ctx.control("_expandError") {
        Value::Str(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}

/// `subflow`: it runs as itself only when it couldn't be expanded, and says why.
#[derive(Default)]
pub struct Subflow;

impl Node for Subflow {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let why = expand_error(ctx).unwrap_or_else(|| "This subflow could not run".into());
        Ok(outputs([("_error", Value::Str(why))]))
    }
}

/// `subflowDefault`: a Subflow Input's Default (saved as text) as its port's type; `''` is none.
pub fn subflow_default(raw: &Value, port_type: &str) -> Value {
    if raw.is_nullish() || matches!(raw, Value::Str(s) if s.is_empty()) {
        return Value::Undefined;
    }
    match port_type {
        "number" => {
            // `Number(String(raw).trim())`: Number trims as well.
            let n = match raw {
                Value::Num(n) => *n,
                other => to_number(&Value::Str(to_js_string(other))),
            };
            if n.is_finite() { Value::Num(n) } else { Value::Undefined }
        }
        "boolean" => Value::Bool(
            *raw == Value::Bool(true) || latch_value::number::js_trim(&to_js_string(raw)).to_lowercase() == "true",
        ),
        "trigger" => Value::Undefined,
        _ => raw.clone(),
    }
}

/// `subflow-input`: the wire into the instance's port, else the instance's own value for it, else
/// the Default; nothing at all leaves the node it feeds on its own setting.
#[derive(Default)]
pub struct SubflowInput;

impl Node for SubflowInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut wired = ctx.input("value").clone();
        let port_type = ctx.str("portType", "any");
        // A Replicator copy with Split lists on takes its own item of a wired list (an array port
        // wants the whole list).
        if let Value::Num(k) = ctx.control("_spreadIndex")
            && let Value::Array(list) = &wired
            && port_type != "array"
        {
            wired = if list.is_empty() {
                Value::Undefined
            } else {
                let i = k % list.len() as f64;
                if i >= 0.0 && i.fract() == 0.0 { list[i as usize].clone() } else { Value::Undefined }
            };
        }
        let own = ctx.control("_instanceValue");
        let value = if wired != Value::Undefined {
            wired
        } else if *own != Value::Undefined {
            own.clone()
        } else {
            subflow_default(ctx.control("defaultValue"), &port_type)
        };
        Ok(if value == Value::Undefined { Outputs::new() } else { outputs([("value", value)]) })
    }
}

/// `subflow-output`: what's wired in leaves the instance's output port.
#[derive(Default)]
pub struct SubflowOutput;

impl Node for SubflowOutput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = ctx.input("value").clone();
        Ok(if value == Value::Undefined { Outputs::new() } else { outputs([("value", value)]) })
    }
}

/// `replicator`: each output port as a list of what every copy gave, in copy order (inputs
/// `port#k`, wired by the expansion). Its ports are `_dynamicOutputs`, as saved; anything there
/// that isn't a list of ports gives no outputs (JavaScript would throw, or key them oddly).
#[derive(Default)]
pub struct Replicator;

impl Node for Replicator {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if let Some(why) = expand_error(ctx) {
            return Ok(outputs([("_error", Value::Str(why))]));
        }
        // `Number(_copies) || 0`
        let count = to_number(ctx.control("_copies"));
        let count = if count.is_nan() { 0.0 } else { count };
        let mut out = Outputs::new();
        if let Value::Array(ports) = ctx.control("_dynamicOutputs") {
            for port in ports.iter() {
                let Value::Object(p) = port else { continue };
                let id = p.get("id").map_or_else(|| "undefined".to_owned(), to_js_string);
                let mut list = Vec::new();
                let mut k = 0.0;
                while k < count {
                    list.push(ctx.input(&format!("{id}#{}", latch_value::number::number_to_string(k))).clone());
                    k += 1.0;
                }
                out.insert(id, Value::array(list));
            }
        }
        Ok(out)
    }
}

/// `copy-index`: which copy of a Replicator's subflow this is (copy 0 of 1 anywhere else).
#[derive(Default)]
pub struct CopyIndex;

impl Node for CopyIndex {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `Number(x ?? d) || d`
        let num = |v: &Value, d: f64| {
            let n = if v.is_nullish() { d } else { to_number(v) };
            if n.is_nan() || n == 0.0 { if d == 0.0 { 0.0 } else { d } } else { n }
        };
        let index = num(ctx.control("_copyIndex"), 0.0);
        let count = js_max(1.0, num(ctx.control("_copyCount"), 1.0));
        Ok(outputs([
            ("index", Value::Num(index)),
            ("count", Value::Num(count)),
            ("fraction", Value::Num(if count > 1.0 { index / (count - 1.0) } else { 0.0 })),
        ]))
    }
}
