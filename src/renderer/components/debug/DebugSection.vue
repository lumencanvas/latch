<script setup lang="ts">
/** A part of the Debug panel under its title, with a mark before it (`icon`) and what it offers after (`actions`). */
import { Trash2 } from '@lucide/vue'

defineProps<{
  title: string
  /** What its Clear button says it clears; without it there's no button. */
  clears?: string
}>()
const emit = defineEmits<{ clear: [] }>()
</script>

<template>
  <section
    class="section"
    :aria-label="title"
  >
    <div class="section-header">
      <slot name="icon" />
      <span class="section-title">{{ title }}</span>
      <slot name="actions" />
      <button
        v-if="clears"
        type="button"
        class="clear-btn"
        :title="clears"
        :aria-label="clears"
        @click="emit('clear')"
      >
        <Trash2 :size="10" />
      </button>
    </div>
    <slot />
  </section>
</template>

<style scoped>
.section {
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--color-neutral-100);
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

.clear-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  background: var(--color-neutral-200);
  border: none;
  border-radius: var(--radius-xs);
  color: var(--color-neutral-500);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.clear-btn:hover {
  background: var(--color-neutral-300);
  color: var(--color-neutral-700);
}

.clear-btn:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 1px;
}
</style>
