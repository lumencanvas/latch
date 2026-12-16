//! `arpeggiator`: src/renderer/registry/timing/arpeggiator/node.ts

use super::theory::{clamp, clamp_value, get_scale, numbers, pulse};
use crate::bellows::arp::Arpeggiator as Arp;
use crate::bellows::prng::Rng;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_round, number_to_string, to_js_string, to_number};
use latch_value::{Value, strict_eq};

pub struct Arpeggiator {
    arp: Option<Arp>,
    rng: Option<Rng>,
    pool_key: String,
    /// The mode and octaves `arp` was built for.
    mode: Value,
    octaves: f64,
    /// The seed `rng` was made from (`NaN` at first, and a `NaN` seed never equals it, so remakes
    /// the rng every frame).
    seed: Value,
    note: f64,
}

impl Default for Arpeggiator {
    fn default() -> Self {
        Arpeggiator {
            arp: None,
            rng: None,
            pool_key: String::new(),
            mode: Value::from(""),
            octaves: 0.0,
            seed: Value::Num(f64::NAN),
            note: 60.0,
        }
    }
}

impl Node for Arpeggiator {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mode = ctx.control_or("mode", Value::from("up"));
        let octaves = clamp(js_round(to_number(&ctx.control_or("octaves", Value::Num(1.0)))), 1.0, 4.0);
        let velocity = clamp_value(&ctx.control_or("velocity", Value::Num(100.0)), 0.0, 127.0);
        let root = ctx.control_or("root", Value::from("C"));
        let scale_name = ctx.control_or("scaleName", Value::from("major"));
        let seed = ctx.control_or("seed", Value::Num(0.0));
        let clock = ctx.trig("clock");
        let reset = ctx.trig("reset");

        // The held notes: a non-empty array on the input (its finite numbers, rounded), else the
        // key's root triad.
        let pool: Vec<f64> = match ctx.input("notes") {
            Value::Array(a) if !a.is_empty() => a
                .iter()
                .filter_map(|n| match n {
                    Value::Num(x) if x.is_finite() => Some(js_round(*x)),
                    _ => None,
                })
                .collect(),
            _ => {
                let scale = get_scale(&root, &scale_name)?;
                [0.0, 2.0, 4.0].iter().map(|&d| scale.degree_to_midi(d, 4.0)).collect()
            }
        };
        let pool_key = pool.iter().map(|&n| number_to_string(n)).collect::<Vec<_>>().join(",");

        // A new arpeggiator when the mode or octaves change; new notes keep the position.
        match &mut self.arp {
            Some(arp) if strict_eq(&self.mode, &mode) && self.octaves == octaves => {
                if self.pool_key != pool_key {
                    arp.set_notes(&pool);
                    self.pool_key = pool_key;
                }
            }
            _ => {
                let mut arp = Arp::new(&mode, octaves)?;
                arp.set_notes(&pool);
                self.arp = Some(arp);
                self.pool_key = pool_key;
                self.mode = mode.clone();
                self.octaves = octaves;
            }
        }

        let label = || format!("{}:{}", ctx.node_id, to_js_string(&seed));
        if self.rng.is_none() || !strict_eq(&self.seed, &seed) {
            self.rng = Some(Rng::new(&label()));
            self.seed = seed.clone();
        }
        let arp = self.arp.as_mut().expect("built above");
        if reset {
            // Reset wins over a clock edge on the same frame, and restarts the random stream.
            arp.reset();
            self.rng = Some(Rng::new(&label()));
        } else if clock && !pool.is_empty() {
            let random = matches!(&mode, Value::Str(m) if m == "random");
            self.note = arp.next(if random { self.rng.as_mut() } else { None })?;
        }

        Ok(outputs([
            ("note", Value::Num(self.note)),
            ("trigger", pulse(clock)),
            ("velocity", velocity),
            ("notes", numbers(&pool)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Arpeggiator>("arpeggiator")];
