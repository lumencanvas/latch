<script setup lang="ts">
/** Something the palette adds: pressed to drag it onto the canvas, or tapped. The slot is its picture, for one that has more than a colour. */
import { Star } from '@lucide/vue'

defineProps<{
  name: string
  about: string
  color: string
  /** One of its section's essentials. */
  essential?: boolean
}>()
const emit = defineEmits<{ press: [e: PointerEvent]; add: [] }>()
</script>

<template>
  <button
    type="button"
    class="node-item"
    :class="{ 'node-item--essential': essential }"
    :style="essential ? { '--essential-color': color } : undefined"
    :aria-label="`Add ${name} node${essential ? ' (essential)' : ''}`"
    title="Drag onto the canvas, or tap to add"
    @pointerdown="emit('press', $event)"
    @dragstart.prevent
    @click="emit('add')"
  >
    <slot>
      <span
        class="node-item-color"
        :style="{ background: color }"
      />
    </slot>
    <span class="node-item-info">
      <span class="node-item-name">
        {{ name }}
        <Star
          v-if="essential"
          class="node-item-star"
          :size="11"
          aria-hidden="true"
        />
      </span>
      <span class="node-item-desc">{{ about }}</span>
    </span>
  </button>
</template>

<style scoped>
.node-item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  font-family: inherit;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  text-align: left;
  background: transparent;
  cursor: grab;
  border-radius: var(--radius-xs);
  transition: all var(--transition-fast);
  border: 1px solid transparent;
  margin: 2px 0;
}

.node-item:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.node-item:hover {
  background: var(--color-neutral-50);
  border-color: var(--color-neutral-200);
}

.node-item:active {
  cursor: grabbing;
  background: var(--color-neutral-100);
}

/* A section's essentials: listed first, tinted with the category colour and starred (the star keeps
   them apart without relying on colour). A gap closes the group off from the rest. */
.node-item--essential {
  background: color-mix(in srgb, var(--essential-color) 10%, transparent);
  border-color: color-mix(in srgb, var(--essential-color) 35%, transparent);
}

.node-item--essential:hover {
  background: color-mix(in srgb, var(--essential-color) 16%, transparent);
  border-color: color-mix(in srgb, var(--essential-color) 55%, transparent);
}

.node-item--essential + .node-item:not(.node-item--essential) {
  margin-top: var(--space-2);
}

.node-item--essential .node-item-name {
  font-weight: var(--font-weight-semibold);
}

.node-item-star {
  display: inline-block;
  vertical-align: -1px;
  margin-left: 2px;
  color: var(--essential-color);
  fill: currentColor;
}

.node-item-color {
  width: 3px;
  height: 100%;
  min-height: 32px;
  border-radius: 1px;
  flex-shrink: 0;
}

.node-item-info {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.node-item-name {
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-800);
}

.node-item-desc {
  font-size: 10px;
  color: var(--color-neutral-500);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
