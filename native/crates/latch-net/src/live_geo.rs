//! A host's position watches (`navigator.geolocation.watchPosition`, the Location node's).
//!
//! - `latch run --position <lat>,<lon>[,<accuracy>]`: every watch's fix is that, on any platform
//!   (a kiosk that doesn't move, or a check).
//! - Otherwise, with the `location` feature on macOS, CoreLocation's, on a thread of its own with
//!   a run loop. macOS answers an app: `latch` inside an app bundle asks (its prompt, once) and
//!   gets fixes, but run bare from a terminal it's refused (error 1), whatever the terminal may do.
//!   Measured on 12.7 with a probe both ways.
//! - Elsewhere there's no location (the node says so), as in a browser without it.
//!
//! As the browser's watch: a fix younger than `maximumAge` is given at once; no fix within
//! `timeout` gives error 3 (timed out), and the watch goes on; a refusal is error 1, once.

use latch_core::net::{GeoEvent, GeoFix};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// A fix as the system gave it, with when.
#[derive(Clone)]
#[cfg_attr(not(all(feature = "location", target_os = "macos")), allow(dead_code))]
struct Heard {
    fix: GeoFix,
    at: Instant,
}

struct Watch {
    /// When it began waiting for a fix (its start, its last fix, or its last timeout).
    waiting_since: Instant,
    timeout: Duration,
    /// The system's fixes it has had (their count).
    #[cfg_attr(not(all(feature = "location", target_os = "macos")), allow(dead_code))]
    seen: u64,
    refused: bool,
    queue: Vec<GeoEvent>,
}

/// The watches, by id (counting from 1).
#[derive(Default)]
pub struct Geo {
    /// `--position`.
    pub position: Option<GeoFix>,
    made: u32,
    watches: HashMap<u32, Watch>,
    #[cfg(all(feature = "location", target_os = "macos"))]
    system: Option<system::Service>,
}

