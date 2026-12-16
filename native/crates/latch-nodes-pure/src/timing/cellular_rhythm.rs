//! `cellular-rhythm`: src/renderer/registry/timing/cellular-rhythm/node.ts

use super::theory::{clamp, pulse};
use crate::bellows::automata::{ElementaryCa, Init};
use crate::bellows::prng::Rng;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_round, number_to_string};

#[derive(Default)]
pub struct CellularRhythm {
    ca: Option<ElementaryCa>,
    sig: String,
    step: usize,
    /// False until the first clock edge after a build: that edge plays step 0 of generation 0.
    started: bool,
}

impl Node for CellularRhythm {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let rule = clamp(js_round(ctx.num("rule", 110.0)), 0.0, 255.0);
        let width = clamp(js_round(ctx.num("width", 16.0)), 4.0, 64.0);
        let start = ctx.str("start", "single");
        let seed = js_round(ctx.num("seed", 0.0));

        let sig = format!("{}|{}|{start}|{}", number_to_string(rule), number_to_string(width), number_to_string(seed));
        // A changed setting builds without reading Reset this frame (`||` stops at the first).
        if self.sig != sig || ctx.trig("reset") {
            let width = width as usize;
            let mut rng;
            let init = if start == "random" {
                rng = Rng::new(&format!("{}:ca:{}", ctx.node_id, number_to_string(seed)));
                Init::Random(&mut rng)
            } else {
                Init::Cells((0..width).map(|i| u8::from(i == width / 2)).collect())
            };
            self.ca = Some(ElementaryCa::new(rule as u8, width, init));
            self.step = 0;
            self.started = false;
            self.sig = sig;
        }
        let ca = self.ca.as_mut().expect("built on the first frame");
        let mut hit = false;
        if ctx.trig("clock") {
            if !self.started {
                self.started = true;
            } else {
                self.step += 1;
                if self.step as f64 >= width {
                    self.step = 0;
                    ca.step();
                }
            }
            hit = ca.row[self.step] == 1;
        }

        Ok(outputs([
            ("trigger", pulse(hit)),
            ("gate", Value::Bool(self.started && ca.row[self.step] == 1)),
            ("step", Value::Num(self.step as f64)),
            ("generation", Value::Num(ca.generation)),
            ("row", Value::array(ca.row.iter().map(|&c| Value::Num(f64::from(c))).collect())),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<CellularRhythm>("cellular-rhythm")];
