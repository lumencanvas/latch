/**
 * Normalised pointers (node parity plan, E7 and 1.3).
 *
 * The output pointer: an output surface (Main Output's preview, the Control Panel's output tile,
 * later output windows) registers its element; pointer events over it update one shared state in
 * 0–1 coordinates with the origin at the bottom left, as shaders expect. Every surface shows the
 * same output, so the last one touched is the pointer. Shaders read it as Shadertoy's `iMouse`
 * (`shadertoyMouse`), scaled to each node's own resolution; the Mouse & Touch node reads it too.
 *
 * The page pointer: the same readings over the whole window, for Mouse & Touch set to Whole page.
 * Its listeners exist only while a node holds it (`acquirePagePointer`).
 */

export interface PointerState {
  /** Latest position, hover included (0–1, origin bottom left). */
  x: number
  y: number
  /** Position while a button is held; stays at the last dragged spot after release (Shadertoy `iMouse.xy`). */
  dragX: number
  dragY: number
  /** Where the current or last press started (Shadertoy `iMouse.zw`). */
  clickX: number
  clickY: number
  down: boolean
  /** `PointerEvent.buttons` bitmask. */
  buttons: number
  pressure: number
  /** Pen tilt, degrees (−90 to 90). */
  tiltX: number
  tiltY: number
  pointerType: string
  /** Over the area right now. */
  inside: boolean
  /** The surface last touched, e.g. 'main-output', or 'page'. */
  area: string
  /** Wheel scrolled so far, in notches (down positive). */
  wheel: number
  /** Presses so far; a change means a new press (Mouse & Touch's Click). */
  presses: number
  /** Every pointer currently down (fingers on a touch screen), 0–1 from the bottom left. */
  touches: Array<[number, number]>
}

function initialState(): PointerState {
  return {
    x: 0, y: 0, dragX: 0, dragY: 0, clickX: 0, clickY: 0,
    down: false, buttons: 0, pressure: 0, tiltX: 0, tiltY: 0, pointerType: 'mouse', inside: false, area: '',
    wheel: 0, presses: 0, touches: [],
  }
}

/** One pointer: its state plus the pointers currently down. */
class Tracker {
  state: PointerState = initialState()
  private down = new Map<number, [number, number]>()

  private set(next: Partial<PointerState>) {
    this.state = { ...this.state, ...next }
  }

  move(e: PointerEvent, x: number, y: number, inside: boolean, area: string) {
    this.set({
      x, y, inside, area,
      buttons: e.buttons, pressure: e.pressure, pointerType: e.pointerType || 'mouse',
      tiltX: e.tiltX || 0, tiltY: e.tiltY || 0,
    })
    if (this.down.has(e.pointerId)) {
      this.down.set(e.pointerId, [x, y])
      this.set({ touches: [...this.down.values()] })
    }
    if (this.state.down) this.set({ dragX: x, dragY: y })
  }

  press(e: PointerEvent, x: number, y: number, area: string) {
    this.move(e, x, y, true, area)
    this.down.set(e.pointerId, [x, y])
    this.set({ down: true, dragX: x, dragY: y, clickX: x, clickY: y, presses: this.state.presses + 1, touches: [...this.down.values()] })
  }

  release(e: PointerEvent, x: number, y: number, inside: boolean, area: string) {
    this.move(e, x, y, inside, area)
    this.down.delete(e.pointerId)
    this.set({ touches: [...this.down.values()] })
    if (this.down.size === 0) this.set({ down: false, buttons: 0, pressure: 0 })
  }

  leave() {
    if (!this.state.down) this.set({ inside: false })
  }

  scroll(e: WheelEvent) {
    // A notch is about 100 px in line mode on most mice; trackpads give smaller steps.
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY
    this.set({ wheel: this.state.wheel + px / 100 })
  }

  releaseAll(area?: string) {
    if (area && this.state.area !== area) return
    this.down.clear()
    this.set({ down: false, buttons: 0, touches: [] })
  }
}

const output = new Tracker()
const page = new Tracker()

// A press waiting to be reported on the next frame (Shadertoy's positive iMouse.w).
let lastPresses = 0
let clickedThisFrame = false
let lastFrameKey: number | undefined

export function getPointer(): Readonly<PointerState> {
  return output.state
}

/** The whole-window pointer (zeros until something acquires it). */
export function getPagePointer(): Readonly<PointerState> {
  return page.state
}

/**
 * Advance to a new frame. Called with a key that changes once per engine frame (the frame's
 * time); a press since the previous frame is reported as clicked for exactly this one frame.
 */
