<script setup lang="ts">
/** What a running flow can't do yet: the AI models its nodes use that aren't loaded, to load or leave. */
import { computed, ref, watch } from 'vue'
import type { Env } from '@hackbuild/ai-env'
import { Brain, Download, X } from '@lucide/vue'
import { useServiceState } from '@/composables/useServiceState'
import { aiInference } from '@/services/ai/AIInference'
import { modelFacts } from '@/services/ai/modelInventory'
import { groupModelNeeds, modelNeeds } from '@/services/ai/modelNeeds'
import { getAiEnv } from '@/services/ai/modelRecords'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import { plural } from '@/utils/plural'

const runtime = useRuntimeStore()
const flows = useFlowsStore()
const ui = useUIStore()

const env = ref<Env | null>(null)
void getAiEnv().then((e) => { env.value = e })
const states = useServiceState(aiInference, () => new Map(aiInference.listModelInfo().map(([key, m]) => [key, m.state])))

/** Play asks again: what was put off, and what failed. */
const putOff = ref(new Set<string>())
const failed = ref(new Map<string, string>())
watch(() => runtime.isRunning, (on) => {
  if (!on) return
  putOff.value = new Set()
  failed.value = new Map()
})

const missing = computed(() => {
  if (!runtime.isRunning) return []
  const here = new Set(flows.activeNodes.map((n) => n.id))
  return groupModelNeeds([...modelNeeds.values()].filter((n) => here.has(n.nodeId)))
    // The facts the AI models dialog gives: how big, whose licence, whether it fits here.
    .map((g) => ({ ...g, key: `${g.task}:${g.modelId}`, facts: modelFacts(g.task, g.modelId, env.value) }))
    .filter((g) => !['loading', 'ready'].includes(states.value.get(`${g.task}:${g.facts.id}`) ?? '') && !putOff.value.has(g.key))
})

const labelOf = (id: string): string => {
  const data = flows.activeNodes.find((n) => n.id === id)?.data
  return String(data?.label || data?.nodeType || 'node')
}

function load(): void {
  for (const { key, task, facts } of missing.value) {
    failed.value.delete(key)
    aiInference.loadModel(task, facts.id).catch((error: unknown) => {
      failed.value.set(key, error instanceof Error ? error.message : String(error))
    })
  }
}
function notNow(): void {
  for (const { key } of missing.value) putOff.value.add(key)
}
</script>

<template>
  <section
    v-if="missing.length"
    class="card"
    aria-label="AI models to load"
  >
    <div class="card-head">
      <Brain :size="16" />
      <span role="alert">
        This flow needs {{ missing.length === 1 ? "an AI model that isn't" : `${missing.length} AI models that aren't` }} loaded
      </span>
      <button
        type="button"
        class="icon-btn"
        aria-label="Close"
        @click="notNow"
      >
        <X :size="14" />
      </button>
    </div>
    <ul class="model-list">
      <li
        v-for="{ key, facts, nodeIds } in missing"
        :key="key"
      >
        <span class="model-name">{{ facts.name }}</span>
        <span class="model-meta">{{ [facts.task, facts.size, facts.licence].filter(Boolean).join(' · ') }}<template v-if="facts.badge"> · <strong class="model-badge">{{ facts.badge }}</strong></template></span>
        <button
          type="button"
          class="node-link"
          :title="`Show ${labelOf(nodeIds[0])}`"
          @click="ui.requestFocusNode(nodeIds[0])"
        >
          {{ nodeIds.length === 1 ? labelOf(nodeIds[0]) : plural(nodeIds.length, 'node') }}
        </button>
        <span
          v-if="facts.fitWarning"
          class="model-error"
        >{{ facts.fitWarning }}</span>
        <span
          v-if="failed.has(key)"
          class="model-error"
        >{{ failed.get(key) }}</span>
      </li>
    </ul>
    <p class="card-note">
      Each downloads once, is kept, and runs on this device.
    </p>
    <div class="card-actions">
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        @click="notNow"
      >
        Not now
      </button>
      <button
        type="button"
        class="btn btn-primary btn-sm"
        @click="load"
      >
        <Download :size="14" /> Load {{ missing.length === 1 ? 'it' : 'all' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.card {
  width: 100%;
  padding: var(--space-3);
}

.card-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  color: var(--color-neutral-800);
}

.card-head span {
  flex: 1;
}

.icon-btn {
  display: inline-flex;
  padding: 2px;
  border: none;
  background: transparent;
  color: var(--color-neutral-500);
  cursor: pointer;
}

.model-list {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.model-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
  font-size: var(--font-size-xs);
}

.model-name {
  font-weight: var(--font-weight-bold);
  color: var(--color-neutral-800);
}

.model-meta {
  color: var(--color-neutral-500);
}

.node-link {
  margin-left: auto;
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  color: var(--color-primary-600);
  text-decoration: underline;
  cursor: pointer;
}

.model-error {
  width: 100%;
  color: var(--color-error-600, #c62828);
}

.card-note {
  margin: var(--space-2) 0 0;
  font-size: 10px;
  color: var(--color-neutral-500);
}

.card-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.card-actions .btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.model-badge {
  font-weight: var(--font-weight-bold);
  color: var(--color-warning-700);
}
</style>
