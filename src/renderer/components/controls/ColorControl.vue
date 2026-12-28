<script setup lang="ts">
/** A colour, with its `#rrggbb` beside it. */
import { computed } from 'vue'
import type { ControlDefinition } from '@/stores/nodes'

const props = defineProps<{ control: ControlDefinition; modelValue: unknown }>()
const emit = defineEmits<{ update: [value: string] }>()

/** For the colour input, which shows black for anything else. A shader's are `[r, g, b]`, each 0–1. */
const hex = computed(() => {
  const v = props.modelValue
  if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return v
  if (Array.isArray(v) && v.length >= 3) {
    return '#' + v.slice(0, 3).map((c) => Math.round(Math.min(1, Math.max(0, Number(c) || 0)) * 255).toString(16).padStart(2, '0')).join('')
  }
  return '#808080'
})
</script>

<template>
  <div class="control-color">
    <input
      type="color"
      :aria-label="control.label"
      :value="hex"
      @input="emit('update', ($event.target as HTMLInputElement).value)"
    >
    <span class="color-value">{{ hex }}</span>
  </div>
</template>

<style scoped>
.control-color.ctx-canvas {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.control-color.ctx-canvas input[type="color"] {
  width: 24px;
  height: 18px;
  padding: 0;
  border: 1px solid var(--color-neutral-200);
  border-radius: 2px;
  cursor: pointer;
  -webkit-appearance: none;
}

.control-color.ctx-canvas input[type="color"]::-webkit-color-swatch-wrapper {
  padding: 1px;
}

.control-color.ctx-canvas input[type="color"]::-webkit-color-swatch {
  border: none;
  border-radius: 1px;
}

.control-color.ctx-canvas .color-value {
  font-size: 9px;
  font-family: var(--font-mono);
  color: var(--color-neutral-500);
  text-transform: uppercase;
}

.control-color.ctx-panel {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.control-color.ctx-panel input[type="color"] {
  width: 36px;
  height: 28px;
  padding: 2px;
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  cursor: pointer;
  -webkit-appearance: none;
}

.control-color.ctx-panel input[type="color"]::-webkit-color-swatch-wrapper {
  padding: 2px;
}

.control-color.ctx-panel input[type="color"]::-webkit-color-swatch {
  border: none;
  border-radius: 2px;
}

.control-color.ctx-panel .color-value {
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
  text-transform: uppercase;
}
</style>
