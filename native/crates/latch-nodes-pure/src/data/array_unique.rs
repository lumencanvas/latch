//! `array-unique`: src/renderer/registry/data/array-unique/node.ts

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::json::stringify;
use std::collections::HashSet;

/// A primitive under SameValueZero: NaN equals NaN, and 0 equals -0.
#[derive(PartialEq, Eq, Hash)]
enum Prim {
    Undefined,
    Null,
    Bool(bool),
    Num(u64),
    Str(String),
}

impl Prim {
    fn of(v: &Value) -> Prim {
        match v {
            Value::Null => Prim::Null,
            Value::Bool(b) => Prim::Bool(*b),
            Value::Num(n) if n.is_nan() => Prim::Num(f64::NAN.to_bits()),
            Value::Num(n) => Prim::Num((n + 0.0).to_bits()),
            Value::Str(s) => Prim::Str(s.clone()),
            _ => Prim::Undefined,
        }
    }
}

#[derive(Default)]
pub struct ArrayUnique;

impl Node for ArrayUnique {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let Value::Array(items) = ctx.input("array") else {
            return Ok(outputs([("result", Value::array(Vec::new()))]));
        };
        // Primitives by SameValueZero; plain arrays and objects by their JSON, in a key space of
        // their own. Opaque values are only ever equal to themselves, which can't be told here.
        let mut seen_prim: HashSet<Prim> = HashSet::new();
        let mut seen_json: HashSet<String> = HashSet::new();
        // A Uint8Array isn't plain data: one is a duplicate only of itself (the same allocation).
        let mut seen_bytes: Vec<&std::sync::Arc<Vec<u8>>> = Vec::new();
        let mut seen_f32: Vec<&std::sync::Arc<Vec<f32>>> = Vec::new();
        let result: Vec<Value> = items
            .iter()
            .filter(|item| match item {
                Value::Array(_) | Value::Object(_) => seen_json.insert(stringify(item).unwrap_or_default()),
                Value::Opaque(_) => true,
                Value::Bytes(b) => {
                    let dup = seen_bytes.iter().any(|s| std::sync::Arc::ptr_eq(s, b));
                    if !dup {
                        seen_bytes.push(b);
                    }
                    !dup
                }
                Value::F32(f) => {
                    let dup = seen_f32.iter().any(|s| std::sync::Arc::ptr_eq(s, f));
                    if !dup {
                        seen_f32.push(f);
                    }
                    !dup
                }
                other => seen_prim.insert(Prim::of(other)),
            })
            .cloned()
            .collect();
        Ok(outputs([("result", Value::array(result))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ArrayUnique>("array-unique")];
