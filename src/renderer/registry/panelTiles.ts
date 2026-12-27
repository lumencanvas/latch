/**
 * The nodes that draw their own Control Panel tile: each `PanelTile.vue` beside a `node.ts`, by the
 * node's type (its folder's name). The rest of a tile is declared in the node's `performance`.
 *
 * A phone playing the panel has these and no node library, so a PanelTile.vue mustn't import a
 * `node.ts`, three.js or Tone.
 */
import type { Component } from 'vue'
import type { PanelTileProps } from '@/components/controlPanel/panelTile'

const modules = import.meta.glob<Component<PanelTileProps>>('./*/*/PanelTile.vue', { eager: true, import: 'default' })

const byType = new Map(Object.entries(modules).map(([path, tile]) => [path.split('/')[2], tile]))

/** The node types with a tile of their own. */
export const drawnTileTypes: readonly string[] = [...byType.keys()]

/** The tile a node type draws, or undefined: its `performance.ui`, or its controls, then. */
export function panelTile(nodeType: string): Component<PanelTileProps> | undefined {
  return byType.get(nodeType)
}
