//! A host's position watches (`navigator.geolocation.watchPosition`, the Location node's).
//!
//! - `latch run --position <lat>,<lon>[,<accuracy>]`: every watch's fix is that, on any platform
//!   (a kiosk that doesn't move, or a check).
//! - Otherwise, with the `location` feature, the system's ([`system`]): CoreLocation on macOS,
//!   Windows.Devices.Geolocation, GeoClue on Linux.
//! - Elsewhere there's no location (the node says so), as in a browser without it.
//!
//! As the browser's watch: a fix younger than `maximumAge` is given at once; no fix within
//! `timeout` gives error 3 (timed out), and the watch goes on; a refusal is error 1, and a system
//! that can't say is error 2, each once.

mod system;

use latch_core::net::{GeoEvent, GeoFix};
use std::collections::HashMap;
use std::time::{Duration, Instant};

struct Watch {
    /// When it began waiting for a fix (its start, its last fix, or its last timeout).
    waiting_since: Instant,
    timeout: Duration,
    /// How many of the system's fixes and failures it has had.
    fixes: u64,
    failures: u64,
    queue: Vec<GeoEvent>,
}

/// The watches, by id (counting from 1).
#[derive(Default)]
pub struct Geo {
    /// `--position`.
    pub position: Option<GeoFix>,
    made: u32,
    watches: HashMap<u32, Watch>,
    system: Option<system::Service>,
}

impl Geo {
    /// `watchPosition(…, { enableHighAccuracy: precise, maximumAge, timeout })`: its id, or None
    /// where there is no location.
    pub fn watch(&mut self, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32> {
        let now = Instant::now();
        let mut queue = Vec::new();
        let mut fixes = 0;
        if let Some(fix) = &self.position {
            queue.push(GeoEvent::Fix(fix.clone()));
        } else {
            if self.system.is_none() {
                self.system = Some(system::Service::start()?);
            }
            let service = self.system.as_ref()?;
            service.want_precise(precise);
            let said = service.said();
            fixes = said.fixes;
            let young = |h: &system::Heard| now.duration_since(h.at).as_secs_f64() * 1000.0 <= maximum_age;
            if let Some(h) = said.last.filter(young) {
                queue.push(GeoEvent::Fix(h.fix));
            }
        }
        self.made += 1;
        let timeout = Duration::from_secs_f64((timeout.max(0.0) / 1000.0).min(1e9));
        self.watches.insert(self.made, Watch { waiting_since: now, timeout, fixes, failures: 0, queue });
        Some(self.made)
    }

    /// `clearWatch(id)`. The system stops when no watch is left.
    pub fn clear(&mut self, id: u32) {
        self.watches.remove(&id);
        if self.watches.is_empty() {
            self.system = None;
        }
    }

    /// What watch `id` heard since the last call, in order.
    pub fn events(&mut self, id: u32) -> Vec<GeoEvent> {
        let now = Instant::now();
        let said = self.system.as_ref().map(system::Service::said);
        let Some(w) = self.watches.get_mut(&id) else { return Vec::new() };
        let mut failing = false;
        if let Some(said) = said {
            if said.fixes > w.fixes
                && let Some(h) = said.last
            {
                w.fixes = said.fixes;
                w.queue.push(GeoEvent::Fix(h.fix));
            }
            if let Some(code) = said.failing {
                failing = true;
                if said.failures > w.failures {
                    w.queue.push(GeoEvent::Error(code));
                }
            }
            w.failures = said.failures;
        }
        if w.queue.iter().any(|e| matches!(e, GeoEvent::Fix(_))) {
            w.waiting_since = now;
        } else if self.position.is_none() && !failing && now.duration_since(w.waiting_since) >= w.timeout {
            w.waiting_since = now;
            w.queue.push(GeoEvent::Error(3));
        }
        std::mem::take(&mut w.queue)
    }
}

/// `--position`'s value: `<lat>,<lon>[,<accuracy>]` in degrees and metres (10 when not given).
pub fn parse_position(v: &str) -> Option<GeoFix> {
    let parts: Vec<f64> = v.split(',').map(|p| p.trim().parse::<f64>()).collect::<Result<_, _>>().ok()?;
    let (latitude, longitude, accuracy) = match parts[..] {
        [a, b] => (a, b, 10.0),
        [a, b, c] => (a, b, c),
        _ => return None,
    };
    let ok = (-90.0..=90.0).contains(&latitude) && (-180.0..=180.0).contains(&longitude) && accuracy >= 0.0;
    ok.then_some(GeoFix { latitude, longitude, accuracy, altitude: None, speed: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_given_position_is_every_watchs_fix_at_once() {
        assert!(parse_position("91,0").is_none());
        assert!(parse_position("1,2,3,4").is_none());
        assert!(parse_position("a,b").is_none());
        let fix = parse_position("51.5, -0.12").expect("a position");
        assert_eq!((fix.latitude, fix.longitude, fix.accuracy), (51.5, -0.12, 10.0));
        let mut geo = Geo { position: Some(fix.clone()), ..Geo::default() };
        let a = geo.watch(true, 30000.0, 0.0).expect("a watch");
        let b = geo.watch(false, 0.0, 0.0).expect("another");
        assert_ne!(a, b);
        assert_eq!(geo.events(a), vec![GeoEvent::Fix(fix.clone())]);
        // Once; no timeout follows a fixed position.
        assert_eq!(geo.events(a), vec![]);
        assert_eq!(geo.events(b), vec![GeoEvent::Fix(fix)]);
        geo.clear(a);
        assert_eq!(geo.events(a), vec![]);
    }

    /// A fix, a refusal, and a fix after it (location allowed again), each once; a refused watch
    /// doesn't time out.
    #[test]
    fn a_watch_hears_what_the_system_says_once() {
        let (service, says) = system::Service::told();
        let mut geo = Geo { system: Some(service), ..Geo::default() };
        let id = geo.watch(false, 0.0, 0.0).expect("a watch");
        assert_eq!(geo.events(id), vec![GeoEvent::Error(3)], "no fix within the timeout");
        let fix = GeoFix { latitude: 1.0, longitude: 2.0, accuracy: 3.0, altitude: None, speed: None };
        says.heard(fix.clone());
        assert_eq!(geo.events(id), vec![GeoEvent::Fix(fix.clone())]);
        says.fail(system::DENIED);
        says.fail(system::DENIED);
        assert_eq!(geo.events(id), vec![GeoEvent::Error(1)]);
        assert_eq!(geo.events(id), vec![]);
        says.heard(fix.clone());
        assert_eq!(geo.events(id), vec![GeoEvent::Fix(fix.clone())]);
        says.fail(system::UNAVAILABLE);
        assert_eq!(geo.events(id), vec![GeoEvent::Error(2)]);
        // A second watch hears of a failure that came before it, and gets a fix young enough.
        let second = geo.watch(true, 60000.0, 1000.0).expect("another");
        assert_eq!(geo.events(second), vec![GeoEvent::Fix(fix), GeoEvent::Error(2)]);
        assert!(says.precise() && !says.stopping());
        geo.clear(id);
        geo.clear(second);
        assert!(says.stopping(), "the system stops with the last watch");
    }
}
