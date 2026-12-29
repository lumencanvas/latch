//! The system's location service, run on a thread of its own by the half written for this system,
//! and what it has said so far.

#[cfg(all(feature = "location", target_os = "linux"))]
mod linux;
#[cfg(all(feature = "location", target_os = "macos"))]
mod mac;
#[cfg(all(feature = "location", windows))]
mod windows;

use latch_core::net::GeoFix;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

/// `GeolocationPositionError`'s codes: the person, or the system for them, said no; and the system
/// can't say where it is.
#[cfg_attr(not(feature = "location"), allow(dead_code))]
pub(super) const DENIED: u32 = 1;
#[cfg_attr(not(all(feature = "location", any(target_os = "linux", windows))), allow(dead_code))]
pub(super) const UNAVAILABLE: u32 = 2;

/// This system's half: it tells [`Shared`] what it hears until told to stop. None: no location here.
fn platform() -> Option<fn(&Arc<Shared>)> {
    #[cfg(all(feature = "location", target_os = "linux"))]
    return Some(linux::run);
    #[cfg(all(feature = "location", target_os = "macos"))]
    return Some(mac::run);
    #[cfg(all(feature = "location", windows))]
    return Some(windows::run);
    #[allow(unreachable_code)]
    None
}

/// A fix as the system gave it, with when.
#[derive(Clone)]
pub(super) struct Heard {
    pub fix: GeoFix,
    pub at: Instant,
}

/// What the system has said so far.
#[derive(Clone, Default)]
pub(super) struct Said {
    /// How many fixes, and the last.
    pub fixes: u64,
    pub last: Option<Heard>,
    /// How many times it failed, and why it's failing now, if it is: a fix ends a failure.
    pub failures: u64,
    pub failing: Option<u32>,
}

/// What this system's half and the watches share.
#[derive(Default)]
pub(super) struct Shared {
    said: Mutex<Said>,
    precise: AtomicBool,
    stop: AtomicBool,
}

#[cfg_attr(not(feature = "location"), allow(dead_code))]
impl Shared {
    fn said(&self) -> MutexGuard<'_, Said> {
        self.said.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn heard(&self, fix: GeoFix) {
        let mut said = self.said();
        said.fixes += 1;
        said.last = Some(Heard { fix, at: Instant::now() });
        said.failing = None;
    }

    /// It can't, or may not, say where it is. Said again, it's the same failure.
    pub fn fail(&self, code: u32) {
        let mut said = self.said();
        if said.failing != Some(code) {
            said.failures += 1;
            said.failing = Some(code);
        }
    }

    /// Whether a watch asked for `enableHighAccuracy`.
    pub fn precise(&self) -> bool {
        self.precise.load(Ordering::Acquire)
    }

    pub fn stopping(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }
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
    pub fn start() -> Option<Service> {
        let run = platform()?;
        let shared = Arc::<Shared>::default();
        let thread = Arc::clone(&shared);
        std::thread::Builder::new().name("latch-location".into()).spawn(move || run(&thread)).ok()?;
        Some(Service { shared })
    }

    /// A watch asked for `enableHighAccuracy`: the best accuracy from then on.
    pub fn want_precise(&self, precise: bool) {
        if precise {
            self.shared.precise.store(true, Ordering::Release);
        }
    }

    pub fn said(&self) -> Said {
        self.shared.said().clone()
    }

    /// One with no system behind it, and what a test says for it.
    #[cfg(test)]
    pub fn told() -> (Service, Arc<Shared>) {
        let shared = Arc::<Shared>::default();
        (Service { shared: Arc::clone(&shared) }, shared)
    }
}
