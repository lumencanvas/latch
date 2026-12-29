/** The icon a connection type names (`icon` in its definition). */
import type { Component } from 'vue'
import { Bluetooth, Cable, Globe, Plug, Radio, RadioTower, Sparkles, Usb } from '@lucide/vue'

const ICONS: Record<string, Component> = {
  plug: Plug, radio: Radio, 'radio-tower': RadioTower, globe: Globe, cable: Cable, bluetooth: Bluetooth, usb: Usb, sparkles: Sparkles,
}
export const connectionIcon = (name: string): Component => ICONS[name] ?? Plug
