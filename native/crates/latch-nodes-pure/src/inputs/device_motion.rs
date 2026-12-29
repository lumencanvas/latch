//! registry/inputs/device-motion (Phone Motion): a phone's tilt, heading, acceleration and
//! rotation, and a trigger on a hard shake. The readings are the page's (services/input/motion.ts):
//! they outlive Stop and are shared by every Phone Motion node, and the window's events are heard
//! only while some node holds the sensors. A desktop host sends no events, as a desktop browser
//! sends none.

use latch_core::net::{MotionEvent, Net};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::js_hypot;

pub const NODES: &[Ported] =
    &[Ported::new::<DeviceMotion>("device-motion").faked_tests("they fire the window's motion events themselves")];

/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;

/// `MotionState`: the last readings, and how many events gave them.
#[derive(Clone, Default)]
struct Readings {
    tilt_x: f64,
    tilt_y: f64,
    heading: f64,
    accel: [f64; 3],
    rotation: [f64; 3],
    events: u64,
}

/// `num(v)`: a finite number, else 0.
fn num(v: Option<f64>) -> f64 {
    v.filter(|n| n.is_finite()).unwrap_or(0.0)
}

/// The motion service: the readings, and the nodes holding the sensors (`acquireMotion`), whose
/// window listeners hear events only while one does.
#[derive(Default)]
pub struct Motion {
    state: Readings,
    holders: Vec<String>,
}

impl Motion {
    /// What the window's listeners heard, if any were attached.
    fn hear(&mut self, events: Vec<MotionEvent>) {
        if self.holders.is_empty() {
            return;
        }
        let s = &mut self.state;
        for e in events {
            match e {
                MotionEvent::Orientation { alpha, beta, gamma, compass } => {
                    // `webkitCompassHeading` where Safari gives it, else from alpha, else kept.
                    s.heading = compass.or(alpha.map(|a| (360.0 - a) % 360.0)).unwrap_or(s.heading);
                    s.tilt_x = num(gamma);
                    s.tilt_y = num(beta);
                }
                MotionEvent::Motion { acceleration, gravity, rotation } => {
                    // Without gravity where the device can (`acceleration.x != null`).
                    let a = if acceleration.is_some_and(|a| a[0].is_some()) { acceleration } else { gravity };
                    s.accel = a.map_or([0.0; 3], |a| a.map(num));
                    s.rotation = rotation.map_or([0.0; 3], |r| r.map(num));
                }
            }
            s.events += 1;
        }
    }
}

impl Shared for Motion {
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        self.holders.retain(|n| valid(n));
    }

    /// Stop: every hold released; the readings stay.
    fn dispose_all(&mut self, _net: &mut dyn Net) {
        self.holders.clear();
    }
}

/// `motionNodeState`: when the last shake fired, and how many events had been seen.
#[derive(Default)]
pub struct DeviceMotion {
    seen: Option<(f64, u64)>,
}

impl Node for DeviceMotion {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let threshold = ctx.num("shakeThreshold", 15.0);
        let now = ctx.performance_now();
        let (events, permission) = ctx.net().map(|n| (n.motion_events(), n.motion_permission())).unwrap_or_default();
        let motion = ctx.shared::<Motion>();
        motion.hear(events);
        // Start from the readings seen so far: one left over from an earlier run isn't a new shake.
        let (last_shake, seen) = self.seen.get_or_insert_with(|| {
            if !motion.holders.contains(&id) {
                motion.holders.push(id.clone());
            }
            (f64::NEG_INFINITY, motion.state.events)
        });
        let m = motion.state.clone();
        let magnitude = js_hypot(&m.accel);
        // Only a new reading can be a shake, and one shake per 400 ms.
        let fresh = m.events != *seen;
        *seen = m.events;
        let shake = fresh && magnitude > threshold && now - *last_shake > 400.0;
        if shake {
            *last_shake = now;
        }
        let status = match permission.as_str() {
            "denied" => "not allowed (allow it in the browser settings)",
            "unknown" => "tap Allow motion",
            _ if m.events > 0 => "listening",
            _ => "waiting for motion (no sensor on this device?)",
        };
        let mut out = Outputs::new();
        out.insert("tiltX".into(), Value::Num(m.tilt_x));
        out.insert("tiltY".into(), Value::Num(m.tilt_y));
        out.insert("heading".into(), Value::Num(m.heading));
        out.insert("accelX".into(), Value::Num(m.accel[0]));
        out.insert("accelY".into(), Value::Num(m.accel[1]));
        out.insert("accelZ".into(), Value::Num(m.accel[2]));
        out.insert("rotationRate".into(), Value::array(m.rotation.iter().map(|&r| Value::Num(r)).collect()));
        out.insert("shake".into(), Value::Num(if shake { TRIGGER } else { 0.0 }));
        out.insert("status".into(), Value::from(status));
        Ok(out)
    }
}
