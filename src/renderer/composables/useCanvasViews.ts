/**
 * What the canvas shows. Vue Flow has one viewport for every flow, so a flow's own is kept here while
 * another is open (for this page's life), and one opened for the first time is shown whole.
 *
 * Framing goes by the nodes' stored positions: with only-render-visible-elements a node outside the view
 * is never measured, and Vue Flow's own fitView leaves it out.
 */
import { watch } from 'vue'
import type { useVueFlow } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'

/** The farthest out and in the canvas zooms, by hand or to show something. */
export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 4
/** Below this a wire's moving dashes are too small to see, and moving them is most of what drawing a big flow costs. */
export const FAR_ZOOM = 0.4

/** How big a node is taken to be until it's been measured: rather too big than cut off. */
const UNMEASURED = { width: 240, height: 200 }
/** The room left around what's shown, in pixels. */
const MARGIN = 32
/** A pane smaller than this (a phone's keyboard is up, a panel is docked) has no room to show anything in. */
const MIN_PANE = 120

type CanvasApi = Pick<ReturnType<typeof useVueFlow>, 'viewport' | 'dimensions' | 'setViewport' | 'findNode'>
type Placed = { id: string; position: { x: number; y: number } }

export function useCanvasViews(canvas: CanvasApi) {
  const flows = useFlowsStore()
  const views = new Map<string, { x: number; y: number; zoom: number }>()

  function boundsOf(nodes: readonly Placed[]) {
    const size = (id: string) => {
      const { width, height } = canvas.findNode(id)?.dimensions ?? { width: 0, height: 0 }
      return { width: width || UNMEASURED.width, height: height || UNMEASURED.height }
    }
    return {
      left: Math.min(...nodes.map((n) => n.position.x)),
      top: Math.min(...nodes.map((n) => n.position.y)),
      right: Math.max(...nodes.map((n) => n.position.x + size(n.id).width)),
      bottom: Math.max(...nodes.map((n) => n.position.y + size(n.id).height)),
    }
  }

  /** Put these in the middle, as large as fits but no larger than `maxZoom`. */
  function frame(nodes: readonly Placed[], maxZoom: number, duration: number): void {
    const { width, height } = canvas.dimensions.value
    if (!nodes.length || width < MIN_PANE || height < MIN_PANE) return
    const { left, top, right, bottom } = boundsOf(nodes)
    const fits = Math.min((width - 2 * MARGIN) / (right - left), (height - 2 * MARGIN) / (bottom - top))
    const zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, fits))
    void canvas.setViewport({ x: width / 2 - ((left + right) / 2) * zoom, y: height / 2 - ((top + bottom) / 2) * zoom, zoom }, { duration })
  }

  /** The whole open flow, no larger than life. An empty one starts at 100%. */
  function showWhole(duration = 0): void {
    const nodes = flows.activeNodes
    if (nodes.length) frame(nodes, 1, duration)
    else void canvas.setViewport({ x: 0, y: 0, zoom: 1 }, { duration })
  }

  /**
   * Bring these nodes into view (all of them, without `ids`) without zooming in on them. Nothing moves
   * when they're on screen already, and otherwise it zooms out only as far as it takes.
   */
  function reveal(ids?: readonly string[]): void {
    const nodes = flows.activeNodes.filter((n) => !ids?.length || ids.includes(n.id))
    if (!nodes.length) return
    const { left, top, right, bottom } = boundsOf(nodes)
    const { x, y, zoom } = canvas.viewport.value
    const { width, height } = canvas.dimensions.value
    const onScreen = left * zoom + x >= 0 && top * zoom + y >= 0 && right * zoom + x <= width && bottom * zoom + y <= height
    if (!onScreen) frame(nodes, zoom, 200)
  }

  /** The open flow as it was left, or whole. */
  function restore(): void {
    const view = flows.activeFlowId ? views.get(flows.activeFlowId) : undefined
    if (view) void canvas.setViewport(view)
    else showWhole()
  }

  watch(() => flows.activeFlowId, (_id, left) => {
    if (left) views.set(left, { ...canvas.viewport.value })
    restore()
  })

  return { showWhole, reveal, restore }
}
