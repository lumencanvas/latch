<script setup lang="ts">
/** A slider with its number beside it. */
import type { ControlDefinition } from '@/stores/nodes'
import { formatSlider } from '@/utils/controlValue'

defineProps<{ control: ControlDefinition; modelValue: unknown }>()
const emit = defineEmits<{ update: [value: number] }>()
</script>

<template>
  <div class="control-slider">
    <input
      type="range"
      :aria-label="control.label"
      :value="(modelValue as number) ?? 0"
      :min="(control.props?.min as number) ?? 0"
      :max="(control.props?.max as number) ?? 1"
      :step="(control.props?.step as number) ?? 0.01"
      @input="emit('update', parseFloat(($event.target as HTMLInputElement).value))"
    >
    <span class="slider-value">{{ formatSlider(modelValue as number, control.props?.step as number | undefined) }}</span>
  </div>
</template>

<style scoped>
.control-slider.ctx-canvas {
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.control-slider.ctx-canvas input[type="range"] {
  flex: 1;
  height: 3px;
  -webkit-appearance: none;
  background: var(--color-neutral-200);
  border-radius: 2px;
  cursor: pointer;
}

.control-slider.ctx-canvas input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 10px;
  height: 10px;
  background: var(--color-primary-400);
  border-radius: 50%;
  cursor: pointer;
}

.control-slider.ctx-canvas .slider-value {
  min-width: 32px;
  font-size: 9px;
  color: var(--color-neutral-600);
  text-align: right;
}

.control-slider.ctx-panel {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.control-slider.ctx-panel input[type="range"] {
  flex: 1;
  height: 4px;
  -webkit-appearance: none;
  background: var(--color-neutral-200);
  border-radius: 2px;
}

.control-slider.ctx-panel input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 14px;
  height: 14px;
  background: var(--color-primary-400);
  border-radius: 50%;
  cursor: pointer;
}

.control-slider.ctx-panel .slider-value {
  min-width: 40px;
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
  text-align: right;
}
</style>
