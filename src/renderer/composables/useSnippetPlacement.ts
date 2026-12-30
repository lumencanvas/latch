/**
 * Example flows on the canvas: starting an empty one from one, placing one under the pointer (an
 * outline follows it; a click drops it, Esc / right-click / a click outside cancels), opening one as
 * a new flow, and the full Starter Flow.
 */
import { ref, computed, onScopeDispose, watch } from 'vue'
import type { useVueFlow } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { flowSnippets } from '@/data/flow-snippets'
import { snippetToInsertableNodes, snippetOffsetToCenter } from '@/utils/snippets'
import { nodeTypeColor } from '@/utils/nodeColor'
import { stepCheck, trackSnippetSteps } from '@/utils/snippetSteps'

/** A placed node's size, as snippetOffsetToCenter takes it. */
const PLACE_NODE = { width: 200, height: 120 }

/** An example's shape on the screen, in pixels from the pointer. */
export interface SnippetOutline {
  rects: { x: number; y: number; w: number; h: number; color: string }[]
  lines: { x1: number; y1: number; x2: number; y2: number }[]
}

type VueFlowApi = ReturnType<typeof useVueFlow>

function swallow(e: Event) {
  e.preventDefault()
  e.stopPropagation()
}

/** `showWhole` brings the whole open flow into view; `shown`: the canvas is on screen. */
export function useSnippetPlacement(
  vueFlow: Pick<VueFlowApi, 'project' | 'viewport'>,
  { showWhole, shown }: { showWhole: () => void; shown: () => boolean },
) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const nodesStore = useNodesStore()
  const { startBatch, endBatch } = useFlowHistory()
  const { project } = vueFlow

  // Show an example's steps; steps with a check get what they compare against.
  function showSteps(snippet: (typeof flowSnippets)[number], inserted: { idMap: Record<string, string>; edgeIds: string[] }) {
    const flow = flowsStore.activeFlow
    const steps = snippet.steps ?? []
    // Every wire in the flow now counts as already there, not just the example's: "add a wire of
    // your own" ticked at once when the example went into a flow that had wires before.
    const tracking = flow && steps.some((s) => stepCheck(s))
      ? trackSnippetSteps(steps, flow, inserted.idMap, [...inserted.edgeIds, ...flow.edges.map((e) => e.id)])
      : undefined
    uiStore.showSnippetSteps(flowsStore.activeFlowId, snippet, tracking)
  }

  /** Put an example in the open flow, centred on a point of the canvas, as one undoable step. */
  function insert(snippet: (typeof flowSnippets)[number], center: { x: number; y: number }): string[] {
    const nodes = snippetToInsertableNodes(snippet, (type) => nodesStore.getDefinition(type))
    const before = startBatch()
    const inserted = flowsStore.insertSubgraph(nodes, snippet.edges, snippetOffsetToCenter(snippet, center, PLACE_NODE))
    if (inserted.nodeIds.length === 0) return []
    endBatch(before, `Insert ${snippet.name}`)
    showSteps(snippet, inserted)
    return inserted.nodeIds
  }

  /** Start an empty flow from an example: put in the middle, and shown whole. */
  function startFrom(snippetId: string) {
    const snippet = flowSnippets.find(s => s.id === snippetId)
    if (!snippet || !flowsStore.activeFlow) return
    const rect = document.querySelector('.vue-flow__pane')?.getBoundingClientRect()
    if (insert(snippet, project(rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 400, y: 300 })).length) showWhole()
  }

  // ── Example flows: place under the cursor, or open as a new flow ─────────────
  // Insert from the Example Flows list puts the editor in placement mode: an outline of the whole
  // example follows the pointer over the canvas and a click drops it there (Esc / right-click /
  // a click outside the canvas cancels).
  const placingSnippet = computed(() =>
    uiStore.placingSnippetId ? flowSnippets.find((s) => s.id === uiStore.placingSnippetId) ?? null : null,
  )
  const placePointer = ref<{ x: number; y: number } | null>(null)

  /** The outline, in screen pixels relative to the pointer (scaled by the canvas zoom). */
  const placementGhost = computed((): SnippetOutline | null => {
    const snip = placingSnippet.value
    if (!snip || snip.nodes.length === 0) return null
    const zoom = vueFlow.viewport.value.zoom || 1
    const xs = snip.nodes.map((n) => n.position.x)
    const ys = snip.nodes.map((n) => n.position.y)
    const midX = (Math.min(...xs) + Math.max(...xs) + PLACE_NODE.width) / 2
    const midY = (Math.min(...ys) + Math.max(...ys) + PLACE_NODE.height) / 2
    const w = 180 * zoom
    const h = 70 * zoom
    const rects = new Map(snip.nodes.map((n) => [n.id, { x: (n.position.x - midX) * zoom, y: (n.position.y - midY) * zoom, w, h, color: nodeTypeColor(n.type, (t) => nodesStore.getDefinition(t)?.category) }]))
    const lines = snip.edges.map((e) => {
      const a = rects.get(e.source)
      const b = rects.get(e.target)
      return a && b ? { x1: a.x + a.w, y1: a.y + a.h / 2, x2: b.x, y2: b.y + b.h / 2 } : null
    }).filter((l): l is { x1: number; y1: number; x2: number; y2: number } => !!l)
    return { rects: [...rects.values()], lines }
  })

  function overCanvas(clientX: number, clientY: number): boolean {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null
    if (!el || el.closest('.snippet-ghost-label')) return false
    if (el.closest('.vue-flow__panel, .vue-flow__controls, .vue-flow__minimap')) return false
    return !!el.closest('.flow-canvas, .canvas-empty-state')
  }

  function placeSnippetAt(clientX: number, clientY: number) {
    const snippet = placingSnippet.value
    uiStore.cancelSnippetPlacement()
    if (!snippet || !flowsStore.activeFlow) return
    const canvas = document.querySelector('.flow-canvas')
    if (!canvas) return
    const { left, top } = canvas.getBoundingClientRect()
    // Selected, as a paste is: it can be moved as one.
    uiStore.selectNodes(insert(snippet, project({ x: clientX - left, y: clientY - top })))
  }

  /** The listeners of the placement under way. */
  let placing: AbortController | null = null

  function onPlaceDown(e: PointerEvent) {
    swallow(e)
    // Nor is what the browser makes of this press for the canvas: a click there clears the selection.
    const press = new AbortController()
    const { signal } = press
    window.addEventListener('click', (click) => { swallow(click); press.abort() }, { capture: true, signal })
    window.addEventListener('contextmenu', swallow, { capture: true, signal })
    for (const next of ['pointerdown', 'keydown']) window.addEventListener(next, () => press.abort(), { capture: true, signal })

    if (e.button === 0 && overCanvas(e.clientX, e.clientY)) placeSnippetAt(e.clientX, e.clientY)
    else uiStore.cancelSnippetPlacement()
  }

  function stopPlacing() {
    placing?.abort()
    placing = null
    placePointer.value = null
    document.body.classList.remove('latch-placing-snippet')
  }

  watch(() => (shown() ? placingSnippet.value : null), (snip) => {
    stopPlacing()
    if (!snip) return
    placing = new AbortController()
    const on = { capture: true, signal: placing.signal }
    window.addEventListener('pointermove', (e) => { placePointer.value = { x: e.clientX, y: e.clientY } }, on)
    window.addEventListener('pointerdown', onPlaceDown, on)
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return
      swallow(e)
      uiStore.cancelSnippetPlacement()
    }, on)
    document.body.classList.add('latch-placing-snippet')
  })

  onScopeDispose(() => {
    stopPlacing()
    uiStore.cancelSnippetPlacement()
  })

  // Open as a new flow: a fresh tab named after the example.
  watch(
    () => (shown() ? uiStore.openingSnippetId : null),
    (id) => {
      if (!id) return
      uiStore.openingSnippetId = null
      const snippet = flowSnippets.find((s) => s.id === id)
      if (!snippet) {
        uiStore.notify("That example isn't in this version of LATCH.", 'warning')
        return
      }
      flowsStore.createFlow(snippet.name)
      const nodes = snippetToInsertableNodes(snippet, (type) => nodesStore.getDefinition(type))
      const inserted = flowsStore.insertSubgraph(nodes, snippet.edges, { x: 0, y: 0 })
      if (inserted.nodeIds.length === 0) return
      showSteps(snippet, inserted)
    },
  )

  // Open the full "Starter Flow" showcase (the demo behind the empty-state CTA) as a NEW tab —
  // 3D scene, keyboard→synth→analysis, and MediaPipe hand/face tracking. Non-destructive: imported
  // with replace:false so any other open flows are untouched; the file's activeFlowId switches to it.
  async function openStarterFlow() {
    try {
      const response = await fetch('./sample-flow.json')
      if (!response.ok) return
      // First-party bundled file — same trust as loadSampleFlow.
      flowsStore.importFlows(await response.text(), { replace: false, codePolicy: 'trust' })
    } catch (error) {
      console.warn('[Editor] Failed to open Starter Flow:', error)
    }
  }

  return { startFrom, placingSnippet, placePointer, placementGhost, openStarterFlow }
}
