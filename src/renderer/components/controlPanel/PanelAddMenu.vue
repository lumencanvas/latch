<script setup lang="ts">
/**
 * Edit Layout's Add menu on the Control Panel: the tiles hidden from the panel, to show again, and
 * the controls of the flow's nodes, to put on the panel as tiles, without going back to the
 * editor's Properties panel. It stays open while things are added; Escape or a click outside
 * closes it.
 */
import { computed, nextTick, onUnmounted, ref } from 'vue'
import { Plus } from '@lucide/vue'

export interface AddMenuNode {
  nodeId: string
  label: string
  /** The node's controls; an exposed one isn't offered. */
  controls: Array<{ id: string; label: string; exposed: boolean }>
}

const props = defineProps<{
  hidden: Array<{ key: string; label: string }>
  nodes: AddMenuNode[]
}>()
const emit = defineEmits<{
  show: [key: string]
  expose: [nodeId: string, controlId: string, label: string]
}>()

const open = ref(false)
const filter = ref('')
const root = ref<HTMLElement | null>(null)
const button = ref<HTMLButtonElement | null>(null)
const search = ref<HTMLInputElement | null>(null)

const query = computed(() => filter.value.trim().toLowerCase())
const hiddenShown = computed(() =>
  props.hidden.filter((h) => !query.value || h.label.toLowerCase().includes(query.value)))
const nodesShown = computed(() => props.nodes
  .map((n) => ({
    ...n,
    controls: n.controls.filter((c) =>
      !c.exposed && (!query.value || `${n.label} ${c.label}`.toLowerCase().includes(query.value))),
  }))
  .filter((n) => n.controls.length > 0))

function onOutside(e: PointerEvent) {
  if (!root.value?.contains(e.target as Node)) close()
}

// On the document: an item added or shown leaves the list, and the focus with it.
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.stopPropagation()
  onEscape()
}

function close() {
  open.value = false
  document.removeEventListener('pointerdown', onOutside, true)
  document.removeEventListener('keydown', onKey, true)
}

function toggle() {
  if (open.value) {
    close()
    return
  }
  open.value = true
  filter.value = ''
  document.addEventListener('pointerdown', onOutside, true)
  document.addEventListener('keydown', onKey, true)
  void nextTick(() => search.value?.focus())
}

function onEscape() {
  close()
  button.value?.focus()
}

onUnmounted(close)
</script>

<template>
  <div
    ref="root"
    class="add-menu"
  >
    <button
      ref="button"
      type="button"
      class="add-btn"
      :aria-expanded="open"
      aria-haspopup="dialog"
      title="Show a hidden tile, or put a node's control on the panel"
      @click="toggle"
    >
      <Plus :size="16" />
      <span class="btn-text">Add</span>
    </button>
    <div
      v-if="open"
      class="add-popover"
      role="dialog"
      aria-label="Add to the panel"
    >
      <input
        ref="search"
        v-model="filter"
        class="add-search"
        type="search"
        placeholder="Filter"
        aria-label="Filter what can be added"
      >
      <section
        v-if="hiddenShown.length"
        aria-label="Hidden tiles"
      >
        <h3>Hidden tiles</h3>
        <button
          v-for="h in hiddenShown"
          :key="h.key"
          type="button"
          class="add-item"
          @click="emit('show', h.key)"
        >
          {{ h.label }}
        </button>
      </section>
      <section
        v-for="n in nodesShown"
        :key="n.nodeId"
        :aria-label="n.label"
      >
        <h3>{{ n.label }}</h3>
        <button
          v-for="c in n.controls"
          :key="c.id"
          type="button"
          class="add-item"
          :title="`Put ${n.label}'s ${c.label} on the panel`"
          @click="emit('expose', n.nodeId, c.id, c.label)"
        >
          {{ c.label }}
        </button>
      </section>
      <p
        v-if="!hiddenShown.length && !nodesShown.length"
        class="add-empty"
      >
        {{ query ? 'Nothing matches' : 'Everything is on the panel' }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.add-menu {
  position: relative;
}

.add-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  white-space: nowrap;
  border: 1px solid #3b82f6;
  background: #1a1a1a;
  color: #93c5fd;
  cursor: pointer;
}

.add-btn:hover,
.add-btn[aria-expanded='true'] {
  background: rgba(59, 130, 246, 0.15);
}

.add-btn:focus-visible,
.add-item:focus-visible,
.add-search:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

.add-popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 50;
  width: min(300px, calc(100vw - 24px));
  max-height: min(60vh, 480px);
  overflow-y: auto;
  padding: 8px;
  background: #141414;
  border: 1px solid #333;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
}

.add-search {
  width: 100%;
  box-sizing: border-box;
  margin-bottom: 6px;
  padding: 5px 8px;
  font-size: 12px;
  color: #e5e5e5;
  background: #0a0a0a;
  border: 1px solid #333;
}

section + section {
  margin-top: 6px;
}

h3 {
  margin: 6px 0 2px;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
}

.add-item {
  display: block;
  width: 100%;
  padding: 6px 8px;
  text-align: left;
  font-size: 12px;
  color: #d4d4d4;
  background: none;
  border: 0;
  cursor: pointer;
}

.add-item:hover {
  background: #1f1f1f;
  color: #fff;
}

.add-empty {
  margin: 8px 4px;
  font-size: 12px;
  color: #666;
}
</style>
