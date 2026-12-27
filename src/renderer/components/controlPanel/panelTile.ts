/**
 * A node's tile on the Control Panel: the `PanelTile.vue` in the node's folder
 * (`registry/panelTiles.ts` finds it), for one that draws more than its controls. The node's
 * `performance` says the rest: its size, its place, and which controls the tile sets.
 */
import type { Node } from '@vue-flow/core'
import type { NodeDefinition } from '@/engine/nodeDefinition'

/** What the panel gives a PanelTile.vue. */
export interface PanelTileProps {
  node: Node
  definition?: NodeDefinition
  /** The node's name on the panel. */
  label: string
  /** The tile's colour. */
  accent: string
  /** The room there is to draw in, in pixels. */
  width: number
  height: number
  /** Edit Layout is on: a drag moves the tile, not what's on it. */
  editMode: boolean
  /** Write these controls to the node. A prop, so that a release still arrives after the tile is gone. */
  set: (values: Record<string, unknown>) => void
}

/** A control's value: the node's own, else its default. */
export function tileValue(props: Pick<PanelTileProps, 'node' | 'definition'>, id: string): unknown {
  return props.node.data?.[id] ?? props.definition?.controls.find((c) => c.id === id)?.default
}

/** The same, for a control that holds a number. */
export function tileNumber(props: Pick<PanelTileProps, 'node' | 'definition'>, id: string): number {
  const v = Number(tileValue(props, id))
  return Number.isFinite(v) ? v : 0
}
