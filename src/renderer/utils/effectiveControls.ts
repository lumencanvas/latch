import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'
import { safeDynamicControls } from '@/services/security/flowTrust'

/**
 * All controls a node has: its definition's, then its own (`_dynamicControls`: a Shader's uniforms,
 * a Subflow node's parameters), filtered so none can name an internal key or a code node's source.
 */
export function effectiveControls(def: NodeDefinition | undefined, data: Record<string, unknown>): ControlDefinition[] {
  const out = [...(def?.controls ?? [])]
  for (const c of safeDynamicControls<ControlDefinition>(data.nodeType, data._dynamicControls)) {
    if (c && typeof c.id === 'string' && !out.some((d) => d.id === c.id)) out.push(c)
  }
  return out
}
