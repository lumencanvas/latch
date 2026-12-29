//! The expression manager: faces, blinks and mouth shapes at a weight, and what they move.

use super::binds::Bind;
use crate::three::Three;
use latch_value::Value;
use latch_value::number::{js_max, js_min};

/// `overrideBlink` / `overrideLookAt` / `overrideMouth`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Override {
    None,
    Block,
    Blend,
}

impl Override {
    /// The schema's value: anything but `block` or `blend` overrides nothing.
    pub fn of(v: &Value) -> Override {
        match v {
            Value::Str(s) if s == "block" => Override::Block,
            Value::Str(s) if s == "blend" => Override::Blend,
            _ => Override::None,
        }
    }
}

/// `VRMExpression`: a face (or a mouth shape, a blink) at a weight.
#[derive(Debug)]
pub struct Expression {
    pub name: String,
    pub weight: f64,
    pub is_binary: bool,
    pub override_blink: Override,
    pub override_look_at: Override,
    pub override_mouth: Override,
    pub binds: Vec<Bind>,
}

impl Expression {
    /// `outputWeight`.
    fn output_weight(&self) -> f64 {
        if self.is_binary { if self.weight > 0.5 { 1.0 } else { 0.0 } } else { self.weight }
    }

    fn override_amount(&self, o: Override) -> f64 {
        match o {
            Override::Block => {
                if 0.0 < self.output_weight() {
                    1.0
                } else {
                    0.0
                }
            }
            Override::Blend => self.output_weight(),
            Override::None => 0.0,
        }
    }
}

const BLINKS: [&str; 3] = ["blink", "blinkLeft", "blinkRight"];
const LOOKS: [&str; 4] = ["lookLeft", "lookRight", "lookUp", "lookDown"];
const MOUTHS: [&str; 5] = ["aa", "ee", "ih", "oh", "ou"];

/// `VRMExpressionManager`: the expressions in the order registered.
#[derive(Debug, Default)]
pub struct Expressions {
    pub list: Vec<Expression>,
}

impl Expressions {
    /// `getExpression(name)`: the last registered under it (`_expressionMap`).
    fn find(&mut self, name: &str) -> Option<&mut Expression> {
        self.list.iter_mut().rev().find(|e| e.name == name)
    }

    /// `setValue(name, weight)`: saturated; an unknown name does nothing.
    pub fn set_value(&mut self, name: &str, weight: f64) {
        if let Some(e) = self.find(name) {
            // `Math.max(Math.min(value, 1), 0)`.
            e.weight = js_max(js_min(weight, 1.0), 0.0);
        }
    }

    /// `update()`: every bind cleared, then each expression's weight added in order,
    /// scaled down by what the others override.
    pub fn update(&self, three: &mut Three) {
        let (mut blink, mut look, mut mouth) = (1.0_f64, 1.0_f64, 1.0_f64);
        for e in &self.list {
            blink -= e.override_amount(e.override_blink);
            look -= e.override_amount(e.override_look_at);
            mouth -= e.override_amount(e.override_mouth);
        }
        let (blink, look, mouth) = (blink.max(0.0), look.max(0.0), mouth.max(0.0));
        for e in &self.list {
            for b in &e.binds {
                b.clear(three);
            }
        }
        for e in &self.list {
            let mut multiplier = 1.0;
            if BLINKS.contains(&e.name.as_str()) {
                multiplier *= blink;
            }
            if LOOKS.contains(&e.name.as_str()) {
                multiplier *= look;
            }
            if MOUTHS.contains(&e.name.as_str()) {
                multiplier *= mouth;
            }
            let mut actual = e.output_weight() * multiplier;
            if e.is_binary && actual < 1.0 {
                actual = 0.0;
            }
            for b in &e.binds {
                b.apply(three, actual);
            }
        }
    }
}
