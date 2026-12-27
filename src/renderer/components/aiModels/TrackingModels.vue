<script setup lang="ts">
/** MediaPipe's models, which load inside their own nodes: here they're only listed. */
import { computed } from 'vue'
import type { AIState } from '@/services/ai/AIInference'
import { mediaPipeService } from '@/services/ai/MediaPipeService'
import type { MEDIAPIPE_MODELS } from '@/services/ai/modelInventory'
import ModelCard from './ModelCard.vue'
import UsedIn from './UsedIn.vue'
import type { ModelLibrary } from './useModelLibrary'

const props = defineProps<{ models: typeof MEDIAPIPE_MODELS; ai: AIState; library: ModelLibrary }>()

const rows = computed(() => {
  void props.ai // MediaPipe doesn't say when it has loaded one: look again when the AI service does
  return props.models.map((m) => ({ ...m, loaded: mediaPipeService.isLoaded(m.task), uses: props.library.usesOf([m.id]) }))
})
</script>

<template>
  <ModelCard
    name="MediaPipe tracking"
    badge="vision · audio"
    accent="#3B82F6"
  >
    <template #description>
      Hands, face, pose, objects, segmentation, gestures and sound classes. Each MediaPipe
      node loads its own small model when it first runs, on the GPU. Apache-2.0.
    </template>
    <ul>
      <li
        v-for="m in rows"
        :key="m.id"
        :class="{ loaded: m.loaded }"
      >
        <span
          class="dot"
          :title="m.loaded ? 'Loaded' : 'Not loaded'"
        />
        <span class="name">{{ m.name }}</span>
        <span class="size">{{ m.size }}</span>
        <UsedIn
          v-if="m.uses.length"
          class="used"
          :uses="m.uses"
        />
      </li>
    </ul>
  </ModelCard>
</template>

<style scoped>
ul {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  font-size: var(--font-size-xs);
}

li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 3px 0;
  border-top: 1px solid var(--color-neutral-100);
}

.dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--color-neutral-300);
}

.loaded .dot {
  background: var(--color-success);
}

.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-neutral-700);
}

.size {
  font-family: var(--font-mono);
  color: var(--color-neutral-500);
}

.used {
  color: var(--color-neutral-500);
  white-space: nowrap;
}
</style>
