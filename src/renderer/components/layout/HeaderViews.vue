<script setup lang="ts">
/** The header's switch between the editor and the Control Panel. */
import { useRoute, useRouter } from 'vue-router'
import { Code2, Sliders } from '@lucide/vue'

const route = useRoute()
const router = useRouter()
const VIEWS = [
  { name: 'editor', label: 'Editor', title: 'Editor', icon: Code2 },
  { name: 'controls', label: 'Controls', title: 'Control Panel', icon: Sliders },
] as const
</script>

<template>
  <nav
    class="views"
    aria-label="Views"
  >
    <button
      v-for="view in VIEWS"
      :key="view.name"
      type="button"
      class="btn btn-sm view"
      :class="{ active: route.name === view.name }"
      :aria-current="route.name === view.name ? 'page' : undefined"
      :title="view.title"
      :aria-label="view.title"
      @click="router.push({ name: view.name })"
    >
      <component :is="view.icon" />
      <span class="view-label">{{ view.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
.views {
  display: flex;
  gap: var(--space-1);
  padding: var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-900);
}

.view {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  border: none;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-neutral-400);
  font-size: var(--font-size-xs);
  cursor: pointer;
  transition: all 0.15s ease;
}

.view:hover {
  background: var(--color-neutral-700);
  color: var(--color-neutral-200);
}

.view.active {
  background: var(--color-primary-500);
  color: var(--color-neutral-0);
}

.view svg {
  width: 14px;
  height: 14px;
}

/* Labels need about 1350px of the header; measured in the desktop app, which overflowed by 6px at 1344. */
@container app-header (max-width: 1360px) {
  .view-label {
    display: none;
  }
}
</style>
