/** A node's code while a dialog edits it: a draft, saved as one edit that can be undone. */
import { computed, ref, watch } from 'vue'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'

export function useNodeCode(nodeId: () => string | null) {
  const flows = useFlowsStore()
  const nodes = useNodesStore()
  const { recordParamEdit } = useFlowHistory()

  const node = computed(() => flows.activeFlow?.nodes.find((n) => n.id === nodeId()))
  const data = computed<Record<string, unknown>>(() => node.value?.data ?? {})
  const definition = computed(() => nodes.getDefinition(data.value.nodeType as string))
  const name = computed(() => (data.value.label as string) || definition.value?.name || '')

  const draft = ref('')
  const saved = ref('')
  const changed = computed(() => draft.value !== saved.value)
  watch(nodeId, () => {
    const own = data.value.code ?? definition.value?.controls?.find((c) => c.id === 'code')?.default
    draft.value = saved.value = String(own ?? '')
  }, { immediate: true })

  /** With anything else that follows from the code. */
  function save(more: Record<string, unknown> = {}): void {
    const id = node.value?.id
    if (!id || !changed.value) return
    recordParamEdit(id, `Edit ${name.value}'s code`, () => flows.updateNodeData(id, { code: draft.value, ...more }))
    saved.value = draft.value
  }
  const revert = () => { draft.value = saved.value }

  return { data, name, draft, changed, save, revert }
}
