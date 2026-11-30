/**
 * Keep the screen awake (node parity plan, 1.3): Main Output's Keep screen awake toggle, for
 * installations and kiosks. One Screen Wake Lock shared by every holder (`holdScreenAwake`).
 * Browsers drop the lock whenever the page is hidden, so it is asked for again each time the
 * page becomes visible while anything still holds it. In the desktop app, which has no Screen
 * Wake Lock, the main process blocks display sleep instead (`electronAPI.power`), hidden or not.
 */

export type ScreenAwakeState = 'off' | 'on' | 'waiting' | 'refused' | 'unsupported'

interface Sentinel {
  released: boolean
  release(): Promise<void>
  addEventListener(type: 'release', fn: () => void): void
}
type WakeLockApi = { request(type: 'screen'): Promise<Sentinel> }

let holders = 0
let sentinel: Sentinel | null = null
let requesting = false
let state: ScreenAwakeState = 'off'
const listeners = new Set<(s: ScreenAwakeState) => void>()

type DesktopPower = { keepAwake(on: boolean): Promise<boolean> }
/** Desktop: the blocker was asked for (set before the reply, so a second holder doesn't ask again). */
let desktopHeld = false

function desktop(): DesktopPower | null {
  const w = typeof window !== 'undefined' ? (window as unknown as { electronAPI?: { power?: DesktopPower } }) : undefined
  return w?.electronAPI?.power ?? null
}

/** Desktop: one call each way; the main process releases it if the page goes away. */
function setDesktop(power: DesktopPower, on: boolean): void {
  power.keepAwake(on).then(
    (held) => {
      if (on && holders > 0) setState(held ? 'on' : 'refused')
    },
    () => {
      if (on && holders > 0) setState('refused')
    },
  )
}

function api(): WakeLockApi | null {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { wakeLock?: WakeLockApi }) : undefined
  return nav?.wakeLock ?? null
}

function setState(next: ScreenAwakeState): void {
  if (next === state) return
  state = next
  for (const fn of listeners) fn(state)
}

function acquire(): void {
  const power = desktop()
  if (power) {
    if (holders > 0 && !desktopHeld) {
      desktopHeld = true
      setDesktop(power, true)
    }
    return
  }
  const wl = api()
  if (!wl) return setState('unsupported')
  if (sentinel || requesting || holders === 0) return
  // Only a visible page can hold the lock; the visibility listener asks again on return.
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return setState('waiting')
  requesting = true
  wl.request('screen').then(
    (s) => {
      requesting = false
      if (holders === 0) {
        void s.release()
        return
      }
      sentinel = s
      setState('on')
      s.addEventListener('release', () => {
        if (sentinel === s) sentinel = null
        // Released by the browser (page hidden, battery saver): wait to ask again.
        if (holders > 0) setState('waiting')
      })
    },
    () => {
      requesting = false
      // Refused, e.g. by battery saver or a permissions policy. Tried again on next visibility.
      if (holders > 0) setState('refused')
    },
  )
}

const onVisibility = () => {
  if (document.visibilityState === 'visible' && holders > 0) acquire()
}

/** Keep the screen on while held; returns a release (safe to call twice). */
export function holdScreenAwake(): () => void {
  holders++
  if (holders === 1 && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
  acquire()
  let released = false
  return () => {
    if (released) return
    released = true
    holders--
    if (holders > 0) return
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    const power = desktop()
    if (power) {
      desktopHeld = false
      setDesktop(power, false)
      setState('off')
      return
    }
    const s = sentinel
    sentinel = null
    if (s && !s.released) void s.release()
    setState(api() ? 'off' : 'unsupported')
  }
}

export function getScreenAwakeState(): ScreenAwakeState {
  return state
}

export function onScreenAwakeChange(fn: (s: ScreenAwakeState) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Test seam. */
export function resetScreenAwake(): void {
  holders = 0
  sentinel = null
  requesting = false
  desktopHeld = false
  state = 'off'
  listeners.clear()
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
}
