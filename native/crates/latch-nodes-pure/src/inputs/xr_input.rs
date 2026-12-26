//! `xr-input` (registry/inputs/xr-input/node.ts): the head and a hand or controller from the VR or
//! AR session a Render 3D entered. Natively there is no XR session yet (OpenXR, later), so it reads
//! as the app does outside one: everything 0, nothing tracked.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

#[derive(Default)]
pub struct XrInput;

impl Node for XrInput {
    fn run(&mut self, _ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let zero = || Value::Num(0.0);
        let no = || Value::Bool(false);
        Ok(outputs([
            ("x", zero()),
            ("y", zero()),
            ("z", zero()),
            ("rotX", zero()),
            ("rotY", zero()),
            ("rotZ", zero()),
            ("trigger", zero()),
            ("select", no()),
            ("squeeze", zero()),
            ("stickX", zero()),
            ("stickY", zero()),
            ("buttonA", no()),
            ("buttonB", no()),
            ("landmarks", Value::array(Vec::new())),
            ("tracked", no()),
            ("headX", zero()),
            ("headY", zero()),
            ("headZ", zero()),
            ("headRotX", zero()),
            ("headRotY", zero()),
            ("headRotZ", zero()),
            ("status", Value::Str("Not in VR or AR: press Enter VR on a Render 3D".into())),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<XrInput>("xr-input")];
