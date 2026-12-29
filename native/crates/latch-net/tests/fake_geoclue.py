"""A stand-in for GeoClue, for the Linux player's build to ask (.github/workflows/player.yml).

    DBUS_SYSTEM_BUS_ADDRESS=<a bus of your own> python3 fake_geoclue.py allow|refuse

It has one client, which has to say who it is and how closely it asks, as GeoClue's does, and hears
where it is a moment after it starts. With `refuse` it's told no, in GeoClue's words. It prints
`ready` once it's on the bus.
"""

import sys

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

GEOCLUE = "org.freedesktop.GeoClue2"
PROPERTIES = "org.freedesktop.DBus.Properties"
CLIENT_PATH = "/org/freedesktop/GeoClue2/Client/1"
PLACE_PATH = CLIENT_PATH + "/Location/0"
# The lowest double: GeoClue's word for an altitude it doesn't know.
UNKNOWN_ALTITUDE = -sys.float_info.max


class Denied(dbus.DBusException):
    _dbus_error_name = "org.freedesktop.DBus.Error.AccessDenied"


class Manager(dbus.service.Object):
    @dbus.service.method(GEOCLUE + ".Manager", out_signature="o")
    def GetClient(self):
        return dbus.ObjectPath(CLIENT_PATH)


class Client(dbus.service.Object):
    asked = {}

    @dbus.service.method(PROPERTIES, in_signature="ssv")
    def Set(self, _interface, name, value):
        self.asked[str(name)] = value

    @dbus.service.method(GEOCLUE + ".Client")
    def Start(self):
        if self.asked.get("DesktopId") != "latch" or self.asked.get("RequestedAccuracyLevel") not in (6, 8):
            raise Denied(f"asked with {self.asked}")
        if sys.argv[1] == "refuse":
            raise Denied("'latch' disallowed, no agent for UID 1000")
        GLib.timeout_add(200, self.moved)

    @dbus.service.method(GEOCLUE + ".Client")
    def Stop(self):
        pass

    def moved(self):
        self.LocationUpdated("/", PLACE_PATH)
        return False

    @dbus.service.signal(GEOCLUE + ".Client", signature="oo")
    def LocationUpdated(self, old, new):
        pass


class Place(dbus.service.Object):
    @dbus.service.method(PROPERTIES, in_signature="s", out_signature="a{sv}")
    def GetAll(self, _interface):
        return {"Latitude": 51.5, "Longitude": -0.12, "Accuracy": 25.0, "Altitude": UNKNOWN_ALTITUDE, "Speed": 1.5}


DBusGMainLoop(set_as_default=True)
bus = dbus.SystemBus()
objects = [
    Manager(bus, "/org/freedesktop/GeoClue2/Manager"),
    Client(bus, CLIENT_PATH),
    Place(bus, PLACE_PATH),
]
name = dbus.service.BusName(GEOCLUE, bus)
print("ready", flush=True)
GLib.MainLoop().run()
