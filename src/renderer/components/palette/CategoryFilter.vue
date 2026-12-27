<script setup lang="ts">
/** The palette's choice of one category, or all. A search starts in all of them, and it says so. */
import { computed, onMounted, onUnmounted, ref, useId } from 'vue'
import { ChevronDown } from '@lucide/vue'
import { categoryMeta, useNodesStore } from '@/stores/nodes'

const props = defineProps<{ counts: Record<string, number>; searching: boolean }>()

const nodes = useNodesStore()
const root = ref<HTMLElement | null>(null)
const open = ref(false)
const id = useId()

const options = computed(() => [
  { id: null, label: 'All Categories', color: undefined, count: nodes.definitions.size },
  ...Object.entries(categoryMeta).map(([key, meta]) => ({ id: key, label: meta.label, color: meta.color, count: props.counts[key] ?? 0 })),
])
const chosen = computed(() => options.value.find((o) => o.id === nodes.shownCategory) ?? options.value[0])

function choose(category: string | null): void {
  nodes.setCategoryFilter(category)
  open.value = false
}

function onClickAnywhere(event: MouseEvent): void {
  if (!root.value?.contains(event.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('click', onClickAnywhere))
onUnmounted(() => document.removeEventListener('click', onClickAnywhere))
</script>

<template>
  <div class="filter-wrapper">
    <span
      :id="`${id}-label`"
      class="filter-label"
    >Filter by category</span>
    <div
      ref="root"
      class="custom-select"
      @keydown.escape="open = false"
    >
      <button
        type="button"
        class="select-display"
        aria-haspopup="listbox"
        :aria-expanded="open"
        :aria-labelledby="`${id}-label ${id}-chosen`"
        @click="open = !open"
      >
        <span
          v-if="chosen.color"
          class="option-color"
          :style="{ background: chosen.color }"
        />
        <span
          :id="`${id}-chosen`"
          class="select-text"
        >{{ searching ? `Searching ${chosen.id ? chosen.label : 'all categories'}` : `${chosen.label} (${chosen.count})` }}</span>
        <ChevronDown
          :size="14"
          class="select-arrow"
        />
      </button>
      <div
        v-if="open"
        class="select-options"
        role="listbox"
        aria-label="Filter by category"
      >
        <button
          v-for="o in options"
          :key="o.id ?? ''"
          type="button"
          class="select-option"
          role="option"
          :aria-selected="o.id === chosen.id"
          :class="{ active: o.id === chosen.id }"
          @click="choose(o.id)"
        >
          <span
            class="option-color"
            :class="{ 'all-color': !o.color }"
            :style="{ background: o.color }"
          />
          <span>{{ o.label }} ({{ o.count }})</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.filter-wrapper {
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-neutral-100);
}

.filter-label {
  display: block;
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
  margin-bottom: var(--space-2);
}

.custom-select {
  position: relative;
  cursor: pointer;
}

.select-display {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  color: inherit;
  text-align: left;
  cursor: pointer;
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
  transition: all var(--transition-fast);
}

.select-display:hover {
  border-color: var(--color-neutral-300);
  background: var(--color-neutral-0);
}

.select-display:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.select-text {
  flex: 1;
  color: var(--color-neutral-700);
}

.select-arrow {
  color: var(--color-neutral-400);
  flex-shrink: 0;
}

.select-options {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  margin-top: 2px;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  z-index: 100;
  max-height: 240px;
  overflow-y: auto;
}

.select-option {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2) var(--space-3);
  font-family: inherit;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  text-align: left;
  background: transparent;
  border: none;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.select-option:hover {
  background: var(--color-neutral-100);
}

.select-option:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.select-option.active {
  background: var(--color-primary-50);
  color: var(--color-primary-700);
}

.option-color {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.option-color.all-color {
  background: linear-gradient(135deg, #EF4444 0%, #F59E0B 25%, #10B981 50%, #3B82F6 75%, #8B5CF6 100%);
}
</style>
