/** The definitions of the nodes that draw their own Control Panel tile, as the app has them, without the rest of the library. */
import type { NodeDefinition } from '@/stores/nodes'
import { useNodesStore } from '@/stores/nodes'
import { drawnTileTypes } from '@/registry/panelTiles'

const files = import.meta.glob<{ default: { definition: NodeDefinition } }>('../../src/renderer/registry/*/*/node.ts')

export const panelDefinitions: readonly NodeDefinition[] = await Promise.all(
  Object.entries(files).filter(([path]) => drawnTileTypes.includes(path.split('/').at(-2)!)).map(async ([, load]) => (await load()).default.definition),
)

export function registerPanelNodes(): void {
  const nodes = useNodesStore()
  for (const d of panelDefinitions) nodes.register(d)
}

/** One of them, to place on a grid as the panel does. */
export function tileItem(key: string, type: string) {
  const { size, priority, ownRow } = panelDefinitions.find((d) => d.id === type)!.performance!
  return { key, size, priority, ownRow }
}
