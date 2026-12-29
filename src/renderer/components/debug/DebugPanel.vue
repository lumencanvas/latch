<script setup lang="ts">
/** The Properties panel's Debug tab: how the flow is running, what each node costs, and what went wrong. */
import { computed } from 'vue'
import { Activity, AlertCircle } from '@lucide/vue'
import { useConsoleCapture } from '@/composables/useConsoleCapture'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import ConsoleSection from './ConsoleSection.vue'
import ErrorsSection from './ErrorsSection.vue'
import MonitorsSection from './MonitorsSection.vue'
import PerformanceSection from './PerformanceSection.vue'

const runtime = useRuntimeStore()
const flows = useFlowsStore()
const { messages, clear } = useConsoleCapture()

const STATUS = {
  running: { label: 'Running', color: 'var(--color-success)' },
  paused: { label: 'Paused', color: 'var(--color-warning)' },
  stopped: { label: 'Stopped', color: 'var(--color-neutral-400)' },
}
const status = computed(() => STATUS[runtime.status])
const errorCount = computed(() => messages.value.filter((m) => m.type === 'error').length + runtime.errors.length)
</script>

<template>
  <div class="debug-panel">
    <div class="status-bar">
      <div class="status-item">
        <Activity
          :size="12"
          :style="{ color: status.color }"
        />
        <span class="status-label">{{ status.label }}</span>
      </div>
      <div class="status-item">
        <span class="stat-label">FPS</span>
        <span
          class="stat-value"
          :class="{ warning: runtime.fps < 30 }"
        >{{ runtime.fps }}</span>
      </div>
      <div class="status-item">
        <span class="stat-label">Nodes</span>
        <span class="stat-value">{{ flows.activeNodes.length }}</span>
      </div>
      <div
        v-if="errorCount > 0"
        class="status-item error"
      >
        <AlertCircle :size="12" />
        <span>{{ errorCount }}</span>
      </div>
    </div>

    <PerformanceSection />
    <ConsoleSection
      :messages="messages"
      :errors="errorCount"
      @clear="clear"
    />
    <ErrorsSection />
    <MonitorsSection />
  </div>
</template>

<style scoped>
.debug-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: var(--font-size-xs);
}

.status-bar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-100);
  border-bottom: 1px solid var(--color-neutral-200);
}

.status-item {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.status-item.error {
  color: var(--color-error);
}

.status-label {
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.stat-label {
  color: var(--color-neutral-500);
}

.stat-value {
  font-family: var(--font-mono);
  font-weight: var(--font-weight-semibold);
}

.stat-value.warning {
  color: var(--color-warning);
}
</style>