impl Geo {
    /// `watchPosition(…, { enableHighAccuracy: precise, maximumAge, timeout })`: its id, or None
    /// where there is no location.
    pub fn watch(&mut self, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32> {
        let now = Instant::now();
        let mut queue = Vec::new();
        let mut seen = 0;
        if let Some(fix) = &self.position {
            queue.push(GeoEvent::Fix(fix.clone()));
        } else {
            #[cfg(all(feature = "location", target_os = "macos"))]
            {
                let service = self.system.get_or_insert_with(system::Service::start);
                service.want_precise(precise);
                let (count, last) = service.last();
                seen = count;
                let young = |h: &Heard| now.duration_since(h.at).as_secs_f64() * 1000.0 <= maximum_age;
                if let Some(h) = last.filter(young) {
                    queue.push(GeoEvent::Fix(h.fix));
                }
            }
            #[cfg(not(all(feature = "location", target_os = "macos")))]
            {
                let _ = (precise, maximum_age, &mut seen);
                return None;
            }
        }
        self.made += 1;
        let timeout = Duration::from_secs_f64((timeout.max(0.0) / 1000.0).min(1e9));
        self.watches.insert(self.made, Watch { waiting_since: now, timeout, seen, refused: false, queue });
        Some(self.made)
    }

    /// `clearWatch(id)`. The system stops when no watch is left.
    pub fn clear(&mut self, id: u32) {
        self.watches.remove(&id);
        #[cfg(all(feature = "location", target_os = "macos"))]
        if self.watches.is_empty() {
            self.system = None;
        }
    }

    /// What watch `id` heard since the last call, in order.
    pub fn events(&mut self, id: u32) -> Vec<GeoEvent> {
        let now = Instant::now();
        #[cfg(all(feature = "location", target_os = "macos"))]
        let heard = self.system.as_ref().map(|s| (s.last(), s.refused()));
        let Some(w) = self.watches.get_mut(&id) else { return Vec::new() };
        #[cfg(all(feature = "location", target_os = "macos"))]
        if let Some(((count, last), refused)) = heard {
            if count > w.seen
                && let Some(h) = last
            {
                w.seen = count;
                w.queue.push(GeoEvent::Fix(h.fix));
            }
            if refused && !w.refused {
                w.refused = true;
                w.queue.push(GeoEvent::Error(1));
            }
        }
        if w.queue.iter().any(|e| matches!(e, GeoEvent::Fix(_))) {
            w.waiting_since = now;
        } else if self.position.is_none() && !w.refused && now.duration_since(w.waiting_since) >= w.timeout {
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

#[cfg(all(feature = "location", target_os = "macos"))]
mod system {
    //! CoreLocation on a thread of its own: a `CLLocationManager` made there, its delegate's calls
    //! delivered by that thread's run loop, which turns every quarter second to see whether it
    //! should stop or change its accuracy.

    use super::Heard;
    use latch_core::net::GeoFix;
    use objc2::rc::Retained;
    use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{AllocAnyThread, DefinedClass, define_class, msg_send};
    use objc2_core_location::{
        CLAuthorizationStatus, CLError, CLLocation, CLLocationManager, CLLocationManagerDelegate,
        kCLLocationAccuracyBest, kCLLocationAccuracyHundredMeters,
    };
    use objc2_foundation::{NSArray, NSDate, NSDefaultRunLoopMode, NSError, NSRunLoop};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    #[derive(Default)]
    struct State {
        count: u64,
        last: Option<Heard>,
        refused: bool,
    }

    struct Shared {
        state: Mutex<State>,
        precise: AtomicBool,
        stop: AtomicBool,
    }

    /// The running service; dropping it stops it.
    pub(super) struct Service {
        shared: Arc<Shared>,
    }

    impl Drop for Service {
        fn drop(&mut self) {
            self.shared.stop.store(true, Ordering::Release);
        }
    }

    impl Service {
        pub fn start() -> Service {
            let shared = Arc::new(Shared {
                state: Mutex::default(),
                precise: AtomicBool::new(false),
                stop: AtomicBool::new(false),
            });
            let thread = Arc::clone(&shared);
            let started = std::thread::Builder::new().name("latch-location".into()).spawn(move || run(&thread));
            if started.is_err() {
                shared.state.lock().unwrap_or_else(|e| e.into_inner()).refused = true;
            }
            Service { shared }
        }

        /// A watch asked for `enableHighAccuracy`: the best accuracy from then on.
        pub fn want_precise(&self, precise: bool) {
            if precise {
                self.shared.precise.store(true, Ordering::Release);
            }
        }

        /// How many fixes it has had, and the last.
        pub fn last(&self) -> (u64, Option<Heard>) {
            let s = self.shared.state.lock().unwrap_or_else(|e| e.into_inner());
            (s.count, s.last.clone())
        }

        pub fn refused(&self) -> bool {
            self.shared.state.lock().unwrap_or_else(|e| e.into_inner()).refused
        }
    }

    struct Ivars {
        shared: Arc<Shared>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "LatchLocationDelegate"]
        #[ivars = Ivars]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl CLLocationManagerDelegate for Delegate {
            #[unsafe(method(locationManager:didUpdateLocations:))]
            fn updated(&self, _manager: &CLLocationManager, locations: &NSArray<CLLocation>) {
                let Some(l) = locations.lastObject() else { return };
                // SAFETY: plain property reads of the location CoreLocation hands the delegate.
                let fix = unsafe {
                    let c = l.coordinate();
                    GeoFix {
                        latitude: c.latitude,
                        longitude: c.longitude,
                        accuracy: l.horizontalAccuracy(),
                        // As the browser's: null where the system doesn't know.
                        altitude: (l.verticalAccuracy() > 0.0).then(|| l.altitude()),
                        speed: (l.speed() >= 0.0).then(|| l.speed()),
                    }
                };
                let mut s = self.ivars().shared.state.lock().unwrap_or_else(|e| e.into_inner());
                s.count += 1;
                s.last = Some(Heard { fix, at: Instant::now() });
            }

            #[unsafe(method(locationManager:didFailWithError:))]
            fn failed(&self, _manager: &CLLocationManager, error: &NSError) {
                // Unknown for now (`kCLErrorLocationUnknown`): it keeps trying, as the timeout
                // reports. Refused: error 1.
                if error.code() == CLError::Denied.0 {
                    self.ivars().shared.state.lock().unwrap_or_else(|e| e.into_inner()).refused = true;
                }
            }

            #[unsafe(method(locationManagerDidChangeAuthorization:))]
            fn authorization(&self, manager: &CLLocationManager) {
                // SAFETY: a property read on the manager calling its delegate.
                let status = unsafe { manager.authorizationStatus() };
                if status == CLAuthorizationStatus::Denied || status == CLAuthorizationStatus::Restricted {
                    self.ivars().shared.state.lock().unwrap_or_else(|e| e.into_inner()).refused = true;
                }
            }
        }
    );

    impl Delegate {
        fn new(shared: Arc<Shared>) -> Retained<Self> {
            let this = Self::alloc().set_ivars(Ivars { shared });
            // SAFETY: NSObject's init, on a freshly allocated instance.
            unsafe { msg_send![super(this), init] }
        }
    }

    fn run(shared: &Arc<Shared>) {
        // SAFETY: the manager is made, used and dropped on this thread, whose run loop delivers
        // its delegate's calls; the delegate outlives it (dropped after, below).
        unsafe {
            let delegate = Delegate::new(Arc::clone(shared));
            let manager = CLLocationManager::new();
            manager.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            let mut precise = shared.precise.load(Ordering::Acquire);
            let accuracy = |p: bool| if p { kCLLocationAccuracyBest } else { kCLLocationAccuracyHundredMeters };
            manager.setDesiredAccuracy(accuracy(precise));
            manager.requestWhenInUseAuthorization();
            manager.startUpdatingLocation();
            let run_loop = NSRunLoop::currentRunLoop();
            while !shared.stop.load(Ordering::Acquire) {
                run_loop.runMode_beforeDate(NSDefaultRunLoopMode, &NSDate::dateWithTimeIntervalSinceNow(0.25));
                let now = shared.precise.load(Ordering::Acquire);
                if now != precise {
                    precise = now;
                    manager.setDesiredAccuracy(accuracy(precise));
                }
            }
            manager.stopUpdatingLocation();
            manager.setDelegate(None);
            drop(manager);
            drop(delegate);
        }
    }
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
}
