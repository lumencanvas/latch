//! `lfo`: src/renderer/registry/timing/lfo/node.ts

use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_core::registry::{Parity, Ported};
use latch_value::number::js_max;
use latch_value::{Value, math};
use std::f64::consts::PI;

#[derive(Default)]
pub struct Lfo {
    /// Position in the cycle, [0, 1) (`lfoPhase`).
    cycle: Option<f64>,
}

impl Node for Lfo {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let frequency = ctx.num("frequency", 1.0);
        let amplitude = ctx.num("amplitude", 1.0);
        let offset = ctx.num("offset", 0.0);
        let phase_offset = ctx.num("phase", 0.0);
        let waveform = ctx.control_or("waveform", Value::from("sine"));

        // Read every frame, before the branch, so the edge state stays current.
        let reset = ctx.trig("reset");
        let cycle = match self.cycle {
            // Seeded from the global clock so LFOs of one frequency stay in phase.
            None => {
                let c = ctx.total_time * frequency;
                c - c.floor()
            }
            Some(_) if reset => 0.0,
            Some(c) => {
                let c = c + js_max(0.0, ctx.delta_time) * frequency;
                c - c.floor()
            }
        };
        self.cycle = Some(cycle);

        let mut p = cycle + phase_offset;
        p -= p.floor();
        let value = match &waveform {
            Value::Str(s) if s == "square" => {
                if p < 0.5 {
                    1.0
                } else {
                    -1.0
                }
            }
            Value::Str(s) if s == "triangle" => {
                if p < 0.25 {
                    4.0 * p
                } else if p < 0.75 {
                    2.0 - 4.0 * p
                } else {
                    4.0 * p - 4.0
                }
            }
            Value::Str(s) if s == "sawtooth" => p * 2.0 - 1.0,
            _ => math::sin(p * PI * 2.0),
        };

        Ok(outputs([("value", Value::Num(value * amplitude + offset)), ("phase", Value::Num(p))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Lfo>("lfo").parity(Parity::Ulps(4))];
