//! `melody-walk`: src/renderer/registry/timing/melody-walk/node.ts

use super::theory::{clamp, clamp_value, get_scale, pulse};
use crate::bellows::markov::{build_stepwise_matrix, weighted_walk};
use crate::bellows::prng::Rng;
use crate::bellows::scales::Scale;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_round, number_to_string, to_js_string, to_number};

pub struct MelodyWalk {
    matrix: Vec<Vec<f64>>,
    rng: Option<Rng>,
    /// Which positions are chord tones (degrees 0, 2 and 4 of each octave).
    gravity: Vec<bool>,
    pos: f64,
    /// False until the first clock edge after start or reset: that edge plays the start note.
    started: bool,
    note: f64,
    degree: f64,
    sig: String,
}

impl Default for MelodyWalk {
    fn default() -> Self {
        MelodyWalk {
            matrix: Vec::new(),
            rng: None,
            gravity: Vec::new(),
            pos: 0.0,
            started: false,
            note: 60.0,
            degree: 0.0,
            sig: String::new(),
        }
    }
}

impl MelodyWalk {
    /// `rebuild`: a new rng and matrix, back to the tonic. The rng is replaced before the matrix
    /// is built, so a refused setting still restarts the stream.
    fn rebuild(&mut self, label: &str, scale: &Scale, n: usize, leap: &Value, repeat: &Value) -> Result<(), NodeError> {
        let rng = self.rng.insert(Rng::new(label));
        self.matrix = build_stepwise_matrix(n, rng, leap, repeat)?;
        self.gravity = (0..n).map(|i| [0, 2, 4].contains(&(i % scale.length()))).collect();
        self.pos = 0.0;
        self.started = false;
        self.note = clamp(scale.degree_to_midi(0.0, 4.0), 0.0, 127.0);
        self.degree = 0.0;
        Ok(())
    }
}

impl Node for MelodyWalk {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let root = ctx.control_or("root", Value::from("C"));
        let scale_name = ctx.control_or("scaleName", Value::from("major"));
        let octave_range = clamp(js_round(to_number(&ctx.control_or("octaveRange", Value::Num(2.0)))), 1.0, 3.0);
        let leap = ctx.control_or("leapChance", Value::Num(0.25));
        let repeat = ctx.control_or("repeatPenalty", Value::Num(0.5));
        let gravity = ctx.control_or("gravity", Value::Num(0.3));
        let velocity = clamp_value(&ctx.control_or("velocity", Value::Num(100.0)), 0.0, 127.0);
        let seed = ctx.control_or("seed", Value::Num(0.0));
        let clock = ctx.trig("clock");
        let reset = ctx.trig("reset");

        let scale = get_scale(&root, &scale_name)?;
        // `[...Array(N).keys()]`: an octave range of NaN makes N NaN.
        let n = scale.length() as f64 * octave_range;
        if n.is_nan() {
            return Err(NodeError::new("Invalid array length"));
        }
        let n = n as usize;

        let sig = format!(
            "{}|{}|{}|{}|{}|{}",
            to_js_string(&root),
            to_js_string(&scale_name),
            number_to_string(octave_range),
            to_js_string(&leap),
            to_js_string(&repeat),
            to_js_string(&seed)
        );
        let label = format!("{}:{}", ctx.node_id, to_js_string(&seed));
        if self.sig != sig {
            self.rebuild(&label, &scale, n, &leap, &repeat)?;
            self.sig = sig;
        }

        if reset {
            // Reset wins over a clock edge: the same stream again, from the tonic.
            self.rebuild(&label, &scale, n, &leap, &repeat)?;
        } else if let (true, Some(rng)) = (clock, self.rng.as_mut()) {
            if !self.started {
                self.started = true;
            } else {
                let gain = 1.0 + to_number(&gravity) * 3.0;
                let next = weighted_walk(&self.matrix, self.pos as usize, rng, &self.gravity, gain)?;
                self.pos = clamp(next as f64, 0.0, n as f64 - 1.0);
                self.degree = self.pos % scale.length() as f64;
                self.note = clamp(scale.degree_to_midi(self.pos, 4.0), 0.0, 127.0);
            }
        }

        Ok(outputs([
            ("note", Value::Num(self.note)),
            ("trigger", pulse(clock)),
            ("velocity", velocity),
            ("degree", Value::Num(self.degree)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<MelodyWalk>("melody-walk")];
