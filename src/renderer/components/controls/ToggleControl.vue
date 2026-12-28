<script setup lang="ts">
/** A switch, with ON or OFF beside it where `caption` asks. */
import type { ControlDefinition } from '@/stores/nodes'

defineProps<{ control: ControlDefinition; modelValue: unknown; caption: boolean }>()
const emit = defineEmits<{ update: [value: boolean] }>()
</script>

<template>
  <label class="control-toggle">
    <input
      type="checkbox"
      :aria-label="control.label"
      :checked="modelValue as boolean"
      @change="emit('update', ($event.target as HTMLInputElement).checked)"
    >
    <span class="toggle-track">
      <span class="toggle-thumb" />
    </span>
    <span
      v-if="caption"
      class="toggle-label"
    >{{ modelValue ? 'ON' : 'OFF' }}</span>
  </label>
</template>

<style scoped>
.control-toggle.ctx-canvas {
  position: relative; /* contain the absolutely-positioned (visually hidden) checkbox */
  display: flex;
  align-items: center;
  gap: var(--space-1);
  cursor: pointer;
}

/* Visually hidden but still focusable + operable by keyboard (NOT display:none, which drops it from the
   tab order). The faux switch (.toggle-track) is driven by the real checkbox's :checked state. */
.control-toggle.ctx-canvas input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  margin: 0;
}

.control-toggle.ctx-canvas .toggle-track {
  position: relative;
  width: 24px;
  height: 12px;
  background: var(--color-neutral-200);
  border-radius: 6px;
  transition: background var(--transition-fast);
}

.control-toggle.ctx-canvas input:checked + .toggle-track {
  background: var(--color-primary-400);
}

.control-toggle.ctx-canvas .toggle-thumb {
  position: absolute;
  top: 1px;
  left: 1px;
  width: 10px;
  height: 10px;
  background: white;
  border-radius: 50%;
  transition: transform var(--transition-fast);
  box-shadow: 0 1px 2px rgba(0,0,0,0.2);
}

.control-toggle.ctx-canvas input:checked + .toggle-track .toggle-thumb {
  transform: translateX(12px);
}

.control-toggle.ctx-canvas .toggle-label {
  font-size: 9px;
  color: var(--color-neutral-500);
  font-weight: var(--font-weight-medium);
}

.control-toggle.ctx-panel {
  position: relative; /* contain the absolutely-positioned (visually hidden) checkbox */
  display: flex;
  align-items: center;
  cursor: pointer;
}

.control-toggle.ctx-panel input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  margin: 0;
}

.control-toggle.ctx-panel .toggle-track {
  position: relative;
  width: 36px;
  height: 20px;
  background: var(--color-neutral-200);
  border-radius: 10px;
  transition: background var(--transition-fast);
}

.control-toggle.ctx-panel input:checked + .toggle-track {
  background: var(--color-primary-400);
}

.control-toggle.ctx-panel .toggle-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  background: white;
  border-radius: 50%;
  transition: transform var(--transition-fast);
  box-shadow: 0 1px 3px rgba(0,0,0,0.2);
}

.control-toggle.ctx-panel input:checked + .toggle-track .toggle-thumb {
  transform: translateX(16px);
}

.control-toggle input:focus-visible + .toggle-track {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}
</style>
