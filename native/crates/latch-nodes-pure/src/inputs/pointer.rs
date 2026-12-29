//! `pointer` (Mouse & Touch): src/renderer/registry/inputs/pointer/node.ts. The pointer over the
//! output, or over the whole window while the node holds the page pointer; the host has both.

use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;

/// `pointerNodeState`: presses last seen (-1 before the first frame) and the page hold.
pub struct Pointer {
    presses: f64,
    page: bool,
}

impl Default for Pointer {
    fn default() -> Self {
        Pointer { presses: -1.0, page: false }
    }
}

impl Node for Pointer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let wants_page = ctx.str("area", "output") == "page";
        let Some(net) = ctx.net() else {
            return Ok(self.frame(&Default::default()));
        };
        if wants_page != self.page {
            net.hold_page_pointer(wants_page);
            self.page = wants_page;
        }
        let p = if wants_page { net.page_pointer() } else { net.pointer() };
        Ok(self.frame(&p))
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if self.page {
            net.hold_page_pointer(false);
        }
        *self = Pointer::default();
    }
}

impl Pointer {
    fn frame(&mut self, p: &latch_core::input::PointerState) -> Outputs {
        // The first frame only records the count: presses before the node existed aren't clicks.
        let clicked = self.presses >= 0.0 && p.presses != self.presses;
        self.presses = p.presses;
        let touches = p.touches.iter().map(|[x, y]| Value::array(vec![Value::Num(*x), Value::Num(*y)])).collect();
        outputs([
            ("x", Value::Num(p.x)),
            ("y", Value::Num(p.y)),
            ("down", Value::Bool(p.down)),
            ("buttons", Value::Num(p.buttons)),
            ("wheel", Value::Num(p.wheel)),
            ("pressure", Value::Num(p.pressure)),
            ("tiltX", Value::Num(p.tilt_x)),
            ("tiltY", Value::Num(p.tilt_y)),
            ("pointerType", Value::from(p.pointer_type.as_str())),
            ("touches", Value::array(touches)),
            ("count", Value::Num(p.touches.len() as f64)),
            ("click", Value::Num(if clicked { TRIGGER } else { 0.0 })),
        ])
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Pointer>("pointer")];
