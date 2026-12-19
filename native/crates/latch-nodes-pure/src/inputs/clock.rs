//! `clock`: src/renderer/registry/inputs/clock/node.ts (and `clockParts` in its logic.ts). The
//! time and date in the clock's zone, sun times for a place (crate::sun), and a tick when the
//! second, minute or hour changes.

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::date::local_fields;

use crate::sun::sun_times;

const TRIGGER: f64 = 1.0;

#[derive(Default)]
pub struct Clock {
    /// The second, minute and hour last frame (`clockState`).
    last: Option<(f64, f64, f64)>,
}

impl Node for Clock {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let now = ctx.date_now();
        let zone = ctx.time_zone().clone();
        let p = local_fields(now, &zone);
        let seconds = p.hours * 3600.0 + p.minutes * 60.0 + p.seconds + p.ms / 1000.0;
        let last = self.last.replace((p.seconds, p.minutes, p.hours));

        let (mut sunrise, mut sunset) = (-1.0, -1.0);
        if ctx.bool("sun", false) {
            let t = sun_times(now, ctx.num("latitude", 0.0), ctx.num("longitude", 0.0), &zone);
            sunrise = t.sunrise.unwrap_or(-1.0);
            sunset = t.sunset.unwrap_or(-1.0);
        }
        // No tick on the first frame: nothing has changed yet.
        let tick = |changed: bool| Value::Num(if changed { TRIGGER } else { 0.0 });
        Ok(outputs([
            ("hour", Value::Num(p.hours)),
            ("minute", Value::Num(p.minutes)),
            ("second", Value::Num(p.seconds)),
            ("weekday", Value::Num(p.weekday)),
            ("day", Value::Num(p.date)),
            ("month", Value::Num(p.month + 1.0)),
            ("year", Value::Num(p.year)),
            ("dayPhase", Value::Num(seconds / 86400.0)),
            ("sunrise", Value::Num(sunrise)),
            ("sunset", Value::Num(sunset)),
            ("secondTick", tick(last.is_some_and(|l| l.0 != p.seconds))),
            ("minuteTick", tick(last.is_some_and(|l| l.1 != p.minutes))),
            ("hourTick", tick(last.is_some_and(|l| l.2 != p.hours))),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Clock>("clock")];
