//! GeoClue (`org.freedesktop.GeoClue2` on the system bus): a client of its own, started, and each
//! `LocationUpdated` signal's location read.
//!
//! GeoClue asks who's asking: `DesktopId`, the name of the app's desktop file. A desktop's own agent
//! answers for the person (GNOME's asks them, once). Where none runs, as on a kiosk with no desktop,
//! GeoClue refuses, unless its settings allow the name ([`ALLOWING`]).

use super::{DENIED, Shared, UNAVAILABLE};
use dbus::Path;
use dbus::arg::{Append, Arg, PropMap, Variant, prop_cast};
use dbus::blocking::{Connection, Proxy};
use dbus::message::MatchRule;
use latch_core::net::GeoFix;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SERVICE: &str = "org.freedesktop.GeoClue2";
const MANAGER: &str = "org.freedesktop.GeoClue2.Manager";
const CLIENT: &str = "org.freedesktop.GeoClue2.Client";
const LOCATION: &str = "org.freedesktop.GeoClue2.Location";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";

/// LATCH's desktop file, as its .deb installs it.
const DESKTOP_ID: &str = "latch";

/// `GClueAccuracyLevel`'s street and exact (which may need a GPS receiver).
const STREET: u32 = 6;
const EXACT: u32 = 8;

/// How long a call may take: GeoClue's first starts it, and `Start` waits for the person's answer.
const CALL: Duration = Duration::from_secs(60);

const ALLOWING: &str = "a desktop asks you the first time; without one, add to /etc/geoclue/geoclue.conf: \
                        [latch] allowed=true system=false users=";

pub(super) fn run(shared: &Arc<Shared>) {
    let heard = Connection::new_system().and_then(|bus| watch(&bus, shared));
    if let Err(e) = heard {
        let why = e.message().unwrap_or("no reason given");
        if e.name() == Some("org.freedesktop.DBus.Error.AccessDenied") {
            eprintln!("latch: GeoClue won't say where this is ({why}): {ALLOWING}");
            shared.fail(DENIED);
        } else {
            eprintln!("latch: no location, which GeoClue gives on Linux: {why}");
            shared.fail(UNAVAILABLE);
        }
    }
}

fn watch(bus: &Connection, shared: &Shared) -> Result<(), dbus::Error> {
    let (path,): (Path<'static>,) =
        bus.with_proxy(SERVICE, "/org/freedesktop/GeoClue2/Manager", CALL).method_call(MANAGER, "GetClient", ())?;
    let client = bus.with_proxy(SERVICE, path.clone(), CALL);
    let mut precise = shared.precise();
    set(&client, "DesktopId", DESKTOP_ID)?;
    set(&client, "RequestedAccuracyLevel", level(precise))?;
    // Where the newest location is, until it's read: a call can't be made from the signal's handler.
    let newest = Arc::new(Mutex::new(None::<Path<'static>>));
    let hears = Arc::clone(&newest);
    bus.add_match(
        MatchRule::new_signal(CLIENT, "LocationUpdated").with_sender(SERVICE).with_path(path),
        move |(_, new): (Path<'static>, Path<'static>), _, _| {
            *hears.lock().unwrap_or_else(|e| e.into_inner()) = Some(new);
            true
        },
    )?;
    let _: () = client.method_call(CLIENT, "Start", ())?;
    while !shared.stopping() {
        bus.process(Duration::from_millis(250))?;
        let new = newest.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(new) = new {
            let (values,): (PropMap,) =
                bus.with_proxy(SERVICE, new, CALL).method_call(PROPERTIES, "GetAll", (LOCATION,))?;
            if let Some(fix) = fix(&values) {
                shared.heard(fix);
            }
        }
        // A client takes another accuracy only from its next start.
        if shared.precise() != precise {
            precise = shared.precise();
            let _: () = client.method_call(CLIENT, "Stop", ())?;
            set(&client, "RequestedAccuracyLevel", level(precise))?;
            let _: () = client.method_call(CLIENT, "Start", ())?;
        }
    }
    client.method_call(CLIENT, "Stop", ())
}

fn level(precise: bool) -> u32 {
    if precise { EXACT } else { STREET }
}

fn set<T: Arg + Append>(client: &Proxy<'_, &Connection>, name: &str, value: T) -> Result<(), dbus::Error> {
    client.method_call(PROPERTIES, "Set", (CLIENT, name, Variant(value)))
}

/// A location's properties as the browser gives them: null where GeoClue doesn't know, which it
/// says with a speed of -1 and the lowest altitude there is.
fn fix(values: &PropMap) -> Option<GeoFix> {
    let value = |name: &str| prop_cast::<f64>(values, name).copied();
    Some(GeoFix {
        latitude: value("Latitude")?,
        longitude: value("Longitude")?,
        accuracy: value("Accuracy")?,
        altitude: value("Altitude").filter(|m| *m > f64::MIN),
        speed: value("Speed").filter(|s| *s >= 0.0),
    })
}
