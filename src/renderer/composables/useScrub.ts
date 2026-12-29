/**
 * A number field dragged sideways to change it. A press that moves less than a few pixels is a click, and
 * puts the caret in the field as ever: so a press is never prevented, only the drag once it is one.
 *
 * The value follows the whole way moved since the press, snapped to the control's step and held to the
 * limits it declares, if any. A finger can too, in a panel: on the canvas it moves the node. A field follows
 * only the pointer that pressed it, so two can be moved at once.
 */
import { onUnmounted, ref } from 'vue'
import type { ControlDefinition } from '@/stores/nodes'
import { guardedStep, snapClamp } from '@/utils/controlValue'

/** How far sideways, in pixels, before a press is a drag. */
const THRESHOLD = 4

interface Drag {
  control: ControlDefinition
  pointer: number
  touch: boolean
  /** Where it was pressed, and the number then. */
  x: number
  from: number
}

function unitsPerPixel({ control, touch, from }: Drag): number {
  const { min, max } = control.props ?? {}
  // With limits, all of it over 200 pixels. Without (most), a step every 4.
  if (typeof min === 'number' && typeof max === 'number' && max > min) return (max - min) / 200
  // A finger has a phone's width to move in, not a desk's: a big number moves in proportion.
  return Math.max(guardedStep(control) / 4, touch ? Math.abs(from) / 200 : 0)
}

export function useScrub(field: {
  control: () => ControlDefinition
  value: () => number
  inPanel: () => boolean
  change: (value: number) => void
}) {
  const scrubbing = ref(false)
  let drag: Drag | null = null
  /** A finger just dragged: its lift isn't a tap, which would open the keyboard. */
  let swallowTap = false

  function onMove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return
    const moved = e.clientX - drag.x
    if (!scrubbing.value && Math.abs(moved) < THRESHOLD) return
    scrubbing.value = true
    e.preventDefault() // no text is selected on the way
    field.change(snapClamp(drag.control, drag.from + moved * unitsPerPixel(drag) * (e.shiftKey ? 0.25 : 1)))
  }

  function end() {
    drag = null
    scrubbing.value = false
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onEnd)
    window.removeEventListener('pointercancel', onEnd)
  }

  function onEnd(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return
    swallowTap = drag.touch && scrubbing.value
    end()
  }

  function onPointerdown(e: PointerEvent) {
    swallowTap = false
    if (drag || e.button > 0) return // a second button meanwhile; a right-click opens the mapping menu
    const touch = e.pointerType === 'touch'
    // A field being typed in keeps its finger for the caret.
    if (touch && (!field.inPanel() || e.target === document.activeElement)) return
    drag = { control: field.control(), pointer: e.pointerId, touch, x: e.clientX, from: field.value() }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  function onTouchend(e: TouchEvent) {
    if (swallowTap) e.preventDefault()
    swallowTap = false
  }

  onUnmounted(end)

  return { scrubbing, onPointerdown, onTouchend }
}
