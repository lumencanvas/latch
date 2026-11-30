/**
 * Phone and tablet motion (node parity plan, 1.3): orientation (tilt, compass heading),
 * acceleration and rotation rate, from `deviceorientation` and `devicemotion`. Listeners exist
 * only while held (`acquireMotion`). iOS 13+ asks permission, and only inside a tap:
 * `requestMotionPermission` must be the first thing a button's click calls (a node action, E5).
 */

export interface MotionState {
  /** Left/right tilt, degrees (−90 to 90; `gamma`). */
  tiltX: number
  /** Front/back tilt, degrees (−180 to 180; `beta`). */
  tiltY: number
  /** Compass heading, degrees clockwise from north (0–360), where the device knows it. */
  heading: number
  /** Acceleration without gravity where available, m/s². */
  accelX: number
  accelY: number
  accelZ: number
  /** Rotation rate around each axis, degrees per second: [alpha, beta, gamma]. */
  rotationRate: [number, number, number]
  /** Motion events seen so far (0 means no sensor, or not allowed yet). */
  events: number
}

export type MotionPermission = 'unknown' | 'granted' | 'denied' | 'not-needed'

function initial(): MotionState {
  return { tiltX: 0, tiltY: 0, heading: 0, accelX: 0, accelY: 0, accelZ: 0, rotationRate: [0, 0, 0], events: 0 }
}

let state: MotionState = initial()
let permission: MotionPermission = 'unknown'
let holders = 0
let detach: (() => void) | null = null

type PermissionFn = { requestPermission?: () => Promise<'granted' | 'denied'> }

/** Does this browser ask before sending motion events (iOS Safari)? */
export function motionNeedsPermission(): boolean {
  const DM = (globalThis as { DeviceMotionEvent?: PermissionFn }).DeviceMotionEvent
  return typeof DM?.requestPermission === 'function'
}

export function getMotion(): Readonly<MotionState> {
  return state
}

export function getMotionPermission(): MotionPermission {
  if (permission === 'unknown' && !motionNeedsPermission()) return 'not-needed'
  return permission
}

/**
 * Ask for motion access. Call first thing in a click handler: iOS refuses outside a tap. Elsewhere
 * there is nothing to ask and it resolves at once.
 */
export function requestMotionPermission(): Promise<MotionPermission> {
  if (!motionNeedsPermission()) {
    permission = 'not-needed'
    return Promise.resolve(permission)
  }
  const DM = (globalThis as { DeviceMotionEvent?: PermissionFn }).DeviceMotionEvent!
  const DO = (globalThis as { DeviceOrientationEvent?: PermissionFn }).DeviceOrientationEvent
  // Both prompts start inside the gesture; awaiting comes after.
  const motion = DM.requestPermission!()
  const orientation = DO?.requestPermission?.() ?? Promise.resolve('granted' as const)
  return Promise.all([motion, orientation]).then(
    ([m, o]) => (permission = m === 'granted' && o === 'granted' ? 'granted' : 'denied'),
    () => (permission = 'denied'),
  )
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Listen to the sensors while held; returns a release. */
export function acquireMotion(): () => void {
  if (typeof window === 'undefined') return () => {}
  holders++
  if (!detach) {
    const onOrientation = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
      const heading = typeof e.webkitCompassHeading === 'number' ? e.webkitCompassHeading : e.alpha != null ? (360 - e.alpha) % 360 : state.heading
      state = { ...state, tiltX: num(e.gamma), tiltY: num(e.beta), heading, events: state.events + 1 }
    }
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.acceleration?.x != null ? e.acceleration : e.accelerationIncludingGravity
      const r = e.rotationRate
      state = {
        ...state,
        accelX: num(a?.x), accelY: num(a?.y), accelZ: num(a?.z),
        rotationRate: [num(r?.alpha), num(r?.beta), num(r?.gamma)],
        events: state.events + 1,
      }
    }
    window.addEventListener('deviceorientation', onOrientation as EventListener)
    window.addEventListener('devicemotion', onMotion as EventListener)
    detach = () => {
      window.removeEventListener('deviceorientation', onOrientation as EventListener)
      window.removeEventListener('devicemotion', onMotion as EventListener)
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    holders--
    if (holders === 0 && detach) {
      detach()
      detach = null
    }
  }
}

/** Test seam. */
export function resetMotion(): void {
  state = initial()
  permission = 'unknown'
}
