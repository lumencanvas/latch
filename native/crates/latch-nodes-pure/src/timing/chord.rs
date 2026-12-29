//! `chord`: src/renderer/registry/timing/chord/node.ts
//!
//! The app memoizes each built chord by root, type, octave and inversion; what it memoizes is what
//! those four give, so building it each frame answers the same.

use super::theory::{clamp, numbers, pulse};
use crate::bellows::chords::{CHORD_TYPES, chord, chord_name};
use crate::bellows::notes::{mod12, parse_pitch_class};
use crate::bellows::voicelead::invert;
use crate::bellows::{Entry, lookup};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_round, to_js_string, to_number};

#[derive(Default)]
pub struct Chord;

impl Node for Chord {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let root_pc_ctrl = ctx.control_or("rootPc", Value::from("C"));
        let kind = to_js_string(&ctx.control_or("type", Value::from("maj")));
        let octave = clamp(js_round(to_number(&ctx.control_or("octave", Value::Num(4.0)))), 1.0, 7.0);
        let inversion = clamp(js_round(to_number(&ctx.control_or("inversion", Value::Num(0.0)))), -3.0, 3.0);
        let trig = ctx.trig("trigger");

        // A wired MIDI number overrides the control's pitch class.
        let root_pc = match ctx.input("root") {
            Value::Num(n) if n.is_finite() => mod12(js_round(*n)),
            _ => parse_pitch_class(&to_js_string(&root_pc_ctrl))?,
        };
        let safe = if matches!(lookup(CHORD_TYPES, &kind), Entry::Missing) { "maj" } else { kind.as_str() };
        let built = chord(root_pc, safe)?;
        let mut notes = built.midi(octave);
        if inversion != 0.0 {
            notes = invert(&notes, inversion);
        }
        let mut notes: Vec<f64> = notes.into_iter().map(|n| clamp(js_round(n), 0.0, 127.0)).collect();
        latch_value::sort::sort_by(&mut notes, |a, b| a - b);
        let bass = notes.first().copied().unwrap_or(0.0);
        let root_midi = clamp(root_pc + (octave + 1.0) * 12.0, 0.0, 127.0);

        Ok(outputs([
            ("notes", numbers(&notes)),
            ("root", Value::Num(root_midi)),
            ("bass", Value::Num(bass)),
            ("name", Value::Str(chord_name(&built, false))),
            ("trigger", pulse(trig)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Chord>("chord")];
