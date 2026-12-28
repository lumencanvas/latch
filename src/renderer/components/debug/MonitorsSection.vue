<script setup lang="ts">
/** What the flow's Monitor nodes show, in one place. A row shows its node. */
import { computed } from 'vue'
import { MessageSquare } from '@lucide/vue'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import DebugSection from './DebugSection.vue'

const runtime = useRuntimeStore()
const flows = useFlowsStore()
const nodes = useNodesStore()
const ui = useUIStore()

const monitors = computed(() => flows.activeNodes.flatMap((node) => {
  if (node.data?.nodeType !== 'monitor') return []
  const outputs = runtime.nodeMetrics.get(node.id)?.outputValues
  const value = outputs?.display ?? outputs?.value
  if (value === undefined || value === null) return []
  const name = (node.data?.label as string | undefined) || nodes.getDefinition('monitor')?.name || 'Monitor'
  return [{ nodeId: node.id, name, value }]
}))

function format(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(4)
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}
</script>

<template>
  <DebugSection
    v-if="monitors.length > 0"
    title="Monitors"
  >
    <template #icon>
      <MessageSquare :size="12" />
    </template>
    <div class="monitors-content">
      <button
        v-for="monitor in monitors"
        :key="monitor.nodeId"
        type="button"
        class="monitor-item"
        :aria-label="`Show monitor node ${monitor.name}`"
        @click="ui.inspectNode(monitor.nodeId)"
      >
        <span class="monitor-name">{{ monitor.name }}</span>
        <span class="monitor-value">{{ format(monitor.value) }}</span>
      </button>
    </div>
  </DebugSection>
</template>

<style scoped>
.monitors-content {
  max-height: 150px;
  overflow-y: auto;
}

.monitor-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  cursor: pointer;
  border: none;
  border-bottom: 1px solid var(--color-neutral-100);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  transition: background var(--transition-fast);
}

.monitor-item:hover {
  background: var(--color-neutral-50);
}

.monitor-item:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.monitor-name {
  color: var(--color-neutral-700);
}

.monitor-value {
  font-family: var(--font-mono);
  color: var(--color-primary-600);
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
