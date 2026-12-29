import type { Node } from '@vue-flow/core'

const holds = (value: unknown, id: string): boolean =>
  value === id || (typeof value === 'object' && value !== null && Object.values(value).some((v) => holds(v, id)))

/** How many of these nodes use a connection or an asset: any with its id in their settings. */
export const nodeUses = (nodes: Node[], id: string): number => nodes.filter((n) => holds(n.data, id)).length

/** The same, for a question about deleting it. */
export function usesText(uses: number): string {
  if (!uses) return 'No node uses it.'
  return `${uses === 1 ? 'One node uses' : `${uses} nodes use`} it, and will need another.`
}
