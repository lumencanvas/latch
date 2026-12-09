/**
 * Example flows on the canvas: the starter cards on an empty canvas, placing an example under the
 * pointer (an outline follows it; a click drops it, Esc / right-click / a click outside cancels),
 * opening one as a new flow, and the full Starter Flow. Out of EditorView (refactor 3.4).
 */
import { ref, computed, watch } from 'vue'
import type { useVueFlow } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useNodesStore } from '@/stores/nodes'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { flowSnippets, STARTER_FLOW_IDS, REQUIREMENT_LABELS } from '@/data/flow-snippets'
import { snippetToInsertableNodes, snippetOffsetToCenter } from '@/utils/snippets'
import { nodeTypeColor } from '@/utils/nodeColor'
import { stepCheck, trackSnippetSteps } from '@/utils/snippetSteps'

/** A placed node's size, as snippetOffsetToCenter assumes it. */
export const PLACE_NODE = { width: 200, height: 120 } // matches snippetOffsetToCenter's node size

type VueFlowApi = ReturnType<typeof useVueFlow>

export function useSnippetPlacement(vueFlow: Pick<VueFlowApi, 'project' | 'fitView' | 'fitBounds' | 'onNodesInitialized' | 'viewport'>) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const nodesStore = useNodesStore()
  const { startBatch, endBatch } = useFlowHistory()
  const { project, fitView } = vueFlow

  // A handful of beginner-friendly starter flows offered on the empty canvas so a
  // blank document is an actionable starting point, not a dead end. Curated by id
  // (STARTER_FLOW_IDS, pinned by tests/unit/data/starter-flows.test.ts) with a
  // fallback to the first few snippets if any id is renamed.
  const starterTemplates = computed(() => {
    const picked = STARTER_FLOW_IDS
      .map(id => flowSnippets.find(s => s.id === id))
      .filter((s): s is (typeof flowSnippets)[number] => s !== undefined)
    return picked.length > 0 ? picked : flowSnippets.slice(0, 6)
  })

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

  // Colour a preview node by its category, for the starter-template thumbnails.
  const templateNodeColor = (nodeType: string) =>
    nodeTypeColor(nodeType, (t) => nodesStore.getDefinition(t)?.category)

  // Card hint for what a starter needs (camera / mic / hardware / network / model).
  const starterRequirements = (template: (typeof flowSnippets)[number]) =>
    (template.requires ?? []).map(r => REQUIREMENT_LABELS[r]).join(' · ')

  // Insert a starter flow onto the empty canvas — reuses the same subgraph-insertion
  // path as the node explorer's snippet insertion, centred on the current viewport,
  // as ONE undoable step, then frames the result.
  function insertStarterTemplate(snippetId: string) {
    const snippet = flowSnippets.find(s => s.id === snippetId)
    if (!snippet || !flowsStore.activeFlow) return
    const nodes = snippetToInsertableNodes(snippet, (type) => nodesStore.getDefinition(type))
    const pane = document.querySelector('.vue-flow__pane') as HTMLElement | null
    const rect = pane?.getBoundingClientRect()
    const center = project(rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 400, y: 300 })
    const before = startBatch()
    const inserted = flowsStore.insertSubgraph(nodes, snippet.edges, snippetOffsetToCenter(snippet, center))
    const { nodeIds } = inserted
    if (nodeIds.length === 0) return
    endBatch(before, `Insert ${snippet.name}`)
    uiStore.selectNodes(nodeIds)
    showSteps(snippet, inserted)
    // The nodes are inserted at world coordinates that may fall outside the empty
    // canvas's viewport, so frame them — but only once Vue Flow has ingested the
    // v-model:nodes change and measured them (a bare nextTick fires too early, before
    // the nodes exist in the pane, and fitView would frame nothing).
    const stop = vueFlow.onNodesInitialized(() => {
      fitView({ padding: 0.2 })
      stop.off()
    })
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
  const placementGhost = computed(() => {
    const snip = placingSnippet.value
    if (!snip || snip.nodes.length === 0) return null
    const zoom = vueFlow.viewport.value.zoom || 1
    const xs = snip.nodes.map((n) => n.position.x)
    const ys = snip.nodes.map((n) => n.position.y)
    const midX = (Math.min(...xs) + Math.max(...xs) + PLACE_NODE.width) / 2
    const midY = (Math.min(...ys) + Math.max(...ys) + PLACE_NODE.height) / 2
    const w = 180 * zoom
    const h = 70 * zoom
    const rects = new Map(snip.nodes.map((n) => [n.id, { x: (n.position.x - midX) * zoom, y: (n.position.y - midY) * zoom, w, h, type: n.type }]))
    const lines = snip.edges.map((e) => {
      const a = rects.get(e.source)
      const b = rects.get(e.target)
      return a && b ? { x1: a.x + a.w, y1: a.y + a.h / 2, x2: b.x, y2: b.y + b.h / 2 } : null
    }).filter((l): l is { x1: number; y1: number; x2: number; y2: number } => !!l)
    return { rects: [...rects.values()], lines, name: snip.name }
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
    const center = project({ x: clientX - left, y: clientY - top })
    const nodes = snippetToInsertableNodes(snippet, (type) => nodesStore.getDefinition(type))
    const before = startBatch()
    const inserted = flowsStore.insertSubgraph(nodes, snippet.edges, snippetOffsetToCenter(snippet, center, PLACE_NODE))
    const { nodeIds } = inserted
    if (nodeIds.length === 0) return
    endBatch(before, `Insert ${snippet.name}`)
    uiStore.selectNodes(nodeIds)
    showSteps(snippet, inserted)
  }

  function onPlaceMove(e: PointerEvent) { placePointer.value = { x: e.clientX, y: e.clientY } }
  function onPlaceDown(e: PointerEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (e.button === 0 && overCanvas(e.clientX, e.clientY)) placeSnippetAt(e.clientX, e.clientY)
    else uiStore.cancelSnippetPlacement()
  }
  function onPlaceKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); uiStore.cancelSnippetPlacement() }
  }
  function onPlaceContext(e: MouseEvent) { e.preventDefault() }
  // A click that started the placement (or the pointerup of the placing click) must not reach the canvas.
  function swallowClick(e: MouseEvent) { e.preventDefault(); e.stopPropagation() }

  function stopPlacementListeners() {
    window.removeEventListener('pointermove', onPlaceMove, true)
    window.removeEventListener('pointerdown', onPlaceDown, true)
    window.removeEventListener('keydown', onPlaceKey, true)
    window.removeEventListener('contextmenu', onPlaceContext, true)
    window.removeEventListener('click', swallowClick, true)
    document.body.classList.remove('latch-placing-snippet')
  }

  watch(placingSnippet, (snip) => {
    stopPlacementListeners()
    if (!snip) { placePointer.value = null; return }
    window.addEventListener('pointermove', onPlaceMove, true)
    window.addEventListener('pointerdown', onPlaceDown, true)
    window.addEventListener('keydown', onPlaceKey, true)
    window.addEventListener('contextmenu', onPlaceContext, true)
    // Arm the click swallow after the current (button) click has finished dispatching.
    setTimeout(() => { if (placingSnippet.value) window.addEventListener('click', swallowClick, true) }, 0)
    document.body.classList.add('latch-placing-snippet')
  })

  // Open as a new flow: a fresh tab named after the example, framed once Vue Flow has measured it.
  watch(
    () => uiStore.openSnippetRequest?.nonce,
    () => {
      const id = uiStore.openSnippetRequest?.id
      const snippet = id ? flowSnippets.find((s) => s.id === id) : undefined
      if (!snippet) return
      flowsStore.createFlow(snippet.name)
      const nodes = snippetToInsertableNodes(snippet, (type) => nodesStore.getDefinition(type))
      const inserted = flowsStore.insertSubgraph(nodes, snippet.edges, { x: 0, y: 0 })
      if (inserted.nodeIds.length === 0) return
      showSteps(snippet, inserted)
      // Frame from the stored positions: with only-render-visible-elements, nodes outside the view
      // are never measured, so fitView would frame only what is already on screen.
      const xs = nodes.map((n) => n.position.x)
      const ys = nodes.map((n) => n.position.y)
      const rect = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs) + PLACE_NODE.width, height: Math.max(...ys) - Math.min(...ys) + PLACE_NODE.height }
      setTimeout(() => { vueFlow.fitBounds(rect, { padding: 0.12 }) }, 150)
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
      const result = flowsStore.importFlows(await response.text(), { replace: false, codePolicy: 'trust' })
      if (!result.success) return
      const stop = vueFlow.onNodesInitialized(() => {
        fitView({ padding: 0.2 })
        stop.off()
      })
    } catch (error) {
      console.warn('[Editor] Failed to open Starter Flow:', error)
    }
  }

  return {
    starterTemplates, templateNodeColor, starterRequirements, insertStarterTemplate,
    placingSnippet, placePointer, placementGhost, stopPlacementListeners, openStarterFlow,
  }
}
