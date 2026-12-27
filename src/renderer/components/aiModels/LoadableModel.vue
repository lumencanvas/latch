<script setup lang="ts">
/**
 * A card for a model a person picks and loads: its size and licence, whether it runs here, whether
 * it's downloaded and used, and Load or Unload. What loads it is the parent's (TaskModel, ChatModels).
 */
import { Download, HardDrive, Trash2, Zap } from '@lucide/vue'
import type { FitResult } from '@hackbuild/models'
import type { ModelLoadState } from '@/services/ai/AIInference'
import { formatBytes, type ModelUse } from '@/services/ai/modelInventory'
import ModelCard from './ModelCard.vue'
import UsedIn from './UsedIn.vue'

withDefaults(defineProps<{
  name: string
  badge: string
  accent: string
  /** The models to pick from. */
  options: ReadonlyArray<{ id: string; label: string }>
  selected: string
  /** The picker can't be used now. */
  fixed?: boolean
  size: string
  /** `limit`: what it asks or forbids, in a word or two. */
  licence?: { name: string; limit: string | null; title: string }
  state: ModelLoadState
  /** 0 to 100. */
  progress?: number
  error?: string
  /** Where it runs, once loaded. */
  runningOn?: string
  /** Before that: would it run here? */
  fit?: FitResult | null
  downloaded: number
  uses: readonly ModelUse[]
  /** It can't be loaded on this device. */
  unavailable?: boolean
}>(), { licence: undefined, progress: 0, error: undefined, runningOn: undefined, fit: null })

const emit = defineEmits<{ select: [id: string]; load: []; unload: [] }>()
defineSlots<{ description(): unknown; default(): unknown }>()

/** ai-env writes it all in small letters. */
const inUnits = (text: string) => text.replace(/\b(mb|gb)\b/g, (u) => u.toUpperCase()).replace(/\bwebgpu\b/g, 'WebGPU').replace(/\bwasm\b/g, 'WASM')
</script>

<template>
  <ModelCard
    :name="name"
    :badge="badge"
    :accent="accent"
    :state="state"
  >
    <template #description>
      <slot name="description" />
    </template>

    <div class="model-selector">
      <select
        :value="selected"
        :disabled="fixed"
        class="model-select"
        :aria-label="`Model for ${name}`"
        @change="emit('select', ($event.target as HTMLSelectElement).value)"
      >
        <option
          v-for="o in options"
          :key="o.id"
          :value="o.id"
        >
          {{ o.label }}
        </option>
      </select>
      <span class="selected-size">{{ size }}</span>
      <span
        v-if="licence"
        class="model-license"
        :class="{ 'is-gated': licence.limit }"
        :title="licence.title"
      >{{ licence.name }}{{ licence.limit ? ` · ${licence.limit}` : '' }}</span>
    </div>

    <div
      v-if="runningOn"
      class="model-fit"
    >
      <Zap :size="12" /> {{ runningOn }}
    </div>
    <div
      v-else-if="fit"
      class="model-fit"
      :class="{ 'is-bad': !fit.ok }"
    >
      <strong>{{ fit.fit }}</strong> · {{ inUnits(fit.reason) }}
    </div>

    <div
      v-if="downloaded || uses.length"
      class="model-meta-line"
    >
      <span v-if="downloaded"><HardDrive :size="11" /> downloaded, {{ formatBytes(downloaded) }}</span>
      <UsedIn
        v-if="uses.length"
        :uses="uses"
      />
    </div>

    <slot />

    <div
      v-if="state === 'loading'"
      class="progress-container"
    >
      <div class="progress-bar">
        <div
          class="progress-fill"
          :style="{ width: `${progress}%` }"
        />
      </div>
      <span class="progress-text">{{ Math.round(progress) }}%</span>
    </div>
    <div
      v-if="state === 'error'"
      class="error-message"
    >
      {{ error }}
    </div>

    <template #actions>
      <button
        v-if="state !== 'ready'"
        class="btn btn-primary btn-sm"
        :disabled="unavailable || state === 'loading'"
        @click="emit('load')"
      >
        <Download :size="14" />
        <span>{{ state === 'loading' ? 'Loading...' : 'Load' }}</span>
      </button>
      <button
        v-else
        class="btn btn-secondary btn-sm"
        @click="emit('unload')"
      >
        <Trash2 :size="14" />
        <span>Unload</span>
      </button>
    </template>
  </ModelCard>
</template>

<style scoped>
.model-selector {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

.model-select {
  flex: 1;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-size: var(--font-size-xs);
  font-family: var(--font-mono);
  color: var(--color-neutral-700);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  cursor: pointer;
}

.model-select:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.selected-size {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-600);
  white-space: nowrap;
}

.model-license {
  font-size: var(--font-size-xs);
  font-family: var(--font-mono);
  color: var(--color-neutral-500);
  white-space: nowrap;
  padding: 0 var(--space-1);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
}

.model-license.is-gated {
  color: var(--color-warning);
  border-color: var(--color-warning);
}

.model-fit {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
  font-size: 11px;
  color: var(--color-neutral-600);
}

.model-fit strong {
  text-transform: uppercase;
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--color-success-700);
}

.model-fit.is-bad strong {
  color: var(--color-error);
}

.model-meta-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-top: var(--space-1);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.model-meta-line span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.progress-container {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.progress-bar {
  flex: 1;
  height: 6px;
  background: var(--color-neutral-200);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #A855F7 0%, #7C3AED 100%);
  transition: width 0.3s ease;
}

.progress-text {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: #A855F7;
  min-width: 36px;
  text-align: right;
}

.error-message {
  margin-top: var(--space-2);
  padding: var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-error);
  background: rgba(239, 68, 68, 0.1);
  border-radius: var(--radius-xs);
}

.btn {
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-size-xs);
  border: none;
  border-radius: var(--radius-xs);
}

.btn-primary {
  background: linear-gradient(135deg, #A855F7 0%, #7C3AED 100%);
  color: white;
}

.btn-primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #9333EA 0%, #6D28D9 100%);
}

.btn-secondary {
  background: var(--color-neutral-200);
  color: var(--color-neutral-700);
}

.btn-secondary:hover {
  background: var(--color-neutral-300);
}
</style>
