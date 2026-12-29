<script setup lang="ts">
/** A card in the list: what a kind of model is called and does, and how loading it goes. */
import { AlertCircle, CheckCircle2, Loader } from '@lucide/vue'
import type { ModelLoadState } from '@/services/ai/AIInference'

defineProps<{ name: string; badge: string; accent: string; state?: ModelLoadState }>()
defineSlots<{ description(): unknown; default(): unknown; actions?(): unknown }>()
</script>

<template>
  <div
    class="model-card"
    :class="{ 'is-loaded': state === 'ready', 'is-loading': state === 'loading', 'is-error': state === 'error' }"
  >
    <div class="model-info">
      <div class="model-header">
        <h3 class="model-name">
          {{ name }}
        </h3>
        <span
          class="category-badge"
          :style="{ background: accent }"
        >{{ badge }}</span>
        <CheckCircle2
          v-if="state === 'ready'"
          :size="16"
          class="status-icon ready"
        />
        <Loader
          v-else-if="state === 'loading'"
          :size="16"
          class="status-icon loading"
        />
        <AlertCircle
          v-else-if="state === 'error'"
          :size="16"
          class="status-icon error"
        />
      </div>
      <p class="model-description">
        <slot name="description" />
      </p>
      <slot />
    </div>
    <div class="model-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.model-card {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-4);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
  transition: all var(--transition-fast);
}

.model-card:hover {
  border-color: var(--color-neutral-300);
}

.model-card.is-loaded {
  background: linear-gradient(135deg, rgba(34, 197, 94, 0.05) 0%, rgba(34, 197, 94, 0.1) 100%);
  border-color: #86efac;
}

.model-card.is-loading {
  background: linear-gradient(135deg, rgba(168, 85, 247, 0.05) 0%, rgba(168, 85, 247, 0.1) 100%);
  border-color: #C4B5FD;
}

.model-card.is-error {
  background: linear-gradient(135deg, rgba(239, 68, 68, 0.05) 0%, rgba(239, 68, 68, 0.1) 100%);
  border-color: #fca5a5;
}

.model-info {
  flex: 1;
  min-width: 0;
}

.model-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-1);
}

.model-name {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-800);
}

.category-badge {
  font-size: 9px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: white;
  padding: 1px 6px;
  border-radius: 2px;
}

.status-icon {
  flex-shrink: 0;
}

.status-icon.ready {
  color: #22C55E;
}

.status-icon.loading {
  color: #A855F7;
  animation: spin 1s linear infinite;
}

.status-icon.error {
  color: var(--color-error);
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.model-description {
  margin: 0 0 var(--space-2) 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.model-actions {
  flex-shrink: 0;
}
</style>
