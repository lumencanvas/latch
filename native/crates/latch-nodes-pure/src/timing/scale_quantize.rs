//! `scale-quantize`: src/renderer/registry/timing/scale-quantize/node.ts

use super::theory::{clamp_value, get_scale, pulse};
use crate::bellows::notes::mod12;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::js_round;
use latch_value::{Value, js_add};

#[derive(Default)]
pub struct ScaleQuantize;

impl Node for ScaleQuantize {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let raw_note = js_round(ctx.num("note", 60.0));
        let transpose = ctx.control_or("transpose", Value::Num(0.0));
        let root = ctx.control_or("root", Value::from("C"));
        let name = ctx.control_or("scaleName", Value::from("major"));
        let trig = ctx.trig("trigger");

        let scale = get_scale(&root, &name)?;
        let quantized = scale.quantize(raw_note);
        let in_scale = scale.contains(raw_note);
        // The output's offset from the root, found among the intervals.
        let rel = mod12(mod12(quantized) - scale.root_pc);
        let degree = scale.intervals.iter().position(|&iv| iv == rel).map_or(-1.0, |i| i as f64);
        // A string transpose concatenates ('60' + '3'), and the clamp lets what isn't a number by.
        let note = clamp_value(&js_add(&Value::Num(quantized), &transpose), 0.0, 127.0);

        Ok(outputs([
            ("note", note),
            ("trigger", pulse(trig)),
            ("degree", Value::Num(degree)),
            ("inScale", in_scale.map_or(Value::Undefined, Value::Bool)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<ScaleQuantize>("scale-quantize")];
