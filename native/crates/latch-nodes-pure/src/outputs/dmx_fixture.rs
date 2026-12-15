//! `dmx-fixture`: src/renderer/registry/outputs/dmx-fixture/node.ts

use super::dmx::{CHANNELS, Levels, address, layout_width, parse_layout, write_fixture};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::color::parse_color;
use latch_value::number::{js_round, to_number};

#[derive(Default)]
pub struct DmxFixture;

/// `NUMBER(v, fallback)`: a finite number, else the fallback.
fn number(v: &Value, fallback: f64) -> f64 {
    match v {
        Value::Num(n) if n.is_finite() => *n,
        _ => fallback,
    }
}

impl Node for DmxFixture {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let layout = match ctx.control("layout") {
            v if v.is_nullish() => parse_layout(&Value::from("r g b")),
            v => parse_layout(v),
        };
        let start = address(ctx.control("address"), 1);
        let count = js_round(number(ctx.control("count"), 1.0)).clamp(1.0, CHANNELS as f64) as usize;

        let mut universe = [0u8; CHANNELS];
        if let Value::Array(before) = ctx.input("universe") {
            for (slot, v) in universe.iter_mut().zip(before.iter()) {
                // `Math.max(0, Math.min(255, Math.round(Number(v) || 0)))`.
                let n = to_number(v);
                *slot = if n.is_nan() { 0 } else { js_round(n).clamp(0.0, 255.0) as u8 };
            }
        }

        let one = match ctx.input("color") {
            v if v.is_nullish() => parse_color(ctx.control("color")),
            v => parse_color(v),
        }
        .unwrap_or([1.0; 3]);
        let colors: Vec<[f64; 3]> = match ctx.input("colors") {
            Value::Array(list) => list.iter().filter_map(parse_color).collect(),
            _ => Vec::new(),
        };
        let width = layout_width(&layout);
        let levels = Levels {
            rgb: one,
            dimmer: number(ctx.input("dimmer"), 1.0),
            white: number(ctx.input("white"), 0.0),
            strobe: number(ctx.input("strobe"), 0.0),
            pan: number(ctx.input("pan"), 0.5),
            tilt: number(ctx.input("tilt"), 0.5),
        };
        if width > 0 {
            for i in 0..count {
                let at = start + i * width;
                if at > CHANNELS {
                    break;
                }
                let rgb = if colors.is_empty() { one } else { colors[i % colors.len()] };
                write_fixture(&mut universe, at, &layout, &Levels { rgb, ..levels });
            }
        }
        Ok(outputs([
            ("universe", Value::array(universe.iter().map(|b| Value::Num(f64::from(*b))).collect())),
            ("next", Value::Num(((CHANNELS + 1).min(start + count * width)) as f64)),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<DmxFixture>("dmx-fixture")];
