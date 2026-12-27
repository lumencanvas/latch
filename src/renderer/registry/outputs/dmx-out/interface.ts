/**
 * The USB DMX interface each DMX Out node drives: chosen with the node's button (a click: the browser
 * asks), kept for that node in that flow for the session, and read by whichever engine runs it.
 */
import { resourceAlive, resourceKey, resourceKeyAsync } from '@/services/flowOfNode'
import type { WebSerial, WebSerialPort } from '@/services/hardware/webSerial'

export type Port = WebSerialPort & { setSignals?(signals: { break?: boolean }): Promise<void> }

/** The port each node chose this session (resourceKey → port), kept across Stop and Play. */
export const chosen = new Map<string, Port>()

/** The port the node's Choose interface… button chose. */
export function chosenPort(nodeId: string): Port | undefined {
  const key = resourceKey(nodeId)
  return key ? chosen.get(key) : undefined
}

export function serialApi(): WebSerial | undefined {
  return typeof navigator !== 'undefined' ? (navigator as Navigator & { serial?: WebSerial }).serial : undefined
}

const hex = (n: number) => n.toString(16).padStart(4, '0')

/** "0403:6001" for a port's USB ids, or null. */
export function usbOf(port: Port): string | null {
  const { usbVendorId: v, usbProductId: p } = port.getInfo()
  return v === undefined ? null : `${hex(v)}:${hex(p ?? 0)}`
}

/** The node's Choose interface… button; says what came of it. */
export async function chooseInterface(nodeId: string): Promise<string> {
  const serial = serialApi()
  if (!serial) return 'This browser has no Web Serial: use Chrome or Edge, or the desktop app'
  const key = await resourceKeyAsync(nodeId)
  if (!key) return "Couldn't tell which flow this node is in"
  for (const k of [...chosen.keys()]) if (!resourceAlive(k)) chosen.delete(k)
  try {
    const port = (await serial.requestPort()) as Port
    chosen.set(key, port)
    const usb = usbOf(port)
    // Saved with the node, so kiosk mode can find this interface again after a restart.
    if (usb) {
      try {
        const { useFlowsStore } = await import('@/stores/flows')
        useFlowsStore().updateNodeData(nodeId, { usb })
      } catch {
        /* kept for this session regardless */
      }
    }
    return usb ? `Chose USB ${usb}` : 'Chose the interface'
  } catch {
    return 'No interface chosen'
  }
}

/** A real clock for the break, which has to last real time. */
const clock = performance.now.bind(performance)

/**
 * Hold the line in break for at least `us` microseconds. A spin, not a timer: a hidden page runs
 * timers about once a second, and DMX's break is 88 µs at least, 1 s at most.
 */
export function holdBreak(us = 200): void {
  const until = clock() + us / 1000
  while (clock() < until) {
    /* spin */
  }
}
