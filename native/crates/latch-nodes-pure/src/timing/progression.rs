//! `progression`: src/renderer/registry/timing/progression/node.ts

use super::theory::{clamp, get_scale, numbers, pulse};
use crate::bellows::chords::{chord_to_roman, diatonic_triads};
use crate::bellows::prng::Rng;
use crate::bellows::progressions::build_progression;
use crate::bellows::voicelead::voice_lead;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_round, number_to_string, to_js_string};

pub struct Progression {
    degrees: Vec<usize>,
    bar_index: usize,
    /// False until the first clock edge after start or reset: that edge plays bar 0.
    started: bool,
    /// The bar last voiced, if any since the plan was made or reset.
    resolved: Option<usize>,
    prev_voicing: Vec<f64>,
    voicing: Vec<f64>,
    root_midi: f64,
    bass: f64,
    roman: String,
    degree: f64,
    sig: String,
}

impl Default for Progression {
    fn default() -> Self {
        Progression {
            degrees: Vec::new(),
            bar_index: 0,
            started: false,
            resolved: None,
            prev_voicing: Vec::new(),
            voicing: Vec::new(),
            root_midi: 60.0,
            bass: 60.0,
            roman: String::new(),
            degree: 0.0,
            sig: String::new(),
        }
    }
}

impl Node for Progression {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let root = ctx.control_or("root", Value::from("C"));
        let scale_name = ctx.control_or("scaleName", Value::from("major"));
        let bars = clamp(js_round(ctx.num("bars", 4.0)), 2.0, 16.0);
        let cadence = ctx.control_or("cadence", Value::Bool(true));
        let octave = clamp(js_round(ctx.num("octave", 4.0)), 2.0, 6.0);
        let voice_low = clamp(js_round(ctx.num("voiceLow", 48.0)), 36.0, 72.0);
        let voice_high = clamp(js_round(ctx.num("voiceHigh", 84.0)), 60.0, 96.0);
        let seed = js_round(ctx.num("seed", 0.0));
        let clock = ctx.trig("clock");
        let reset = ctx.trig("reset");

        // A new plan only when a control that defines it changes.
        let sig = format!(
            "{}|{}|{}|{}|{}",
            to_js_string(&root),
            to_js_string(&scale_name),
            number_to_string(bars),
            to_js_string(&cadence),
            number_to_string(seed)
        );
        if self.sig != sig {
            let mut rng = Rng::new(&format!("{}:{}", ctx.node_id, number_to_string(seed)));
            // Only `false` itself turns the cadence off.
            self.degrees = build_progression(&mut rng, bars as usize, !matches!(cadence, Value::Bool(false)));
            self.bar_index = 0;
            self.started = false;
            self.resolved = None;
            self.prev_voicing.clear();
            self.sig = sig;
        }
        let scale = get_scale(&root, &scale_name)?;

        if reset {
            // Reset wins over a clock edge on the same frame: back to the tonic.
            self.bar_index = 0;
            self.started = false;
            self.resolved = None;
            self.prev_voicing.clear();
        } else if clock && !self.degrees.is_empty() {
            // The first edge after start or reset sounds bar 0; later ones advance.
            if self.started {
                self.bar_index = (self.bar_index + 1) % self.degrees.len();
            }
            self.started = true;
        }

        // Voiced only when the bar changes.
        if !self.degrees.is_empty() && self.resolved != Some(self.bar_index) {
            let triads = diatonic_triads(&scale);
            let degree = self.degrees[self.bar_index];
            let cand = &triads[degree % triads.len()];
            // The ranges overlap, so low can be set above high: ordered, or voiceLead throws.
            let (lo, hi) = (voice_low.min(voice_high), voice_low.max(voice_high));
            let voicing: Vec<f64> = voice_lead(&self.prev_voicing, &[cand.midi(octave)], lo, hi)?
                .into_iter()
                .map(|n| clamp(js_round(n), 0.0, 127.0))
                .collect();
            self.prev_voicing.clone_from(&voicing);
            self.voicing = voicing;
            self.roman = chord_to_roman(cand, &scale)?;
            self.root_midi = clamp(cand.root + (octave + 1.0) * 12.0, 0.0, 127.0);
            self.bass = self.voicing.first().copied().unwrap_or(self.root_midi);
            self.degree = degree as f64;
            self.resolved = Some(self.bar_index);
        }

        Ok(outputs([
            ("notes", numbers(&self.voicing)),
            ("root", Value::Num(self.root_midi)),
            ("bass", Value::Num(self.bass)),
            ("roman", Value::Str(self.roman.clone())),
            ("degree", Value::Num(self.degree)),
            ("trigger", pulse(clock)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Progression>("progression")];
