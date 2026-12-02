<script setup lang="ts">
/**
 * Debug panel: which nodes cost the most per frame (plan P1). The engine times each node already;
 * this reads those times twice a second while the flow runs, smoothed, and lists the slowest with
 * their share of the frame. A row selects its node. "On nodes" puts the time on each slow node.
 */
import { onMounted, onUnmounted, ref } from 'vue'
import { Gauge } from 'lucide-vue-next'
import { useRuntimeStore } from '@/stores/runtime'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { costReport, formatMs, type CostReport } from '@/services/perf/nodeCosts'

const runtime = useRuntimeStore()
const flows = useFlowsStore()
const ui = useUIStore()

const report = ref<CostReport | null>(null)
const ema = new Map<string, number>()

function labelOf(nodeId: string): string {
  const n = flows.activeNodes.find((x) => x.id === nodeId)
  return (n?.data?.label as string | undefined) || (n?.data?.nodeType as string | undefined) || nodeId
}

function refresh() {
  if (runtime.status !== 'running') return
  const live = new Set(flows.activeNodes.map((n) => n.id))
  const times: Array<[string, number]> = []
  for (const [id, m] of runtime.nodeMetrics) if (live.has(id)) times.push([id, m.executionTime])
  report.value = costReport(times, labelOf, runtime.targetFps, ema)
}

let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  refresh()
  timer = setInterval(refresh, 500)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
})

function select(nodeId: string) {
  ui.selectNodes([nodeId])
  ui.setInspectedNode(nodeId)
}
</script>

<template>
  <div
    class="section perf"
    aria-label="Performance"
  >
    <div class="section-header">
      <Gauge :size="12" />
      <span class="section-title">Performance</span>
      <label class="on-nodes">
        <input
          type="checkbox"
          :checked="ui.showNodeTimings"
          @change="ui.showNodeTimings = ($event.target as HTMLInputElement).checked"
        >
        On nodes
      </label>
    </div>
    <p
      v-if="!report || runtime.status !== 'running'"
      class="perf-empty"
    >
      Press Play to see what each node costs per frame.
    </p>
    <template v-else>
      <div
        class="budget"
        :title="`All nodes together: ${formatMs(report.totalMs)} of a ${formatMs(report.budgetMs)} frame at ${runtime.targetFps} FPS (rendering and the browser take the rest)`"
      >
        <div
          class="budget-fill"
          :class="{ over: report.totalMs > report.budgetMs * 0.8 }"
          :style="{ width: `${Math.min(100, (100 * report.totalMs) / report.budgetMs)}%` }"
        />
        <span class="budget-text">{{ formatMs(report.totalMs) }} / {{ formatMs(report.budgetMs) }}</span>
      </div>
      <ol class="rows">
        <li
          v-for="r in report.rows"
          :key="r.nodeId"
        >
          <button
            type="button"
            class="row"
            :title="`Select ${r.label}`"
            @click="select(r.nodeId)"
          >
            <span class="name">{{ r.label }}</span>
            <span class="bar"><i :style="{ width: `${Math.min(100, r.share * 100)}%` }" /></span>
            <span class="ms">{{ formatMs(r.ms) }}</span>
          </button>
        </li>
      </ol>
      <p class="perf-note">
        The time in each node's own step; work it hands to a worker or the GPU isn't counted.
      </p>
    </template>
  </div>
</template>

<style scoped>
.perf {
  font-size: var(--font-size-xs);
}

.section-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-50);
}

.section-title {
  flex: 1;
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-600);
}

.on-nodes {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--color-neutral-600);
  cursor: pointer;
}

.perf-empty,
.perf-note {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  color: var(--color-neutral-500);
}

.budget {
  position: relative;
  margin: var(--space-2) var(--space-3) 0;
  height: 16px;
  background: var(--color-neutral-100);
  border-radius: var(--radius-xs);
  overflow: hidden;
}

.budget-fill {
  height: 100%;
  background: var(--color-primary-400);
}

.budget-fill.over {
  background: var(--color-warning-400);
}

.budget-text {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  color: var(--color-neutral-800);
}

.rows {
  list-style: none;
  margin: var(--space-1) 0 0;
  padding: 0 var(--space-2);
}

.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 60px 56px;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: 3px var(--space-1);
  background: transparent;
  border: none;
  border-radius: var(--radius-xs);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.row:hover {
  background: var(--color-neutral-100);
}

.row:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}

.name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--color-neutral-700);
}

.bar {
  height: 6px;
  background: var(--color-neutral-100);
  border-radius: 3px;
  overflow: hidden;
}

.bar i {
  display: block;
  height: 100%;
  background: var(--color-primary-400);
}

.ms {
  font-family: var(--font-mono);
  text-align: right;
  color: var(--color-neutral-700);
}
</style>
