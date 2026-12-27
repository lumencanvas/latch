<script setup lang="ts">
/**
 * What's in the Local AI Models dialog: every kind of model LATCH runs in the browser, how each loads
 * and what's downloaded. It's there only while the dialog is open.
 */
import { computed, ref } from 'vue'
import type { Env } from '@hackbuild/ai-env'
import { Cpu, HardDrive, Loader, Trash2, Zap } from '@lucide/vue'
import { WEBLLM_MODELS } from '@/registry/ai/llm/node'
import { AI_MODELS, aiInference, type AIState } from '@/services/ai/AIInference'
import { getAiEnv } from '@/services/ai/modelRecords'
import { MEDIAPIPE_MODELS, capabilityOf, type Capability } from '@/services/ai/modelInventory'
import { useServiceState } from '@/composables/useServiceState'
import ConfirmDialog from '@/components/modals/ConfirmDialog.vue'
import ChatModels from './ChatModels.vue'
import DownloadedModels from './DownloadedModels.vue'
import ModelSwitch from './ModelSwitch.vue'
import TaskModel from './TaskModel.vue'
import TrackingModels from './TrackingModels.vue'
import { useModelLibrary } from './useModelLibrary'

/** The service changes a model's info in place, so each reading has its own. */
function readAi(): AIState {
  const s = aiInference.getState()
  return { ...s, loadedModels: new Map([...s.loadedModels].map(([key, m]) => [key, { ...m }])) }
}
const ai = useServiceState(aiInference, readAi)
const library = useModelLibrary()
void library.refresh()
const env = ref<Env | null>(null)
void getAiEnv().then((e) => { env.value = e })

const FILTERS: ReadonlyArray<{ id: 'all' | Capability; label: string }> = [
  { id: 'all', label: 'All' }, { id: 'vision', label: 'Vision' }, { id: 'audio', label: 'Audio' },
  { id: 'text', label: 'Text' }, { id: 'chat', label: 'Chat' },
]
const filter = ref<'all' | Capability>('all')
const onlyUsed = ref(false)
const onlyStored = ref(false)

const does = (...kinds: Capability[]) => filter.value === 'all' || kinds.includes(filter.value)
const kept = (ids: readonly string[]) => (!onlyUsed.value || library.usesOf(ids).length > 0)
  && (!onlyStored.value || ids.some((id) => library.bytesOf(id) > 0))

const tasks = computed(() => AI_MODELS.filter((t) => does(capabilityOf(t.category)) && kept([t.defaultModel, ...t.alternateModels.map((a) => a.id)])))
const chatShown = computed(() => does('chat', 'text') && kept(WEBLLM_MODELS.map((m) => m.id)))
/** Never under Downloaded: `listStoredModels` doesn't see MediaPipe's. */
const tracking = computed(() => {
  const models = MEDIAPIPE_MODELS.filter((m) => does(m.capability))
  return !onlyStored.value && (!onlyUsed.value || library.usesOf(models.map((m) => m.id)).length > 0) ? models : []
})

function setSetting(change: () => void): void {
  change()
  void aiInference.saveSettingsToStorage()
}

const clearing = ref(false)
const askingToClear = ref(false)
async function clearCache(): Promise<void> {
  askingToClear.value = false
  clearing.value = true
  try {
    await aiInference.clearModelCache()
    await library.refresh()
  } catch (error) {
    console.error('Failed to clear cache:', error)
  } finally {
    clearing.value = false
  }
}

