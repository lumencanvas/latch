//! Inputs whose executors only read their own controls (the UI writes them):
//! packages/engine-ts/src/executors/input.ts; Key Input and Mouse & Touch, which read the host's
//! window; Clock, which reads the clock; File Open, which reads a picked file; and XR Input, which reads
//! no session (none runs natively yet). Location waits for its service.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::to_number;
use latch_value::{Value, js_add};

pub mod clock;
pub mod device_motion;
pub mod file_open;
pub mod key_input;
pub mod location;
pub mod pointer;
pub mod trigger;
pub mod xr_input;

/// A control as it is, or `fallback` when unset.
fn raw(ctx: &Ctx<'_>, id: &str, fallback: Value) -> Value {
    ctx.control_or(id, fallback)
}

/// `min + value * (max - min)` on raw controls: `-` and `*` coerce, `+` concatenates text.
fn map_range(min: &Value, value: &Value, max: &Value) -> Value {
    let span = to_number(max) - to_number(min);
    js_add(min, &Value::Num(to_number(value) * span))
}

/// `constant`
#[derive(Default)]
pub struct Constant;

impl Node for Constant {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        Ok(outputs([("value", raw(ctx, "value", Value::Num(0.0)))]))
    }
}

/// `slider`
#[derive(Default)]
pub struct Slider;

impl Node for Slider {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        Ok(outputs([("value", raw(ctx, "value", Value::Num(0.5)))]))
    }
}

/// `textbox`: its Trigger input is the UI's; the executor only reads the text.
#[derive(Default)]
pub struct Textbox;

impl Node for Textbox {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        Ok(outputs([("text", raw(ctx, "text", Value::from("")))]))
    }
}

/// `knob`: the 0–1 value mapped onto Min–Max.
#[derive(Default)]
pub struct Knob;

impl Node for Knob {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let value = raw(ctx, "value", Value::Num(0.5));
        let (min, max) = (raw(ctx, "min", Value::Num(0.0)), raw(ctx, "max", Value::Num(1.0)));
        Ok(outputs([("value", map_range(&min, &value, &max))]))
    }
}

/// `xy-pad`: both 0–1 values, and each mapped onto its range.
#[derive(Default)]
pub struct XyPad;

impl Node for XyPad {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let (nx, ny) = (raw(ctx, "normalizedX", Value::Num(0.5)), raw(ctx, "normalizedY", Value::Num(0.5)));
        let (min_x, max_x) = (raw(ctx, "minX", Value::Num(0.0)), raw(ctx, "maxX", Value::Num(1.0)));
        let (min_y, max_y) = (raw(ctx, "minY", Value::Num(0.0)), raw(ctx, "maxY", Value::Num(1.0)));
        Ok(outputs([
            ("rawX", map_range(&min_x, &nx, &max_x)),
            ("rawY", map_range(&min_y, &ny, &max_y)),
            ("normX", nx),
            ("normY", ny),
        ]))
    }
}

/// `keyboard`: the note the on-screen keyboard last set.
#[derive(Default)]
pub struct Keyboard;

impl Node for Keyboard {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        Ok(outputs([
            ("note", raw(ctx, "note", Value::Num(60.0))),
            ("velocity", raw(ctx, "velocity", Value::Num(100.0))),
            ("gate", raw(ctx, "gate", Value::Bool(false))),
            ("noteOn", raw(ctx, "noteOn", Value::Bool(false))),
        ]))
    }
}

/// This category's nodes: those of input.ts, here, and those with their own files.
pub const NODES: &[&[Ported]] = &[
    &[
        Ported::new::<Constant>("constant"),
        Ported::new::<Keyboard>("keyboard"),
        Ported::new::<Knob>("knob"),
        Ported::new::<Slider>("slider"),
        Ported::new::<Textbox>("textbox"),
        Ported::new::<XyPad>("xy-pad"),
    ],
    trigger::NODES,
    clock::NODES,
    device_motion::NODES,
    file_open::NODES,
    key_input::NODES,
    location::NODES,
    pointer::NODES,
    xr_input::NODES,
];
