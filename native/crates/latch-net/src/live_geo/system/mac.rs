//! CoreLocation: a `CLLocationManager` made on the service's thread, its delegate's calls delivered by
//! that thread's run loop, which turns every quarter second to see whether it should stop or change
//! its accuracy.
//!
//! macOS answers an app: `latch` inside an app bundle asks (its prompt, once) and gets fixes, but run
//! bare from a terminal it's refused (error 1), whatever the terminal may do. Measured on 12.7 with a
//! probe both ways.

use super::{DENIED, Shared};
use latch_core::net::GeoFix;
use objc2::rc::Retained;
use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AllocAnyThread, DefinedClass, define_class, msg_send};
use objc2_core_location::{
    CLAuthorizationStatus, CLError, CLLocation, CLLocationManager, CLLocationManagerDelegate, kCLLocationAccuracyBest,
    kCLLocationAccuracyHundredMeters,
};
use objc2_foundation::{NSArray, NSDate, NSDefaultRunLoopMode, NSError, NSRunLoop};
use std::sync::Arc;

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
            self.ivars().shared.heard(fix);
        }

        #[unsafe(method(locationManager:didFailWithError:))]
        fn failed(&self, _manager: &CLLocationManager, error: &NSError) {
            // Unknown for now (`kCLErrorLocationUnknown`): it keeps trying, as the timeout
            // reports. Refused: error 1.
            if error.code() == CLError::Denied.0 {
                self.ivars().shared.fail(DENIED);
            }
        }

        #[unsafe(method(locationManagerDidChangeAuthorization:))]
        fn authorization(&self, manager: &CLLocationManager) {
            // SAFETY: a property read on the manager calling its delegate.
            let status = unsafe { manager.authorizationStatus() };
            if status == CLAuthorizationStatus::Denied || status == CLAuthorizationStatus::Restricted {
                self.ivars().shared.fail(DENIED);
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

pub(super) fn run(shared: &Arc<Shared>) {
    // SAFETY: the manager is made, used and dropped on this thread, whose run loop delivers
    // its delegate's calls; the delegate outlives it (dropped after, below).
    unsafe {
        let delegate = Delegate::new(Arc::clone(shared));
        let manager = CLLocationManager::new();
        manager.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        let mut precise = shared.precise();
        let accuracy = |p: bool| if p { kCLLocationAccuracyBest } else { kCLLocationAccuracyHundredMeters };
        manager.setDesiredAccuracy(accuracy(precise));
        manager.requestWhenInUseAuthorization();
        manager.startUpdatingLocation();
        let run_loop = NSRunLoop::currentRunLoop();
        while !shared.stopping() {
            run_loop.runMode_beforeDate(NSDefaultRunLoopMode, &NSDate::dateWithTimeIntervalSinceNow(0.25));
            let now = shared.precise();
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
