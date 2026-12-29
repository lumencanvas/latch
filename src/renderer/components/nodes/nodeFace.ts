/** What the nodes with a face of their own share with BaseNode. */
import { useNodesStore } from '@/stores/nodes'

/** Room for a node's longer port column (NodePorts: 50px down, 22px a port), as a CSS min-height. */
export function portsMinHeight(nodeType: string): string {
  const def = useNodesStore().getDefinition(nodeType)
  const most = Math.max(def?.inputs.length ?? 0, def?.outputs.length ?? 0)
  return `${50 + most * 22 + 8}px`
}

/** A node's title: the label it was given, else its definition's name (as BaseNode shows it). */
export function nodeTitle(data: unknown, nodeType: string): string {
  const label = (data as { label?: unknown } | undefined)?.label
  if (typeof label === 'string' && label.trim()) return label
  return useNodesStore().getDefinition(nodeType)?.name ?? nodeType
}
