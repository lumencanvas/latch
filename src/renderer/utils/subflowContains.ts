import { hostsSubflow } from '@/engine/expandGraph'

interface FlowLike { id: string; nodes: ReadonlyArray<{ data?: Record<string, unknown> }> }

/**
 * Whether `flow` runs any subflow in `ids`, at any depth: dropping it into one of them would make
 * a subflow hold itself (the palette leaves those out).
 */
export function subflowContainsAny(flow: FlowLike, ids: ReadonlySet<string>, get: (id: string) => FlowLike | undefined, seen = new Set<string>()): boolean {
  if (seen.has(flow.id)) return false
  seen.add(flow.id)
  for (const n of flow.nodes) {
    const id = hostsSubflow(n.data?.nodeType) ? n.data?.subflowId : undefined
    if (typeof id !== 'string') continue
    if (ids.has(id)) return true
    const inner = get(id)
    if (inner && subflowContainsAny(inner, ids, get, seen)) return true
  }
  return false
}
