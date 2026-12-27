/** What a node on the canvas is made of: its definition's ports and controls, then its own. */
import { computed } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type ControlDefinition, type NodeDefinition, type WhenSchema } from '@/stores/nodes'
import { evaluateWhen } from '@/composables/useControlHelpers'
import { effectiveControls } from '@/utils/effectiveControls'
import { showsControls } from './nodeShape'

export interface Port { id: string; type: string; label: string; when?: WhenSchema }

export function useNodeParts(node: { id: string; data?: Record<string, unknown> }) {
  const flows = useFlowsStore()
  const nodes = useNodesStore()

  const definition = computed<NodeDefinition | null>(() =>
    nodes.getDefinition(String(node.data?.nodeType ?? '')) ?? (node.data?.definition as NodeDefinition | undefined) ?? null)

  const controls = computed(() => effectiveControls(definition.value ?? undefined, node.data ?? {}))
  const values = computed<Record<string, unknown>>(() =>
    Object.fromEntries(controls.value.map((c) => [c.id, node.data?.[c.id] ?? c.default])))

  const wired = computed(() => {
    const ports = new Set<string>()
    for (const e of flows.activeFlow?.edges ?? []) {
      if (e.target === node.id) ports.add(`in:${e.targetHandle ?? ''}`)
      if (e.source === node.id) ports.add(`out:${e.sourceHandle ?? ''}`)
    }
    return ports
  })

  /** A side's ports. One that the node's mode has no use for (`when`) still shows while it is wired. */
  function ports(side: 'in' | 'out', defined: readonly Port[] | undefined, own: unknown): Port[] {
    const shown = (defined ?? []).filter((p) => !p.when || evaluateWhen(p.when, values.value) || wired.value.has(`${side}:${p.id}`))
    const ids = new Set(shown.map((p) => p.id))
    return [...shown, ...((own as Port[] | undefined) ?? []).filter((p) => !ids.has(p.id))]
  }
  const inputs = computed(() => ports('in', definition.value?.inputs, node.data?._dynamicInputs))
  const outputs = computed(() => ports('out', definition.value?.outputs, node.data?._dynamicOutputs))

  /** The controls to draw in the node: those its mode uses and no wire sets (the wire wins). */
  const inlineControls = computed(() => !showsControls(controls.value) ? [] : controls.value.filter((c) => {
    if (c.type === 'code' || wired.value.has(`in:${c.id}`)) return false
    return evaluateWhen(c.when ?? (c.visibleWhen && { [c.visibleWhen.controlId]: c.visibleWhen.value }), values.value)
  }))

  /** The connections chosen in it, from its connection controls and its definition's `connections`. */
  const connections = computed(() => {
    const uses = new Map<string, boolean | undefined>()
    const isConnection = (c: ControlDefinition) => ['connection', 'connection-select'].includes(c.type)
    for (const c of controls.value.filter(isConnection)) uses.set(c.id, c.props?.required as boolean | undefined)
    for (const c of definition.value?.connections ?? []) if (!uses.has(c.controlId)) uses.set(c.controlId, c.required)
    return [...uses].flatMap(([controlId, required]) => {
      const connectionId = node.data?.[controlId] as string | undefined
      return connectionId ? [{ connectionId, controlId, required }] : []
    })
  })

  return { definition, controls, values, inputs, outputs, inlineControls, connections }
}
