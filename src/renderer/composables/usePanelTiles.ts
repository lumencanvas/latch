/**
 * The Control Panel's tiles: which nodes and controls of the open flow have one, where each sits, and
 * changing that from the panel (hide, show, add, rename). A tile is a node that declares `performance`,
 * or one control exposed from the Properties panel.
 */
import { computed, onMounted, watch, type ComputedRef, type Ref } from 'vue'
import type { Node } from '@vue-flow/core'
import type { ControlDefinition, NodeDefinition } from '@/engine/nodeDefinition'
import type { AddMenuNode } from '@/components/controlPanel/PanelAddMenu.vue'
import { useControlPanelStore, type ControlLayout, type ExposedControl } from '@/stores/controlPanel'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { EXPOSED_PRIORITY, exposedControlSize, needsReflow, reflow, type LayoutItem } from '@/utils/controlPanelLayout'
import { effectiveControls } from '@/utils/effectiveControls'

const DEFAULT_ACCENT = '#00d4aa'
const EXPOSED_ACCENT = '#a78bfa'

export interface Tile {
  key: string
  node: Node
  nodeType: string
  label: string
  accent: string
  definition?: NodeDefinition
  /** The one control it is, for an exposed one, and that control's entry (its own label). */
  control?: ControlDefinition
  exposed?: ExposedControl
}
export type PlacedTile = Tile & { layout: ControlLayout }

export interface PanelTilesDeps {
  cols: ComputedRef<number>
  /** The width is known: new tiles may be placed. */
  measured: Ref<boolean>
  /** Says it to a screen reader. */
  announce: (text: string) => void
}

export function usePanelTiles({ cols, measured, announce }: PanelTilesDeps) {
  const panel = useControlPanelStore()
  const flows = useFlowsStore()
  const nodes = useNodesStore()

  const definitionOf = (node: Node) => nodes.getDefinition(node.data?.nodeType as string)
  const nameOf = (node: Node) => (node.data?.label as string) || definitionOf(node)?.name || (node.data?.nodeType as string)
  /** A code editor is never a tile, whatever a flow's saved panel lists. */
  const controlsOf = (node: Node) => effectiveControls(definitionOf(node), node.data ?? {}).filter((c) => c.type !== 'code')

  /** Every tile the flow has, hidden ones too. */
  const all = computed<Tile[]>(() => {
    const flow = flows.activeFlow
    if (!flow) return []
    const own = flow.nodes.flatMap((node): Tile[] => {
      const definition = definitionOf(node)
      if (!definition?.performance) return []
      return [{
        key: node.id, node, nodeType: definition.id, label: nameOf(node),
        accent: definition.performance.accent ?? DEFAULT_ACCENT, definition,
      }]
    })
    const byId = new Map(flow.nodes.map((n) => [n.id, n]))
    const single = panel.exposedIn(flow.id).flatMap((exposed): Tile[] => {
      const node = byId.get(exposed.nodeId)
      const control = node && controlsOf(node).find((c) => c.id === exposed.controlId)
      if (!node || !control) return []
      return [{
        key: exposed.id, node, nodeType: node.data?.nodeType as string, label: `${nameOf(node)} · ${exposed.label || control.label}`,
        accent: EXPOSED_ACCENT, control, exposed,
      }]
    })
    return [...own, ...single]
  })

  // Hidden (Edit Layout's ×): kept with its place, left off the grid.
  const hiddenKeys = computed(() => {
    const flow = flows.activeFlow
    return new Set(flow ? panel.tilesIn(flow.id).filter((l) => l.hidden).map((l) => l.nodeId) : [])
  })
  const hidden = computed(() => all.value.filter((t) => hiddenKeys.value.has(t.key)))
  const shown = computed(() => all.value.filter((t) => !hiddenKeys.value.has(t.key)))
  const keys = computed(() => new Set(shown.value.map((t) => t.key)))

  const items = computed<LayoutItem[]>(() => shown.value.map((t) => {
    if (t.control) return { key: t.key, size: exposedControlSize(t.control.type), priority: EXPOSED_PRIORITY }
    const { size, priority, ownRow } = t.definition?.performance ?? {}
    return { key: t.key, size, priority, ownRow }
  }))

  // A new tile gets its place here, not in a computed: it writes the store. Packed against this panel's
  // tiles alone, and for the panel's real width.
  watch([items, cols, measured], ([list, n, ready]) => {
    if (ready) panel.ensureControlLayouts(list, n)
  }, { immediate: true })

  // Tiles and exposed controls whose node is in no open flow any more.
  onMounted(() => panel.cleanupExposedControls(flows.flows.flatMap((f) => f.nodes.map((n) => n.id))))

  const saved = computed<ControlLayout[]>(() => {
    const flow = flows.activeFlow
    return flow ? panel.tilesIn(flow.id).filter((l) => keys.value.has(l.nodeId)) : []
  })
  /** A layout made on a wider screen is packed again for this one, and not saved (a phone, a tablet). */
  const isReflowed = computed(() => needsReflow(saved.value, cols.value))
  const layouts = computed(() => {
    const list = isReflowed.value ? reflow(saved.value, cols.value) : saved.value
    return new Map(list.map((l) => [l.nodeId, l]))
  })

  /** The tiles on the grid. */
  const tiles = computed<PlacedTile[]>(() => shown.value.flatMap((t) => {
    const layout = layouts.value.get(t.key)
    return layout ? [{ ...t, layout }] : []
  }))

  function autoLayout(): void {
    panel.autoLayoutAll(items.value, cols.value)
  }

  /** Take a tile off the grid. An exposed control is taken off the panel. */
  function hide(tile: Tile): void {
    const flowId = flows.activeFlow?.id
    if (!flowId) return
    if (tile.control) {
      panel.unexposeControl(tile.node.id, tile.control.id, flowId)
      announce(`${tile.label} taken off the panel. Add puts it back.`)
    } else {
      panel.setTileHidden(tile.key, true, { flowId })
      announce(`${tile.label} hidden. Add shows it again.`)
    }
  }

  function show(key: string): void {
    const flowId = flows.activeFlow?.id
    if (!flowId) return
    panel.setTileHidden(key, false, { flowId, gridCols: cols.value, visible: keys.value })
    announce(`${all.value.find((t) => t.key === key)?.label ?? 'Tile'} shown.`)
  }

  function expose(nodeId: string, controlId: string, label: string): void {
    const flowId = flows.activeFlow?.id
    if (!flowId) return
    panel.exposeControl(nodeId, controlId, label, { flowId })
    announce(`${label} added to the panel.`)
  }

  /** Its node's name, or an exposed control's own: with nothing given, that goes back to the control's. */
  function rename(tile: Tile, name: string): void {
    const label = name.trim()
    if (tile.exposed) panel.updateExposedControl(tile.exposed.id, { label: label || tile.control?.label }, flows.activeFlow?.id)
    else if (label) flows.updateNodeData(tile.node.id, { label })
  }

  /** What Add offers: each node's controls. */
  const addable = computed<AddMenuNode[]>(() => {
    const flow = flows.activeFlow
    if (!flow) return []
    const exposed = new Set(panel.exposedIn(flow.id).map((e) => `${e.nodeId}:${e.controlId}`))
    return flow.nodes.flatMap((node) => {
      const controls = controlsOf(node).map((c) => ({ id: c.id, label: c.label || c.id, exposed: exposed.has(`${node.id}:${c.id}`) }))
      return controls.length ? [{ nodeId: node.id, label: nameOf(node), controls }] : []
    })
  })

  return { tiles, hidden, keys, layouts, isReflowed, addable, autoLayout, hide, show, expose, rename }
}
