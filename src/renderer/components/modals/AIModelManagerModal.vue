<script setup lang="ts">
/** The Local AI Models dialog. What's in it is `components/aiModels/`, fetched when it first opens. */
import { computed, defineAsyncComponent } from 'vue'
import { Brain } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import { aiInference } from '@/services/ai/AIInference'
import { webLLMService } from '@/services/ai/WebLLMService'
import { useServiceState } from '@/composables/useServiceState'
import DialogFrame from './DialogFrame.vue'

const ModelManager = defineAsyncComponent(() => import('@/components/aiModels/ModelManager.vue'))

const ui = useUIStore()

const tasksLoaded = useServiceState(aiInference, () => [...aiInference.getState().loadedModels.values()].filter((m) => m.state === 'ready').length)
const chatLoaded = useServiceState(webLLMService, () => webLLMService.loadedModels().length)
const loaded = computed(() => tasksLoaded.value + chatLoaded.value)
</script>

<template>
  <DialogFrame
    :open="ui.aiModelManagerOpen"
    title="Local AI models"
    :icon="Brain"
    :width="750"
    close-label="Close the AI models"
    bare
    @close="ui.closeAIModelManager()"
  >
    <template #tools>
      <span class="count">{{ loaded }} loaded</span>
    </template>
    <ModelManager />
    <template #actions>
      <p class="hint">
        Models from the <a
          href="https://huggingface.co/models?library=transformers.js"
          target="_blank"
          rel="noopener"
        >Hugging Face Hub</a>
      </p>
      <button
        type="button"
        class="btn btn-ghost"
        @click="ui.closeAIModelManager()"
      >
        Close
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
.count,
.hint {
  color: var(--color-neutral-500);
  font-size: var(--font-size-xs);
}

.hint {
  margin: auto auto auto 0;
}
</style>
