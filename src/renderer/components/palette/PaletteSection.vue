<script setup lang="ts">
/** One category of the palette: its heading, which opens and closes it, and in the slot what it lists. */
import { ChevronDown, ChevronRight } from '@lucide/vue'
import { getCategoryIcon } from '@/utils/categoryIcons'

defineProps<{
  id: string
  label: string
  color: string
  count: number
  open: boolean
}>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <div class="category-section">
    <div
      class="category-header-row"
      :class="{ 'is-ai': id === 'ai' }"
    >
      <button
        type="button"
        class="category-header"
        :aria-expanded="open"
        @click="emit('toggle')"
      >
        <span class="category-expand">
          <component
            :is="open ? ChevronDown : ChevronRight"
            :size="14"
          />
        </span>
        <span
          class="category-icon"
          :class="{ 'ai-icon': id === 'ai' }"
          :style="id === 'ai' ? undefined : { color }"
        >
          <component
            :is="getCategoryIcon(id)"
            :size="12"
          />
        </span>
        <span class="category-name">{{ label }}</span>
        <span class="category-count">{{ count }}</span>
      </button>
      <slot name="action" />
    </div>
    <div
      v-if="open"
      class="category-nodes"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.category-section {
  border-bottom: 1px solid var(--color-neutral-100);
}

.category-header-row {
  display: flex;
  align-items: center;
  background: var(--color-neutral-50);
}

.category-header-row.is-ai {
  background: linear-gradient(90deg, var(--color-neutral-50) 0%, rgba(168, 85, 247, 0.08) 100%);
}

.category-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: 1;
  padding: var(--space-2) var(--space-3);
  background: transparent;
  border: none;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.category-header:hover {
  background: var(--color-neutral-100);
}

.category-expand {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-neutral-400);
}

.category-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 3px;
  flex-shrink: 0;
}

.ai-icon {
  background: #A855F7;
  color: white;
}

.category-name {
  flex: 1;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-700);
  text-align: left;
}

.category-count {
  font-size: 10px;
  color: var(--color-neutral-600); /* WCAG AA: neutral-400 was ~2.3:1 on the neutral-200 pill */
  background: var(--color-neutral-200);
  padding: 1px 6px;
  border-radius: 10px;
}

.category-nodes {
  padding: var(--space-1) var(--space-2);
  background: var(--color-neutral-0);
}
</style>
