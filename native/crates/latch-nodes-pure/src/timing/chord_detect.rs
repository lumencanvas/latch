//! `chord-detect`: src/renderer/registry/timing/chord-detect/node.ts
//!
//! The executor parses the detected name back (`parseChord(name.split('/')[0])`) for its root and
//! type. A name `chordName` writes always gives back the chord it named (no type's suffix starts
//! with '#', 'b' or '/', and the aliases undo `typeSuffix`), so the port uses the detected chord.

use super::theory::get_scale;
use crate::bellows::chords::{chord_name, chord_to_roman, detect_chord};
use crate::bellows::includes;
use crate::bellows::notes::{mod12, pitch_class_name};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_round, to_number};

#[derive(Default)]
pub struct ChordDetect;

impl Node for ChordDetect {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `raw.map(Number)`, the finite ones, ascending.
        let mut notes: Vec<f64> = match ctx.input("notes") {
            Value::Array(a) => a.iter().map(to_number).filter(|n| n.is_finite()).collect(),
            _ => Vec::new(),
        };
        latch_value::sort::sort_by(&mut notes, |a, b| a - b);
        let mut chord = String::new();
        let mut roman = String::new();
        let mut root = String::new();
        let mut found = false;

        if notes.len() >= 2 {
            let mut pcs = Vec::new();
            for &n in &notes {
                let pc = mod12(js_round(n));
                if !includes(&pcs, pc) {
                    pcs.push(pc);
                }
            }
            let flats = ctx.bool("flats", false);
            if let Some(ch) = detect_chord(&pcs) {
                chord = chord_name(&ch, flats);
                found = true;
                root = pitch_class_name(ch.root, flats).unwrap_or("undefined").to_owned();
                // A key or scale bellows rejects, or a root no degree is near: no numeral.
                let scale = get_scale(&Value::Str(ctx.str("key", "C")), &Value::Str(ctx.str("scaleName", "major")));
                if let Ok(r) = scale.and_then(|s| chord_to_roman(&ch, &s)) {
                    roman = r;
                }
            }
        }

        Ok(outputs([
            ("chord", Value::Str(chord)),
            ("roman", Value::Str(roman)),
            ("root", Value::Str(root)),
            ("found", Value::Bool(found)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ChordDetect>("chord-detect")];
