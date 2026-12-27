/**
 * A Keyboard's Note On, from its node face or its Control Panel tile: set on a key press and
 * cleared once a whole frame has run since (and at least 50 ms). Both cleared it 50 ms after the
 * press, so under 20 fps a frame could miss it: the gate opened, but nothing on Note On fired.
 * The frame count moves at the end of a frame on both engines, so a frame under way at the press
 * doesn't count: the count must move twice. A later press on the same node takes over.
 */
import { useRuntimeStore } from '@/stores/runtime'

const MIN_MS = 50
const latest = new Map<string, number>()
let presses = 0

/**
 * Call `then` once a whole frame has run from now (at once with nothing running), and at least
 * `minMs` have passed; not at all once `wanted` says no.
 */
export function afterAFrame(then: () => void, minMs = 0, wanted: () => boolean = () => true): void {
  const runtime = useRuntimeStore()
  const from = runtime.frameCount
  const at = performance.now()
  const check = () => {
    if (!wanted()) return
    const seen = !runtime.isRunning || runtime.frameCount >= from + 2
    if (seen && performance.now() - at >= minMs) then()
    else setTimeout(check, 16)
  }
  setTimeout(check, minMs)
}

/** Call `clear` once `key`'s press has been seen by a frame, unless a later press took over. */
export function clearAfterAFrame(key: string, clear: () => void): void {
  const press = ++presses
  latest.set(key, press)
  afterAFrame(() => {
    latest.delete(key)
    clear()
  }, MIN_MS, () => latest.get(key) === press)
}