export function beginPointerFrame(frameKey: number): boolean {
  if (frameKey !== lastFrameKey) {
    lastFrameKey = frameKey
    clickedThisFrame = output.state.presses !== lastPresses
    lastPresses = output.state.presses
  }
  return clickedThisFrame
}

const flip = (v: number) => (v === 0 ? 0 : -v)

/**
 * Shadertoy's `iMouse` for a render of `width` × `height` pixels: `xy` the position while
 * dragging, `zw` the press position, `z` positive while held, `w` positive only on the frame
 * of the press.
 */
export function shadertoyMouse(
  p: Readonly<PointerState>,
  clicked: boolean,
  width: number,
  height: number,
): [number, number, number, number] {
  const cx = p.clickX * width
  const cy = p.clickY * height
  return [p.dragX * width, p.dragY * height, p.down ? cx : flip(cx), clicked ? cy : flip(cy)]
}

/** Test seam: reset all pointer state. */
export function resetPointer(): void {
  output.state = initialState()
  page.state = initialState()
  output.releaseAll()
  page.releaseAll()
  lastPresses = 0
  clickedThisFrame = false
  lastFrameKey = undefined
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

function normalise(r: { left: number; top: number; width: number; height: number }, e: PointerEvent) {
  if (r.width <= 0 || r.height <= 0) return { x: 0, y: 0, inside: false }
  const x = (e.clientX - r.left) / r.width
  const y = 1 - (e.clientY - r.top) / r.height
  return { x: clamp01(x), y: clamp01(y), inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 }
}

const attached = new WeakMap<HTMLElement, () => void>()

/**
 * Make `el` an output surface: pointer events over it drive the output pointer. Idempotent per
 * element; returns a detach function. The element should carry `nodrag nopan` on the canvas
 * so Vue Flow leaves the pointer to it.
 */
export function attachPointerSurface(el: HTMLElement, area: string): () => void {
  const existing = attached.get(el)
  if (existing) return existing

  // While captured, moves keep arriving off the surface: clamped to its edge, reported outside.
  const at = (e: PointerEvent) => normalise(el.getBoundingClientRect(), e)
  const onDown = (e: PointerEvent) => {
    const { x, y } = at(e)
    output.press(e, x, y, area)
    // Keep receiving moves while dragging off the surface. Throws for a pointer that is no
    // longer active (a synthetic or already-lifted one); the press still counts.
    try {
      el.setPointerCapture?.(e.pointerId)
    } catch {
      /* capture is a nicety */
    }
  }
  const onMove = (e: PointerEvent) => {
    const { x, y, inside } = at(e)
    output.move(e, x, y, inside, area)
  }
  const onUp = (e: PointerEvent) => {
    const { x, y, inside } = at(e)
    output.release(e, x, y, inside, area)
  }
  const onLeave = () => output.leave()
  const onWheel = (e: WheelEvent) => output.scroll(e)

  const prevTouchAction = el.style.touchAction
  // Touch drags on the surface move the pointer instead of scrolling or zooming the page.
  el.style.touchAction = 'none'
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerenter', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('pointerleave', onLeave)
  el.addEventListener('wheel', onWheel, { passive: true })

  const detach = () => {
    el.removeEventListener('pointerdown', onDown)
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerenter', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onUp)
    el.removeEventListener('pointerleave', onLeave)
    el.removeEventListener('wheel', onWheel)
    el.style.touchAction = prevTouchAction
    attached.delete(el)
    output.releaseAll(area)
  }
  attached.set(el, detach)
  return detach
}

let pageHolders = 0
let detachPage: (() => void) | null = null

/**
 * Track the pointer over the whole window while held; returns a release. The listeners are added
 * on the first hold and removed on the last release.
 */
export function acquirePagePointer(): () => void {
  if (typeof window === 'undefined') return () => {}
  pageHolders++
  if (!detachPage) {
    const view = () => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight })
    const onDown = (e: PointerEvent) => {
      const { x, y } = normalise(view(), e)
      page.press(e, x, y, 'page')
    }
    const onMove = (e: PointerEvent) => {
      const { x, y, inside } = normalise(view(), e)
      page.move(e, x, y, inside, 'page')
    }
    const onUp = (e: PointerEvent) => {
      const { x, y, inside } = normalise(view(), e)
      page.release(e, x, y, inside, 'page')
    }
    const onWheel = (e: WheelEvent) => page.scroll(e)
    const onLeave = () => page.leave()
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('wheel', onWheel, { capture: true, passive: true })
    document.documentElement.addEventListener('pointerleave', onLeave)
    detachPage = () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('wheel', onWheel, true)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      page.releaseAll()
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    pageHolders--
    if (pageHolders === 0 && detachPage) {
      detachPage()
      detachPage = null
    }
  }
}
