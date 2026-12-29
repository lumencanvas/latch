<script setup lang="ts">
/** The categories that have something to show, with how much. */
import { computed } from 'vue'
import { categoryMeta } from '@/stores/nodes'
import { getCategoryIcon } from '@/utils/categoryIcons'

const props = defineProps<{
  /** The chosen one, or null for all. */
  selected: string | null
  counts: ReadonlyMap<string, number>
  /** How many there are in all: one can be in more than one category. */
  total: number
}>()
const emit = defineEmits<{ select: [category: string | null] }>()

/** The chosen one stays when a search leaves it empty: it's why nothing is listed. */
const categories = computed(() => Object.entries(categoryMeta).filter(([id]) => props.counts.get(id) || id === props.selected))
</script>

<template>
  <nav
    class="category-nav"
    aria-label="Categories"
  >
    <button
      type="button"
      class="cat-item"
      :class="{ active: selected === null }"
      :aria-pressed="selected === null"
      @click="emit('select', null)"
    >
      <span class="cat-icon"><span class="cat-dot" /></span>
      <span class="cat-label">All</span>
      <span class="cat-count">{{ total }}</span>
    </button>
    <button
      v-for="[id, meta] in categories"
      :key="id"
      type="button"
      class="cat-item"
      :class="{ active: selected === id }"
      :aria-pressed="selected === id"
      @click="emit('select', id)"
    >
      <span
        class="cat-icon"
        :style="{ color: meta.color }"
      >
        <component
          :is="getCategoryIcon(id)"
          :size="13"
        />
      </span>
      <span class="cat-label">{{ meta.label }}</span>
      <span class="cat-count">{{ counts.get(id) ?? 0 }}</span>
    </button>
  </nav>
</template>

<style scoped>
.category-nav {
  display: flex;
  flex-direction: column;
  gap: 1px;
  overflow-y: auto;
}

.cat-item {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: none;
  background: none;
  color: var(--color-neutral-600);
  font-family: var(--font-mono);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s;
}

.cat-item:hover {
  background: var(--color-neutral-100);
}

.cat-item.active {
  background: var(--color-neutral-200);
  color: var(--color-neutral-800);
  font-weight: var(--font-weight-bold);
}

.cat-item:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.cat-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 14px;
}

.cat-dot {
  width: 8px;
  height: 8px;
  background: var(--color-neutral-400);
}

.cat-label {
  flex: 1;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cat-count {
  color: var(--color-neutral-600);
  font-size: 10px;
}
</style>
