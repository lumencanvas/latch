/**
 * The page as the Rust nodes' host: what `latch-wasm/src/page_net.rs` calls, each answered by the
 * service the TypeScript node of the same kind calls. A browser event becomes an entry in a list
 * the core's node takes when it runs, where a TypeScript node's listener would have kept it.
 *
 * Listeners are added when a node first asks for their events, and removed when none has asked for
 * a while (it was deleted) or at Stop.
 */
import { clearStored, readStored, reloadStored, writeStored } from '@/services/data/store'
import { getMotionPermission, type MotionPermission } from '@/services/input/motion'
import { acquirePagePointer, getPagePointer, getPointer, type PointerState } from '@/services/input/pointer'

type KeyHeard = ['down' | 'up', string] | ['blur']
type Three = [number | null, number | null, number | null]
type MotionHeard =
  | { type: 'orientation'; alpha: number | null; beta: number | null; gamma: number | null; compass: number | null }
  | { type: 'motion'; acceleration: Three | null; gravity: Three | null; rotation: Three | null }
type Fix = { latitude: number; longitude: number; accuracy: number; altitude: number | null; speed: number | null }

/** What a Store of a flow the app doesn't have reads: nothing, and never ready. */
const NOWHERE = { value: undefined, exists: false, loaded: false, version: 0 } as const

/** Frames a feed goes unread before its listeners go. */
const UNREAD_FRAMES = 120

/** Window events kept for whoever takes them, listened for only while someone does. */
class Feed<T> {
  private heard: T[] = []
  private detach: (() => void) | null = null
  private unread = 0

  constructor(private readonly attach: (hear: (e: T) => void) => () => void) {}

  /** What was heard since the last call (nothing on the first: it starts listening). */
  take(): T[] {
    this.unread = 0
    this.detach ??= this.attach((e) => this.heard.push(e))
    if (!this.heard.length) return this.heard
    const taken = this.heard
    this.heard = []
    return taken
  }

  frame(): void {
    if (this.detach && ++this.unread > UNREAD_FRAMES) this.close()
  }

  close(): void {
    this.detach?.()
    this.detach = null
    this.heard = []
  }
}

/** A form field's keys aren't the flow's (Key Input's `isTyping`). */
function isField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  return !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el.isContentEditable)
}

function listen(target: Window, on: Record<string, (e: never) => void>): () => void {
  for (const [type, fn] of Object.entries(on)) target.addEventListener(type, fn as EventListener)
  return () => { for (const [type, fn] of Object.entries(on)) target.removeEventListener(type, fn as EventListener) }
}

export class PageHost {
  private readonly keys = new Feed<KeyHeard>((hear) => listen(window, {
    keydown: (e: KeyboardEvent) => { if (!isField(e.target)) hear(['down', e.key]) },
    keyup: (e: KeyboardEvent) => hear(['up', e.key]),
    blur: () => hear(['blur']),
  }))

  private readonly motion = new Feed<MotionHeard>((hear) => listen(window, {
    deviceorientation: (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) =>
      hear({ type: 'orientation', alpha: e.alpha, beta: e.beta, gamma: e.gamma, compass: e.webkitCompassHeading ?? null }),
    devicemotion: (e: DeviceMotionEvent) => {
      const xyz = (a: DeviceMotionEventAcceleration | null): Three | null => a && [a.x, a.y, a.z]
      const r = e.rotationRate
      hear({ type: 'motion', acceleration: xyz(e.acceleration), gravity: xyz(e.accelerationIncludingGravity), rotation: r && [r.alpha, r.beta, r.gamma] })
    },
  }))

  /** `flowInApp`: the app's id for a flow of the core's (null: the app has none). */
  constructor(private readonly flowInApp: (flow: string) => string | null) {}

  private readonly pageHolds: Array<() => void> = []
  private readonly watches = new Map<number, Array<Fix | number>>()

  /** A frame begins. */
  frame(): void {
    this.keys.frame()
    this.motion.frame()
  }

  /** Stop: every listener goes (the core's nodes have let go of what they held by now). */
  stop(): void {
    this.keys.close()
    this.motion.close()
    for (const release of this.pageHolds.splice(0)) release()
    for (const id of [...this.watches.keys()]) this.geoClear(id)
  }

  pointer(page: boolean): Readonly<PointerState> {
    return page ? getPagePointer() : getPointer()
  }

  holdPagePointer(hold: boolean): void {
    if (hold) this.pageHolds.push(acquirePagePointer())
    else this.pageHolds.pop()?.()
  }

  keyEvents(): KeyHeard[] {
    return this.keys.take()
  }

  motionEvents(): MotionHeard[] {
    return this.motion.take()
  }

  motionPermission(): MotionPermission {
    return getMotionPermission()
  }

  geoWatch(enableHighAccuracy: boolean, maximumAge: number, timeout: number): number | undefined {
    const geo = typeof navigator === 'undefined' ? undefined : navigator.geolocation
    if (!geo) return undefined
    const heard: Array<Fix | number> = []
    const id = geo.watchPosition(
      ({ coords: c }) => heard.push({ latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy, altitude: c.altitude, speed: c.speed }),
      (e) => heard.push(e.code),
      { enableHighAccuracy, maximumAge, timeout },
    )
    this.watches.set(id, heard)
    return id
  }

  geoClear(watch: number): void {
    if (this.watches.delete(watch)) navigator.geolocation?.clearWatch(watch)
  }

  geoEvents(watch: number): Array<Fix | number> {
    return this.watches.get(watch)?.splice(0) ?? []
  }

  // Store's values stay in the page's cache, which TypeScript Store nodes read too. A scope is '*'
  // (all flows) or a flow of the core's.

  private scope(scope: string): string | null {
    return scope === '*' ? scope : this.flowInApp(scope)
  }

  storeRead(scope: string, key: string): ReturnType<typeof readStored> {
    const s = this.scope(scope)
    return s === null ? NOWHERE : readStored(s, key)
  }

  storeWrite(scope: string, key: string, value: unknown): string | undefined {
    const s = this.scope(scope)
    return s === null ? undefined : (writeStored(s, key, value) ?? undefined)
  }

  storeClear(scope: string, key: string): void {
    const s = this.scope(scope)
    if (s !== null) clearStored(s, key)
  }

  storeReload(scope: string, key: string): void {
    const s = this.scope(scope)
    if (s !== null) reloadStored(s, key)
  }
}
