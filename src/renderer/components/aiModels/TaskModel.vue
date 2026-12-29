<script setup lang="ts">
/** One AI task's model, run by the AI service (transformers.js). */
import { computed } from 'vue'
import type { Env } from '@hackbuild/ai-env'
import { Play } from '@lucide/vue'
import { aiInference, type AIState, type ModelDefinition } from '@/services/ai/AIInference'
import { fitFor, licenceBadge, modelRecord } from '@/services/ai/modelRecords'
import LoadableModel from './LoadableModel.vue'
import ModelSwitch from './ModelSwitch.vue'
import type { ModelLibrary } from './useModelLibrary'

const props = defineProps<{ task: ModelDefinition; ai: AIState; env: Env | null; library: ModelLibrary }>()

const ACCENTS: Record<ModelDefinition['category'], string> = { text: '#A855F7', vision: '#3B82F6', audio: '#22C55E', multimodal: '#F59E0B' }

const options = computed(() => [
  { id: props.task.defaultModel, name: props.task.defaultModel.split('/').pop(), size: props.task.defaultSize, license: props.task.defaultLicense },
  ...props.task.alternateModels,
])
const ids = computed(() => options.value.map((o) => o.id))
const selected = computed(() => props.ai.selectedModels[props.task.id] || props.task.defaultModel)
const chosen = computed(() => options.value.find((o) => o.id === selected.value))
// The service keys models by the pipeline's task, which isn't the catalog's id for some (VLA's is
// 'vision-language').
const key = computed(() => `${props.task.task}:${selected.value}`)
const info = computed(() => props.ai.loadedModels.get(key.value))
const startsWithApp = computed(() => props.ai.autoLoadModels.includes(key.value))

const licence = computed(() => {
  const name = chosen.value?.license ?? props.task.defaultLicense
  // Hugging Face gives these only to an account that has accepted their terms.
  const gated = /^(llama|gemma)/i.test(name)
  return {
    name,
    limit: gated ? 'gated' : licenceBadge(modelRecord(selected.value)?.licence),
    title: gated ? `${name} license — requires accepting the model terms on Hugging Face before download` : `License: ${name}`,
  }
})

const runningOn = computed(() => {
  const m = info.value
  if (m?.state !== 'ready') return undefined
  const failed = (m.fallbacks ?? []).map((f) => `${f.device === 'webgpu' ? 'GPU' : 'CPU'} ${typeof f.dtype === 'string' ? f.dtype : 'mixed'} (${f.kind})`)
  return `Running on the ${m.device === 'webgpu' ? 'GPU (WebGPU)' : 'CPU'}, ${m.precision || m.dtype || ''}${failed.length ? ` after ${failed.join(', ')} failed` : ''}.`
})

function select(id: string): void {
  aiInference.setSelectedModel(props.task.id, id)
  void aiInference.saveSettingsToStorage()
}

function toggleAutoLoad(): void {
  if (startsWithApp.value) aiInference.removeAutoLoadModel(props.task.task, selected.value)
  else aiInference.addAutoLoadModel(props.task.task, selected.value)
  void aiInference.saveSettingsToStorage()
}

async function load(): Promise<void> {
  try {
    await aiInference.loadModel(props.task.task, selected.value)
    void props.library.refresh()
  } catch (error) {
    // The card shows it too: the service keeps the error with the model.
    console.error(`Failed to load the model for ${props.task.id}:`, error)
  }
}

function unload(): void {
  aiInference.unloadModel(props.task.task, selected.value)
    .catch((error: unknown) => console.error(`Failed to unload the model for ${props.task.id}:`, error))
}
</script>

<template>
  <LoadableModel
    :name="task.name"
    :badge="task.category"
    :accent="ACCENTS[task.category]"
    :options="options.map((o) => ({ id: o.id, label: `${o.name} (${o.size})` }))"
    :selected="selected"
    :fixed="info?.state === 'loading'"
    :size="chosen?.size ?? ''"
    :licence="licence"
    :state="info?.state ?? 'idle'"
    :progress="info?.progress"
    :error="info?.error"
    :running-on="runningOn"
    :fit="env && fitFor(selected, env)"
    :downloaded="library.bytesOf(selected)"
    :uses="library.usesOf(ids)"
    @select="select"
    @load="load"
    @unload="unload"
  >
    <template #description>
      {{ task.description }}
    </template>
    <ModelSwitch
      class="auto-load"
      small
      :on="startsWithApp"
      :disabled="info?.state === 'loading'"
      @toggle="toggleAutoLoad"
    >
      <Play :size="12" />
      <span>Load on startup</span>
    </ModelSwitch>
  </LoadableModel>
</template>

<style scoped>
.auto-load {
  margin: var(--space-2) 0;
}
</style>
