<script setup lang="ts">
/** The top of a node: its name to change, whether it's loading, slow or failing, and collapsing it. */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { AlertTriangle, ChevronDown, ChevronRight, Loader2 } from '@lucide/vue'
import { useFlowsStore } from '@/stores/flows'
import type { NodeDefinition } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import { getExecutionEngine } from '@/services/engine'
import { formatMs } from '@/services/perf/nodeCosts'
import { fallbackCategoryIcon, getCategoryIcon } from '@/utils/categoryIcons'
import NodeTitle from './NodeTitle.vue'

const props = defineProps<{
  nodeId: string
  label: string
  definition: NodeDefinition | null
  color: string
  error: string | null
  /** The node is only this header: there's nothing to collapse. */
  simple: boolean
  collapsed: boolean
}>()

const flows = useFlowsStore()
const runtime = useRuntimeStore()
const ui = useUIStore()

const icon = computed(() => (props.definition ? getCategoryIcon(props.definition.category) : fallbackCategoryIcon))

/** Its time per frame (Debug → Performance → On nodes), when it's worth a look. */
const time = computed(() => {
  if (!ui.showNodeTimings || !runtime.isRunning) return null
  const ms = runtime.getNodeMetrics(props.nodeId)?.executionTime ?? 0
  return ms >= 0.5 ? formatMs(ms) : null
})

// A model loads while the flow is stopped too, when no metrics come: so this asks the engine.
const loading = ref(false)
let asking: number | null = null
onMounted(() => {
  if (!props.definition?.outputs.some((o) => o.id === 'loading')) return
  asking = window.setInterval(() => { loading.value = getExecutionEngine().getOutputValue(props.nodeId, 'loading') === true }, 100)
})
onUnmounted(() => { if (asking !== null) clearInterval(asking) })
</script>

<template>
  <div
    class="node-header"
    :class="{ alone: simple || collapsed, fills: simple && !collapsed }"
    :style="{ borderLeftColor: color }"
  >
    <component
      :is="icon"
      :size="14"
      class="node-icon"
      :style="{ color }"
    />
    <NodeTitle
      :node-id="nodeId"
      :label="label"
    />
    <Loader2
      v-if="loading"
      :size="12"
      class="loading-indicator"
    />
    <span
      v-if="time"
      class="node-timing"
      :title="`${time} per frame in this node's own step`"
    >{{ time }}</span>
    <AlertTriangle
      v-if="error"
      :size="12"
      class="error-indicator"
      role="img"
      aria-label="Node error"
      :title="error"
    />
    <button
      v-if="!simple"
      class="node-collapse-btn"
      :aria-label="collapsed ? 'Expand node' : 'Collapse node'"
      :aria-expanded="!collapsed"
      @click.stop="flows.updateNodeData(nodeId, { _collapsed: !collapsed })"
    >
      <component
        :is="collapsed ? ChevronRight : ChevronDown"
        :size="14"
      />
    </button>
  </div>
</template>

<style scoped>
.node-header {
  color: var(--color-neutral-800);
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-50);
  border-left: 3px solid var(--color-neutral-400);
}

.node-header:not(.alone) {
  border-bottom: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-default) var(--radius-default) 0 0;
}

.node-header.alone {
  border-radius: var(--radius-default);
}

.node-header.fills {
  flex: 1;
}

.node-icon {
  flex-shrink: 0;
  opacity: 0.8;
}

.loading-indicator {
  color: var(--color-primary-500);
  animation: spin 1s linear infinite;
  flex-shrink: 0;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.error-indicator {
  color: var(--color-error);
  flex-shrink: 0;
}

.node-timing {
  flex-shrink: 0;
  padding: 0 4px;
  font-family: var(--font-mono);
  font-size: 9px;
  line-height: 14px;
  color: var(--color-warning-ink);
  background: var(--color-warning-100);
  border-radius: var(--radius-xs);
}

.node-collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  background: none;
  border: none;
  color: var(--color-neutral-400);
  cursor: pointer;
  transition: color var(--transition-fast);
}

.node-collapse-btn:hover {
  color: var(--color-neutral-600);
}
</style>
