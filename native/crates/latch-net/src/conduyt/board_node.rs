//! `conduyt-board`: src/renderer/registry/conduyt/conduyt-board/node.ts
//!
//! The browser's port comes from the node's Choose board… button, which the page runs and keeps
//! ([`latch_core::net::Net::serial_chosen`]). A native host has no button: the node asks for a port
//! at its first frame ([`latch_core::net::Net::serial_request`]), and keeps it for the session as
//! `ports` does.

use super::{Conduyt, ReadMode, Status, to_colors};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, js_trim, to_number};

#[derive(Default)]
pub struct BoardNode {
    board: Option<u64>,
    baud: f64,
    /// The port it opened.
    port: u64,
    errored_at: f64,
}

impl Node for BoardNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let baud = match ctx.controls.get("baudRate") {
            Some(v) if !v.is_nullish() => to_number(v),
            _ => 115_200.0,
        };
        let baud = if baud == 0.0 || baud.is_nan() { 115_200.0 } else { baud };
        let legacy = ctx.bool("legacyPins", false);
        let out_input = ctx.inputs.get("out").cloned().filter(|v| *v != Value::Undefined);
        let out_pin = js_round(ctx.num("outPin", 13.0));
        let pwm = ctx.str("outMode", "digital") == "pwm";
        let in_mode = ctx.str("inMode", "analog");
        let in_pin = js_trim(&ctx.str("inPin", "A0")).to_owned();
        let servo_pin = js_round(ctx.num("servoPin", -1.0));
        let has_angle = ctx.inputs.contains_key("angle");
        let angle = ctx.num("angle", 90.0);
        let colors = ctx.inputs.get("colors").cloned().filter(|v| *v != Value::Undefined);
        let pixel_pin = js_round(ctx.num("pixelPin", -1.0));
        let pixel_count = js_round(ctx.num("pixelCount", 8.0));
        let node_id = ctx.node_id.to_owned();
        let now = ctx.total_time * 1000.0;
        let frame = (ctx.frame_count, ctx.total_time);

        let (c, net, clock) = ctx.shared_net::<Conduyt>();
        let (Some(net), Some(clock)) = (net, clock) else {
            return Ok(outputs(None, &in_mode, false));
        };
        c.pump(net, now, frame);
        if net.has_choose_buttons() {
            c.ports.insert(node_id.clone(), net.serial_chosen(&node_id));
        } else if !c.ports.contains_key(&node_id) {
            // Choose board…, before the first frame.
            let port = if net.serial_supported() { net.serial_request().ok() } else { None };
            c.ports.insert(node_id.clone(), port);
        }
        let port = c.ports.get(&node_id).copied().flatten();

        let close = |c: &mut Conduyt, id: u64, clock: &mut dyn latch_core::Clock| {
            if let Some(b) = c.board_mut(id)
                && !b.closed
            {
                clock.date_now(); // close()'s deadline
                b.now = now;
                b.close();
            }
        };
        if let Some(id) = self.board
            && (self.baud != baud || port.is_some_and(|p| p != self.port))
        {
            close(c, id, clock);
            self.board = None;
        }
        // A failed connection is tried again every few seconds.
        if let Some(id) = self.board
            && c.board(id).is_some_and(|b| b.status == Status::Error)
        {
            if self.errored_at == 0.0 {
                self.errored_at = clock.performance_now();
            } else if clock.performance_now() - self.errored_at > 3000.0 {
                close(c, id, clock);
                self.board = None;
                self.errored_at = 0.0;
            }
        }
        if self.board.is_none()
            && let Some(port) = port
        {
            self.baud = baud;
            self.port = port;
            self.board = Some(c.open(&node_id, port, Value::Num(baud), now));
        }

        if let Some(b) = self.board.and_then(|id| c.board_mut(id))
            && b.status == Status::Connected
        {
            b.now = now;
            if legacy {
                if let Some(out) = out_input {
                    let v = match out {
                        Value::Bool(x) => f64::from(u8::from(x)),
                        v => {
                            let n = to_number(&v);
                            if n.is_nan() { 0.0 } else { n }
                        }
                    };
                    b.set_output(out_pin, pwm, v);
                }
                let mode = match in_mode.as_str() {
                    "digital" => ReadMode::Digital,
                    "pullup" => ReadMode::Pullup,
                    _ => ReadMode::Analog,
                };
                b.set_input(&in_pin, mode);
                if servo_pin >= 0.0 || has_angle {
                    b.set_servo(servo_pin, angle);
                }
                if let Some(colors) = colors {
                    b.set_pixels(pixel_pin, pixel_count, to_colors(&colors));
                }
            } else {
                b.unwatch("legacy");
            }
        }
        let shown = self.board.and_then(|id| c.board(id));
        let out = outputs(shown, &in_mode, port.is_some());
        c.settle(net, now);
        Ok(out)
    }
}

fn outputs(b: Option<&super::Board>, in_mode: &str, chosen: bool) -> Outputs {
    let connected = b.is_some_and(|b| b.status == Status::Connected);
    let raw = b.and_then(|b| b.input());
    let mut out = Outputs::new();
    out.insert("device".into(), if connected { b.unwrap().handle() } else { Value::Null });
    out.insert(
        "datastreams".into(),
        Value::array(b.map(|b| b.datastreams.iter().map(|d| Value::Str(d.name.clone())).collect()).unwrap_or_default()),
    );
    out.insert("in".into(), Value::Num(raw.unwrap_or(0.0)));
    let norm = match raw {
        None => 0.0,
        Some(r) if in_mode == "analog" => js_max(0.0, js_min(1.0, r / 1023.0)),
        Some(r) => f64::from(u8::from(r != 0.0 && !r.is_nan())),
    };
    out.insert("inNorm".into(), Value::Num(norm));
    out.insert("connected".into(), Value::Bool(connected));
    let label = match b {
        Some(b) if b.status == Status::Connected => {
            if b.firmware.is_empty() {
                "connected".into()
            } else {
                b.firmware.clone()
            }
        }
        Some(b) if b.status == Status::Connecting => "connecting…".into(),
        _ if chosen => "not connected".into(),
        _ => "choose a board".into(),
    };
    out.insert("board".into(), Value::Str(label));
    out.insert(
        "modules".into(),
        Value::array(b.map(|b| b.modules.iter().map(|m| Value::Str(m.clone())).collect()).unwrap_or_default()),
    );
    out.insert("error".into(), Value::Str(b.and_then(|b| b.error.clone()).unwrap_or_default()));
    out
}

pub const NODES: &[Ported] = &[Ported::new::<BoardNode>("conduyt-board")];
