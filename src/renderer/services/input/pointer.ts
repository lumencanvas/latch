/**
 * One normalised pointer for the app's output surfaces (node parity plan, E7).
 *
 * An output surface (Main Output's preview, the Control Panel's output tile, later output
 * windows) registers its element; pointer events over it update one shared state in 0–1
 * coordinates with the origin at the bottom left, as shaders expect. Every surface shows the
 * same output, so the last one touched is the pointer. Shaders read it as Shadertoy's `iMouse`
 * (`shadertoyMouse`), scaled to each node's own resolution; the Mouse & Touch node (Phase 1.3)
 * will read the same state.
 */

export interface PointerState {
  /** Latest position over a surface, hover included (0–1, origin bottom left). */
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
  pointerType: string
  /** Over a surface right now. */
  inside: boolean
  /** The surface last touched, e.g. 'main-output'. */
  area: string
}

function initialState(): PointerState {
  return {
    x: 0, y: 0, dragX: 0, dragY: 0, clickX: 0, clickY: 0,
    down: false, buttons: 0, pressure: 0, pointerType: 'mouse', inside: false, area: '',
  }
}

let state: PointerState = initialState()
// A press waiting to be reported on the next frame (Shadertoy's positive iMouse.w).
let pendingClick = false
let clickedThisFrame = false
let lastFrameKey: number | undefined

export function getPointer(): Readonly<PointerState> {
  return state
}

/**
 * Advance to a new frame. Called with a key that changes once per engine frame (the frame's
 * time); a press since the previous frame is reported as clicked for exactly this one frame.
 */
export function beginPointerFrame(frameKey: number): boolean {
  if (frameKey !== lastFrameKey) {
    lastFrameKey = frameKey
    clickedThisFrame = pendingClick
    pendingClick = false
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
  state = initialState()
  pendingClick = false
  clickedThisFrame = false
  lastFrameKey = undefined
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

function normalise(el: HTMLElement, e: PointerEvent): { x: number; y: number; inside: boolean } {
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return { x: 0, y: 0, inside: false }
  const x = (e.clientX - r.left) / r.width
  const y = 1 - (e.clientY - r.top) / r.height
  return { x: clamp01(x), y: clamp01(y), inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 }
}

const attached = new WeakMap<HTMLElement, () => void>()

/**
 * Make `el` an output surface: pointer events over it drive the shared pointer. Idempotent per
 * element; returns a detach function. The element should carry `nodrag nopan` on the canvas
 * so Vue Flow leaves the pointer to it.
 */
export function attachPointerSurface(el: HTMLElement, area: string): () => void {
  const existing = attached.get(el)
  if (existing) return existing

  // While captured, moves keep arriving off the surface: clamp to its edge, report outside.
  const update = (e: PointerEvent) => {
    const { x, y, inside } = normalise(el, e)
    state = { ...state, x, y, buttons: e.buttons, pressure: e.pressure, pointerType: e.pointerType || 'mouse', inside, area }
    if (state.down) state = { ...state, dragX: x, dragY: y }
  }
  const onDown = (e: PointerEvent) => {
    update(e)
    const { x, y } = state
    state = { ...state, down: true, dragX: x, dragY: y, clickX: x, clickY: y }
    pendingClick = true
    // Keep receiving moves while dragging off the surface. Throws for a pointer that is no
    // longer active (a synthetic or already-lifted one); the press still counts.
    try {
      el.setPointerCapture?.(e.pointerId)
    } catch {
      /* capture is a nicety */
    }
  }
  const onMove = (e: PointerEvent) => update(e)
  const onUp = (e: PointerEvent) => {
    update(e)
    state = { ...state, down: false, buttons: 0, pressure: 0 }
  }
  const onLeave = () => {
    if (!state.down) state = { ...state, inside: false }
  }

  const prevTouchAction = el.style.touchAction
  // Touch drags on the surface move the pointer instead of scrolling or zooming the page.
  el.style.touchAction = 'none'
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerenter', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('pointerleave', onLeave)

  const detach = () => {
    el.removeEventListener('pointerdown', onDown)
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerenter', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onUp)
    el.removeEventListener('pointerleave', onLeave)
    el.style.touchAction = prevTouchAction
    attached.delete(el)
    if (state.area === area && state.down) state = { ...state, down: false, buttons: 0 }
  }
  attached.set(el, detach)
  return detach
}
