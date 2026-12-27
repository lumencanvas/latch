import type { Node } from '@vue-flow/core'

/** How many of these nodes use a connection: any setting that holds its id. */
export const connectionUses = (nodes: Node[], connectionId: string): number =>
  nodes.filter((n) => Object.values(n.data ?? {}).includes(connectionId)).length
