<script setup lang="ts">
/** An example flow being placed: its outline under the pointer, and what to do with it. */
import type { SnippetOutline } from '@/composables/useSnippetPlacement'

defineProps<{ name: string; outline: SnippetOutline | null; pointer: { x: number; y: number } | null }>()
</script>

<template>
  <Teleport to="body">
    <div
      v-if="outline && pointer"
      class="snippet-ghost"
      :style="{ left: `${pointer.x}px`, top: `${pointer.y}px` }"
      aria-hidden="true"
    >
      <svg
        class="snippet-ghost-wires"
        overflow="visible"
      >
        <line
          v-for="(l, i) in outline.lines"
          :key="i"
          :x1="l.x1"
          :y1="l.y1"
          :x2="l.x2"
          :y2="l.y2"
        />
      </svg>
      <div
        v-for="(r, i) in outline.rects"
        :key="i"
        class="snippet-ghost-node"
        :style="{ left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, borderColor: r.color }"
      />
    </div>
  </Teleport>
  <div
    class="snippet-ghost-label"
    role="status"
  >
    Click to place <strong>{{ name }}</strong> · Esc to cancel
  </div>
</template>

<style scoped>
.snippet-ghost {
  position: fixed;
  z-index: 3000;
  pointer-events: none;
}

.snippet-ghost-node {
  position: absolute;
  border: 2px dashed var(--color-neutral-500);
  background: color-mix(in srgb, var(--color-neutral-0) 55%, transparent);
  border-radius: var(--radius-xs);
}

.snippet-ghost-wires {
  position: absolute;
  left: 0;
  top: 0;
  width: 1px;
  height: 1px;
  overflow: visible;
}

.snippet-ghost-wires line {
  stroke: var(--color-neutral-500);
  stroke-width: 1.5;
  stroke-dasharray: 4 3;
}

.snippet-ghost-label {
  position: absolute;
  top: var(--space-3);
  left: 50%;
  transform: translateX(-50%);
  z-index: 20;
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-800);
  color: var(--color-neutral-0);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  pointer-events: none;
}
</style>

<style>
/* Crosshair everywhere while the outline follows the pointer. */
body.latch-placing-snippet,
body.latch-placing-snippet * {
  cursor: crosshair !important;
}
</style>
