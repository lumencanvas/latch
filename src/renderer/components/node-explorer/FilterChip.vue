<script setup lang="ts">
/** A chip that narrows a list. A tick marks the ones that are on, so it isn't by colour alone (WCAG 1.4.1). */
defineProps<{ on: boolean; count?: number }>()
</script>

<template>
  <button
    type="button"
    class="chip"
    :class="{ on }"
    :aria-pressed="on"
  >
    <span
      v-if="on"
      aria-hidden="true"
    >✓</span>
    <slot />
    <span
      v-if="count !== undefined"
      class="count"
    >{{ count }}</span>
  </button>
</template>

<style scoped>
.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 24px; /* WCAG 2.5.8 target size */
  padding: 4px var(--space-2);
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-50);
  color: var(--color-neutral-600);
  font-family: var(--font-mono);
  font-size: 10px;
  cursor: pointer;
  transition: background 0.1s, border-color 0.1s, color 0.1s;
}

.chip:hover {
  border-color: var(--color-primary-400);
  color: var(--color-neutral-800);
}

.chip.on {
  border-color: var(--color-primary-700);
  background: var(--color-primary-700);
  color: #fff;
}

.count {
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}
</style>
