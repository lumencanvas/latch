//! `engine/trigger.ts`: what counts as a trigger being high, and rising edges per input; and a
//! node's button presses (`engine/nodePresses.ts`), which its triggers take.

use latch_value::Value;
use std::collections::{HashMap, HashSet};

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
    /// Presses of the node's buttons waiting for its next frame (`engine/nodePresses.ts`).
    presses: HashSet<String>,
}

impl EdgeState {
    /// `risingEdge(nodeId, key, value)`: true only on a low → high change for `key`.
    pub fn rising(&mut self, key: &str, value: &Value) -> bool {
        let high = is_high(value);
        let was = self.high.insert(key.to_owned(), high).unwrap_or(false);
        high && !was
    }

    /// `press(nodeId, name)`: a button on the node's face, which does what its trigger input of
    /// the same name does on the node's next frame.
    pub fn press(&mut self, name: &str) {
        self.presses.insert(name.to_owned());
    }

    /// `takePress(nodeId, name)`: whether `name` was pressed since it was last taken.
    pub fn take_press(&mut self, name: &str) -> bool {
        self.presses.remove(name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Ctx;
    use latch_value::Map;

    #[test]
    fn a_press_is_a_trigger_once_and_the_edge_is_still_read() {
        let mut edges = EdgeState::default();
        edges.press("go");
        let (none, high) = (Map::new(), Map::from_iter([("go".to_owned(), Value::Bool(true))]));
        // Pressed while the input goes high: one trigger, and the edge is used up with it.
        assert!(Ctx::new(&high, &none, &mut edges).trig("go"));
        assert!(!Ctx::new(&high, &none, &mut edges).trig("go"));
        // A press waits for the frame that reads it, and is read once.
        edges.press("go");
        edges.press("stop");
        assert!(Ctx::new(&none, &none, &mut edges).trig("go"));
        assert!(!Ctx::new(&none, &none, &mut edges).trig("go"));
        assert!(Ctx::new(&none, &none, &mut edges).trig("stop"));
    }
}
