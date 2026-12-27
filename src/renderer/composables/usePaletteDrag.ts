/**
 * Dragging something out of the palette onto the canvas, with pointer events and not HTML5 drag and
 * drop: a native drag could get stuck in Chrome (a grabbing cursor, and every click swallowed until a
 * reload), and never worked for touch. A press that moves far enough becomes a drag; released over the
 * canvas it's dropped there. One that doesn't move stays a click.
 */
import { onUnmounted, ref } from 'vue'

/** What's added: a node's type, and the data it starts with. */
export interface PaletteEntry {
  nodeType: string
  name: string
  color: string
  data?: Record<string, unknown>
}
export interface PaletteDrag extends PaletteEntry {
  x: number
  y: number
  overCanvas: boolean
}

/** How far a press moves before it's a drag, in pixels. */
const THRESHOLD = 6

function isOverCanvas(x: number, y: number): boolean {
  const el = document.elementFromPoint(x, y)
  return !!el?.closest('.flow-canvas, .canvas-empty-state') && !el.closest('.vue-flow__panel')
}

export function usePaletteDrag(onDrop: (entry: PaletteEntry, x: number, y: number) => void) {
  /** The drag under way: null until a press has moved far enough. */
  const drag = ref<PaletteDrag | null>(null)
  let pressed: { entry: PaletteEntry; x: number; y: number } | null = null
  let justDragged = false

  function press(event: PointerEvent, entry: PaletteEntry): void {
    // A finger scrolls the list, and taps to add.
    if (event.button !== 0 || event.pointerType === 'touch') return
    pressed = { entry, x: event.clientX, y: event.clientY }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', cancel)
  }

  function onMove(event: PointerEvent): void {
    if (!pressed) return
    const { clientX: x, clientY: y } = event
    if (!drag.value) {
      if (Math.hypot(x - pressed.x, y - pressed.y) < THRESHOLD) return
      document.body.classList.add('latch-node-dragging')
      window.getSelection()?.removeAllRanges()
    }
    event.preventDefault()
    drag.value = { ...pressed.entry, x, y, overCanvas: isOverCanvas(x, y) }
  }

  function onUp(event: PointerEvent): void {
    if (pressed && drag.value) {
      justDragged = true
      setTimeout(() => { justDragged = false }, 0)
      if (isOverCanvas(event.clientX, event.clientY)) onDrop(pressed.entry, event.clientX, event.clientY)
    }
    cancel()
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') cancel()
  }

  function cancel(): void {
    pressed = null
    drag.value = null
    document.body.classList.remove('latch-node-dragging')
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('blur', cancel)
  }
  onUnmounted(cancel)

  /** Whether the click that's being handled is only the end of a drag. */
  const endsDrag = (): boolean => justDragged

  return { drag, press, endsDrag }
}
