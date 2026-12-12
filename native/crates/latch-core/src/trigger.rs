//! `engine/trigger.ts`: what counts as a trigger being high, and rising edges per input.

use latch_value::Value;
use std::collections::HashMap;

/// `isHigh`: `true` or a positive number.
pub fn is_high(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n > 0.0,
        _ => false,
    }
}

/// "Was high last time", per input key (`risingEdge`'s store, for one node).
#[derive(Debug, Default, Clone)]
pub struct EdgeState {
    high: HashMap<String, bool>,
}

impl EdgeState {
    /// `risingEdge(nodeId, key, value)`: true only on a low → high change for `key`.
    pub fn rising(&mut self, key: &str, value: &Value) -> bool {
        let high = is_high(value);
        let was = self.high.insert(key.to_owned(), high).unwrap_or(false);
        high && !was
    }
}
