import type { Component } from 'vue'
import { Battery, Bike, Bluetooth, Brain, Footprints, HeartPulse, Info, Printer, Thermometer, Vibrate } from '@lucide/vue'
import type { BleDeviceProfile } from '@/services/ble/defineDeviceProfile'

const ICONS: Record<string, Component> = {
  brain: Brain,
  printer: Printer,
  'heart-pulse': HeartPulse,
  battery: Battery,
  info: Info,
  thermometer: Thermometer,
  bike: Bike,
  footprints: Footprints,
  vibrate: Vibrate,
}

/** A device profile's icon; one not listed here gets the Bluetooth sign. */
export const profileIcon = (profile: BleDeviceProfile): Component => ICONS[profile.icon] ?? Bluetooth
