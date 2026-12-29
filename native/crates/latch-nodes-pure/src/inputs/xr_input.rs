//! `xr-input` (registry/inputs/xr-input/node.ts): the head and a hand or controller from the VR or
//! AR session a Render 3D entered. A host without headsets (a native one, until OpenXR) reads as
//! the app does outside a session: everything 0, nothing tracked.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::{Map, Value};

#[derive(Default)]
pub struct XrInput;

/// A field of a map; undefined for none.
fn of(m: &Map, k: &str) -> Value {
    m.get(k).cloned().unwrap_or(Value::Undefined)
}

fn status(playing: bool, left: bool, tracked: bool, hand: bool) -> String {
    let side = if left { "Left" } else { "Right" };
    if !playing {
        "Not in VR or AR: press Enter VR on a Render 3D".into()
    } else if !tracked {
        format!("{side} hand not seen")
    } else {
        format!("{side} {}", if hand { "hand" } else { "controller" })
    }
}

impl Node for XrInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let left = ctx.str("side", "right") == "left";
        let state = ctx.net().and_then(|n| n.xr_input());
        let part = |k: &str| match state.as_ref().and_then(|s| s.get(k)) {
            Some(Value::Object(m)) => (**m).clone(),
            _ => Map::new(),
        };
        let (h, head) = (part(if left { "left" } else { "right" }), part("head"));
        let playing = state.as_ref().is_some_and(|s| of(s, "mode").truthy());
        // `state` always has every field; a host without one has none.
        let number = |m: &Map, k: &str| if state.is_some() { of(m, k) } else { Value::Num(0.0) };
        let flag = |k: &str| if state.is_some() { of(&h, k) } else { Value::Bool(false) };
        let landmarks = if state.is_some() { of(&h, "landmarks") } else { Value::array(Vec::new()) };
        let said = status(playing, left, flag("tracked").truthy(), flag("hand").truthy());
        Ok(outputs([
            ("x", number(&h, "x")),
            ("y", number(&h, "y")),
            ("z", number(&h, "z")),
            ("rotX", number(&h, "rotX")),
            ("rotY", number(&h, "rotY")),
            ("rotZ", number(&h, "rotZ")),
            ("trigger", number(&h, "trigger")),
            ("select", flag("select")),
            ("squeeze", number(&h, "squeeze")),
            ("stickX", number(&h, "stickX")),
            ("stickY", number(&h, "stickY")),
            ("buttonA", flag("buttonA")),
            ("buttonB", flag("buttonB")),
            ("landmarks", landmarks),
            ("tracked", flag("tracked")),
            ("headX", number(&head, "x")),
            ("headY", number(&head, "y")),
            ("headZ", number(&head, "z")),
            ("headRotX", number(&head, "rotX")),
            ("headRotY", number(&head, "rotY")),
            ("headRotZ", number(&head, "rotZ")),
            ("status", Value::Str(said)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<XrInput>("xr-input")];
