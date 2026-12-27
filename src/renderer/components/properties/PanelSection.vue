<script setup lang="ts">
/** A part of the Properties panel, under its title. */
defineProps<{ title: string }>()
</script>

<template>
  <section class="panel-section">
    <div class="section-header">
      {{ title }}
    </div>
    <slot />
  </section>
</template>

<style scoped>
.panel-section {
  border-bottom: 1px solid var(--color-neutral-100);
}

.section-header {
  padding: var(--space-2) var(--space-4);
  background: var(--color-neutral-50);
  border-bottom: 1px solid var(--color-neutral-100);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
}
</style>
