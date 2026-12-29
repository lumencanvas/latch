<script setup lang="ts">
/** What's still loading, and how far it is: AI models, and what nodes fetch for themselves. */
import { computed, onUnmounted, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Loader2 } from '@lucide/vue'
import { useLoading } from '@/composables/useLoading'
import { useUIStore } from '@/stores/ui'
import { plural } from '@/utils/plural'

const ui = useUIStore()
const loading = useLoading()
const open = ref(false)

const overall = computed(() => {
  const known = loading.value.map((i) => i.progress).filter((p) => p !== null)
  return known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null
})

/** Not for what's there in a moment. */
const shown = ref(false)
let wait: ReturnType<typeof setTimeout> | undefined
watch(() => loading.value.length > 0, (any) => {
  clearTimeout(wait)
  if (any) wait = setTimeout(() => { shown.value = true }, 400)
  else shown.value = false
}, { immediate: true })
onUnmounted(() => clearTimeout(wait))
</script>

<template>
  <div
    v-if="shown"
    class="pill"
  >
    <button
      type="button"
      class="pill-head"
      :aria-expanded="open"
      @click="open = !open"
    >
      <Loader2
        :size="14"
        class="spin"
      />
      <span>Loading {{ loading.length }}{{ overall === null ? '' : ` · ${overall}%` }}</span>
      <component
        :is="open ? ChevronUp : ChevronDown"
        :size="14"
      />
    </button>
    <ul
      v-if="open"
      class="pill-list"
    >
      <li
        v-for="item in loading"
        :key="item.key"
      >
        <button
          type="button"
          class="pill-item"
          :disabled="!item.nodeIds.length"
          :title="item.nodeIds.length ? 'Show the node' : undefined"
          @click="ui.requestFocusNode(item.nodeIds[0])"
        >
          <span class="item-label">{{ item.label }}</span>
          <span class="item-detail">{{ item.detail }}<template v-if="item.nodeIds.length > 1"> · {{ plural(item.nodeIds.length, 'node') }}</template></span>
          <span
            v-if="item.progress !== null"
            class="item-bar"
          ><span :style="{ width: `${item.progress}%` }" /></span>
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.pill {
  min-width: 200px;
  border-radius: var(--radius-xs);
}

.pill-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-1) var(--space-3);
  border: none;
  background: transparent;
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  color: var(--color-neutral-800);
  cursor: pointer;
}

.pill-head span {
  flex: 1;
  text-align: left;
}

.pill-list {
  list-style: none;
  margin: 0;
  padding: 0 0 var(--space-1);
  border-top: 1px solid var(--color-neutral-200);
  max-height: 260px;
  overflow-y: auto;
}

.pill-item {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px var(--space-2);
  width: 100%;
  padding: var(--space-1) var(--space-3);
  border: none;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.pill-item:hover:not(:disabled) {
  background: var(--color-neutral-100);
}

.pill-item:disabled {
  cursor: default;
}

.item-label {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  color: var(--color-neutral-800);
}

.item-detail {
  font-size: 10px;
  color: var(--color-neutral-500);
}

.item-bar {
  grid-column: 1 / -1;
  height: 3px;
  background: var(--color-neutral-200);
}

.item-bar span {
  display: block;
  height: 100%;
  background: var(--color-primary-500);
  transition: width 0.3s;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
}
</style>
