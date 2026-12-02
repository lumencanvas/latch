<script setup lang="ts">
/**
 * On a Subflow or Replicator node: a thumbnail of what's inside the subflow it runs
 * (SUBFLOW_REBUILD_SPEC §6), the same drawing as the palette's. Nothing while none is chosen.
 */
import { computed } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { nodeTypeColor } from '@/utils/nodeColor'
import FlowPreview from './FlowPreview.vue'

const props = defineProps<{ data: Record<string, unknown> }>()
const flows = useFlowsStore()
const nodes = useNodesStore()

const sub = computed(() => {
  const id = props.data?.subflowId
  return typeof id === 'string' ? flows.getFlowById(id) ?? null : null
})
const previewNodes = computed(() =>
  (sub.value?.nodes ?? []).map((n) => ({ id: n.id, type: String(n.data?.nodeType ?? n.type), position: n.position })),
)
const color = (t: string) => nodeTypeColor(t, (x) => nodes.getDefinition(x)?.category)
</script>

<template>
  <FlowPreview
    v-if="sub && previewNodes.length"
    class="subflow-preview"
    :nodes="previewNodes"
    :edges="sub.edges"
    :get-color="color"
  />
</template>

<style scoped>
.subflow-preview {
  display: block;
  width: 120px;
  height: 56px;
}
</style>
