//! Windows.Devices.Geolocation's `Geolocator`, called as Chromium calls it
//! (services/device/geolocation/win/location_provider_winrt.cc): positions a metre apart, location
//! turned off is a refusal, and an altitude is one above the ellipsoid whose accuracy is known.
//!
//! Its events come on threads of Windows' own. Whether this program may know where it is, the person
//! says in Settings (Privacy & security, Location).

use super::{DENIED, Shared, UNAVAILABLE};
use latch_core::net::GeoFix;
use std::sync::Arc;
use std::time::Duration;
use windows::Devices::Geolocation::{
    AltitudeReferenceSystem, Geolocator, PositionAccuracy, PositionChangedEventArgs, PositionStatus,
    StatusChangedEventArgs,
};
use windows::Foundation::{IReference, TypedEventHandler};
use windows::core::{Ref, Result};

pub(super) fn run(shared: &Arc<Shared>) {
    if let Err(e) = watch(shared) {
        eprintln!("latch: no location: {e}");
        shared.fail(UNAVAILABLE);
    }
}

fn watch(shared: &Arc<Shared>) -> Result<()> {
    let locator = Geolocator::new()?;
    // Neither is needed for a position.
    let _ = locator.SetMovementThreshold(1.0);
    let mut precise = shared.precise();
    let _ = locator.SetDesiredAccuracy(accuracy(precise));

    let hears = Arc::clone(shared);
    let moved = TypedEventHandler::new(move |_: Ref<Geolocator>, args: Ref<PositionChangedEventArgs>| {
        if let Ok(fix) = args.ok().and_then(fix) {
            hears.heard(fix);
        }
        Ok(())
    });
    let hears = Arc::clone(shared);
    let changed = TypedEventHandler::new(move |_: Ref<Geolocator>, args: Ref<StatusChangedEventArgs>| {
        match args.ok().and_then(StatusChangedEventArgs::Status) {
            Ok(PositionStatus::Disabled) => {
                eprintln!("latch: location is off in Windows' Settings (Privacy & security, Location)");
                hears.fail(DENIED);
            }
            Ok(PositionStatus::NotAvailable) => hears.fail(UNAVAILABLE),
            _ => {}
        }
        Ok(())
    });
    let moved = locator.PositionChanged(&moved)?;
    let changed = locator.StatusChanged(&changed)?;
    while !shared.stopping() {
        std::thread::sleep(Duration::from_millis(250));
        if shared.precise() != precise {
            precise = shared.precise();
            let _ = locator.SetDesiredAccuracy(accuracy(precise));
        }
    }
    locator.RemovePositionChanged(moved)?;
    locator.RemoveStatusChanged(changed)
}

fn accuracy(precise: bool) -> PositionAccuracy {
    if precise { PositionAccuracy::High } else { PositionAccuracy::Default }
}

fn fix(args: &PositionChangedEventArgs) -> Result<GeoFix> {
    let at = args.Position()?.Coordinate()?;
    let point = at.Point()?;
    let place = point.Position()?;
    let known = |value: Result<IReference<f64>>| value.and_then(|v| v.Value()).ok().filter(|v| v.is_finite());
    let above_ellipsoid = point.AltitudeReferenceSystem()? == AltitudeReferenceSystem::Ellipsoid;
    Ok(GeoFix {
        latitude: place.Latitude,
        longitude: place.Longitude,
        accuracy: at.Accuracy()?,
        altitude: known(at.AltitudeAccuracy()).filter(|_| above_ellipsoid).map(|_| place.Altitude),
        speed: known(at.Speed()),
    })
}
