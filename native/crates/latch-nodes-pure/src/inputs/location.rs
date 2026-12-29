//! registry/inputs/location (Location): where this device is, from a position watch the node
//! starts in its first frame (`watchPosition`, the host's location services natively). Each fix
//! fires Updated once, however many land between two frames; an error keeps the last fix.

use latch_core::net::{GeoEvent, GeoFix, Net};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

pub const NODES: &[Ported] =
    &[Ported::new::<Location>("location").faked_tests("they give the page a geolocation of their own")];

/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;
/// The watch's `maximumAge` and `timeout`, in ms.
const MAXIMUM_AGE: f64 = 30000.0;
const TIMEOUT: f64 = 60000.0;

/// `LocationWatch`: made in the first frame, again when Precise changes (keeping the fix).
struct Watch {
    id: Option<u32>,
    precise: bool,
    fix: Option<GeoFix>,
    fixes: u64,
    reported: u64,
    error: Option<String>,
}

/// `describeError(e)`.
fn describe_error(code: u32) -> &'static str {
    match code {
        1 => "not allowed (allow location for this site in the browser)",
        2 => "position unavailable",
        _ => "timed out, still trying",
    }
}

impl Watch {
    /// `startWatch(s)`.
    fn start(precise: bool, fix: Option<GeoFix>, net: Option<&mut (dyn Net + '_)>) -> Watch {
        let mut w = Watch { id: None, precise, fix, fixes: 0, reported: 0, error: None };
        match net.and_then(|n| n.geo_watch(precise, MAXIMUM_AGE, TIMEOUT)) {
            Some(id) => w.id = Some(id),
            None => w.error = Some("this browser has no location".into()),
        }
        w
    }

    /// What the watch heard since the last frame, as its callbacks would have set it.
    fn hear(&mut self, net: &mut dyn Net) {
        let Some(id) = self.id else { return };
        for e in net.geo_events(id) {
            match e {
                GeoEvent::Fix(f) => {
                    self.fix = Some(f);
                    self.fixes += 1;
                    self.error = None;
                }
                GeoEvent::Error(code) => self.error = Some(describe_error(code).into()),
            }
        }
    }

    /// The locationState entry's `dispose`: the watch cleared.
    fn clear(&mut self, net: &mut dyn Net) {
        if let Some(id) = self.id.take() {
            net.geo_clear(id);
        }
    }
}

#[derive(Default)]
pub struct Location {
    watch: Option<Watch>,
}

impl Node for Location {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let precise = ctx.bool("precise", false);
        // Between frames the callbacks ran: what they heard lands before this frame reads it.
        if let (Some(w), Some(net)) = (self.watch.as_mut(), ctx.net()) {
            w.hear(net);
        }
        if let Some(w) = self.watch.as_mut()
            && w.precise != precise
        {
            // Changing Precise restarts the watch with the new setting, keeping the last fix.
            let fix = w.fix.take();
            if let Some(net) = ctx.net() {
                w.clear(net);
            }
            self.watch = Some(Watch::start(precise, fix, ctx.net()));
        }
        let w = match &mut self.watch {
            Some(w) => w,
            none => none.insert(Watch::start(precise, None, ctx.net())),
        };
        let updated = w.fixes != w.reported;
        w.reported = w.fixes;
        let f = w.fix.as_ref();
        let num = |v: Option<f64>| Value::Num(v.unwrap_or(-1.0));
        let mut out = Outputs::new();
        out.insert("latitude".into(), Value::Num(f.map_or(0.0, |f| f.latitude)));
        out.insert("longitude".into(), Value::Num(f.map_or(0.0, |f| f.longitude)));
        out.insert("accuracy".into(), num(f.map(|f| f.accuracy)));
        out.insert("altitude".into(), num(f.and_then(|f| f.altitude)));
        out.insert("speed".into(), num(f.and_then(|f| f.speed)));
        out.insert("updated".into(), Value::Num(if updated { TRIGGER } else { 0.0 }));
        let status = match (&w.error, f) {
            (Some(e), _) => e.as_str(),
            (None, Some(_)) => "located",
            (None, None) => "waiting for a position",
        };
        out.insert("status".into(), Value::from(status));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(w) = self.watch.as_mut() {
            w.clear(net);
        }
    }
}