function size(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(Math.max(0, bytes) / 1e6)} MB`
}
</script>

<template>
  <div class="settings-bar">
    <div class="where">
      <Cpu :size="16" />
      <span>Models run locally in your browser</span>
    </div>
    <div class="settings">
      <ModelSwitch
        :on="ai.useBrowserCache"
        @toggle="setSetting(() => aiInference.setUseBrowserCache(!ai.useBrowserCache))"
      >
        <HardDrive :size="14" />
        <span>Cache Models</span>
      </ModelSwitch>
      <ModelSwitch
        v-if="ai.webgpuAvailable"
        :on="ai.useWebGPU"
        @toggle="setSetting(() => aiInference.setUseWebGPU(!ai.useWebGPU))"
      >
        <Zap :size="14" />
        <span title="Run models on the GPU (WebGPU) when they can. Off: CPU only, slower.">Use GPU</span>
      </ModelSwitch>
      <button
        class="btn clear-cache"
        :disabled="clearing"
        title="Delete every downloaded model"
        @click="askingToClear = true"
      >
        <Loader
          v-if="clearing"
          :size="14"
          class="spin"
        />
        <Trash2
          v-else
          :size="14"
        />
        <span>Clear Cache</span>
      </button>
    </div>
    <div
      v-if="library.room"
      class="room"
      :title="`${size(library.room.usage)} used of ~${size(library.room.quota)} (${Math.round(library.room.percentUsed * 100)}%)`"
    >
      <HardDrive :size="13" />
      <span>{{ size(library.room.available) }} free for models</span>
    </div>
  </div>

  <ConfirmDialog
    :open="askingToClear"
    title="Delete every downloaded model?"
    :layer="1"
    @cancel="askingToClear = false"
    @confirm="clearCache"
  >
    The ones that are loaded stop. Each downloads again when it's next used.
  </ConfirmDialog>

  <!-- What it does, and whether flows use it or it's downloaded -->
  <div
    class="filter-bar"
    role="toolbar"
    aria-label="Filter models"
  >
    <button
      v-for="f in FILTERS"
      :key="f.id"
      class="filter-chip"
      :class="{ active: filter === f.id }"
      :aria-pressed="filter === f.id"
      @click="filter = f.id"
    >
      {{ f.label }}
    </button>
    <span class="filter-sep" />
    <button
      class="filter-chip"
      :class="{ active: onlyUsed }"
      :aria-pressed="onlyUsed"
      title="Only models a flow uses"
      @click="onlyUsed = !onlyUsed"
    >
      Used in flows
    </button>
    <button
      class="filter-chip"
      :class="{ active: onlyStored }"
      :aria-pressed="onlyStored"
      title="Only models already downloaded"
      @click="onlyStored = !onlyStored"
    >
      Downloaded
    </button>
  </div>

  <div class="model-list">
    <ChatModels
      v-if="chatShown"
      :gpu="ai.webgpuAvailable"
      :env="env"
      :library="library"
    />
    <TaskModel
      v-for="task in tasks"
      :key="task.id"
      :task="task"
      :ai="ai"
      :env="env"
      :library="library"
    />
    <TrackingModels
      v-if="tracking.length"
      :models="tracking"
      :ai="ai"
      :library="library"
    />
    <DownloadedModels
      :ai="ai"
      :library="library"
    />
  </div>
</template>

<style scoped>
.settings-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--color-neutral-50);
  border-bottom: 1px solid var(--color-neutral-200);
}

.where {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
}

.settings {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.room {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  opacity: 0.7;
}

.clear-cache {
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
}

.clear-cache:hover:not(:disabled) {
  background: var(--color-neutral-200);
  color: var(--color-error);
  border-color: var(--color-error);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--color-neutral-200);
}

.filter-chip {
  padding: 2px var(--space-2);
  font-size: var(--font-size-xs);
  font-family: var(--font-mono);
  color: var(--color-neutral-600);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  cursor: pointer;
}

.filter-chip:hover {
  border-color: var(--color-neutral-300);
}

.filter-chip.active {
  color: var(--color-primary-600);
  background: var(--color-primary-50);
  border-color: var(--color-primary-500);
}

.filter-chip:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 1px;
}

.filter-sep {
  width: 1px;
  height: 16px;
  margin: 0 var(--space-1);
  background: var(--color-neutral-200);
}

.model-list {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  overflow-y: auto;
}
</style>
