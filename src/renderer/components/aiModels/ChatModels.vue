<script setup lang="ts">
/**
 * The chat models that stream on the GPU (WebLLM). Several can be loaded at once: an LLM (Streaming)
 * node uses the one it names.
 */
import { computed, ref } from 'vue'
import type { Env } from '@hackbuild/ai-env'
import { X } from '@lucide/vue'
import { DEFAULT_WEBLLM_MODEL, WEBLLM_MODELS } from '@/registry/ai/llm/node'
import { webLLMService } from '@/services/ai/WebLLMService'
import { fitFor, licenceBadge, modelRecord } from '@/services/ai/modelRecords'
import { useServiceState } from '@/composables/useServiceState'
import LoadableModel from './LoadableModel.vue'
import type { ModelLibrary } from './useModelLibrary'

defineProps<{ gpu: boolean; env: Env | null; library: ModelLibrary }>()

const IDS = WEBLLM_MODELS.map((m) => m.id)
const OPTIONS = WEBLLM_MODELS.map((m) => ({ id: m.id, label: `${m.name} (${m.size})` }))

const selected = ref(DEFAULT_WEBLLM_MODEL)
const chat = useServiceState(webLLMService, () => ({ loaded: webLLMService.loadedModels(), loads: new Map(webLLMService.listLoadStates()) }))
const load = computed(() => chat.value.loads.get(selected.value))
const state = computed(() => {
  if (chat.value.loaded.includes(selected.value)) return 'ready'
  return load.value?.status === 'loading' || load.value?.status === 'error' ? load.value.status : 'idle'
})
const licence = computed(() => {
  const name = modelRecord(selected.value)?.licence
  return name ? { name, limit: licenceBadge(name), title: `License: ${name}` } : undefined
})
const model = (id: string) => WEBLLM_MODELS.find((m) => m.id === id)
</script>

<template>
  <LoadableModel
    name="Chat LLM (Streaming)"
    badge="webgpu"
    accent="#A855F7"
    :options="OPTIONS"
    :selected="selected"
    :fixed="!gpu"
    :size="model(selected)?.size ?? ''"
    :licence="licence"
    :state="state"
    :progress="(load?.progress ?? 0) * 100"
    :error="load?.error"
    :fit="env && fitFor(selected, env)"
    :downloaded="library.bytesOf(selected)"
    :uses="library.usesOf(IDS)"
    :unavailable="!gpu"
    @select="selected = $event"
    @load="webLLMService.preload(selected)"
    @unload="webLLMService.unload(selected)"
  >
    <template #description>
      Full chat models that stream token-by-token on your GPU (MLC / WebLLM).
      Load one or more; an <strong>LLM (Streaming)</strong> node uses whichever
      you pick. Each model uses GPU memory, so large ones add up.
    </template>

    <div
      v-if="chat.loaded.length"
      class="loaded"
    >
      <span
        v-for="id in chat.loaded"
        :key="id"
        class="loaded-chip"
        :title="id"
      >
        {{ model(id)?.name ?? id }}
        <button
          title="Unload"
          :aria-label="`Unload ${model(id)?.name ?? id}`"
          @click="webLLMService.unload(id)"
        >
          <X :size="11" />
        </button>
      </span>
    </div>
    <div
      v-if="!gpu"
      class="needs-gpu"
    >
      Requires WebGPU (Chrome/Edge desktop, or a WebGPU-capable browser).
    </div>
  </LoadableModel>
</template>

<style scoped>
.loaded {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin-top: var(--space-2);
}

.loaded-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px 2px var(--space-1);
  font-size: var(--font-size-xs);
  font-family: var(--font-mono);
  white-space: nowrap;
  color: var(--color-success);
  background: var(--color-neutral-0);
  border: 1px solid color-mix(in srgb, var(--color-success) 50%, var(--color-neutral-200));
  border-radius: var(--radius-xs);
}

.loaded-chip button {
  display: inline-flex;
  align-items: center;
  padding: 1px;
  color: var(--color-neutral-500);
  background: none;
  border: 0;
  cursor: pointer;
}

.loaded-chip button:hover {
  color: var(--color-error);
}

.needs-gpu {
  margin-top: var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}
</style>
