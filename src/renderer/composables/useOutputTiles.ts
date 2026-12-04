/**
 * Main Output tiles: each draws the output surface (E9) whenever it changes (no second render loop,
 * no GPU read-back) and is a pointer surface, so shaders' iMouse follows touches on it (E7). Out of
 * ControlPanelView (refactor 3.5).
 */
import { ref, onUnmounted } from 'vue'
import { attachPointerSurface } from '@/services/input/pointer'
import { drawOutputSurface, subscribeOutputSurface } from '@/services/output/surface'

export function useOutputTiles() {
  // Main-output canvas handling: each tile draws the output surface (E9) whenever it changes,
  // so there is no second render loop or GPU read-back here.
  const outputCanvases = ref<Map<string, HTMLCanvasElement>>(new Map())
  const outputSurfaceUnsub = new Map<string, () => void>()

  // Output tiles are pointer surfaces too, so shaders' iMouse follows touches here (E7).
  const outputPointerDetach = new Map<string, () => void>()

  function registerOutputCanvas(nodeId: string, canvas: HTMLCanvasElement | null) {
    if (canvas) {
      const known = outputCanvases.value.get(nodeId) === canvas
      outputCanvases.value.set(nodeId, canvas)
      if (!outputPointerDetach.has(nodeId)) outputPointerDetach.set(nodeId, attachPointerSurface(canvas, 'control-panel'))
      if (!known) {
        outputSurfaceUnsub.get(nodeId)?.()
        outputSurfaceUnsub.set(nodeId, subscribeOutputSurface(nodeId, () => drawOutputSurface(nodeId, canvas)))
        drawOutputSurface(nodeId, canvas)
      }
    } else {
      outputCanvases.value.delete(nodeId)
      outputPointerDetach.get(nodeId)?.()
      outputPointerDetach.delete(nodeId)
      outputSurfaceUnsub.get(nodeId)?.()
      outputSurfaceUnsub.delete(nodeId)
    }
  }

  function disposeOutputTiles() {
    for (const unsub of outputSurfaceUnsub.values()) unsub()
    outputSurfaceUnsub.clear()
  }

  onUnmounted(() => {
    disposeOutputTiles()
    for (const detach of outputPointerDetach.values()) detach()
    outputPointerDetach.clear()
  })

  return { registerOutputCanvas }
}
