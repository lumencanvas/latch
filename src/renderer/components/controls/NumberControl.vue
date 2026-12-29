<script setup lang="ts">
/** A number field: typed in, or dragged sideways (useScrub). */
import { nextTick } from 'vue'
import type { ControlDefinition } from '@/stores/nodes'
import { clampControlNumber } from '@/composables/useControlHelpers'
import { useScrub } from '@/composables/useScrub'

const props = defineProps<{
  control: ControlDefinition
  modelValue: unknown
  /** In a panel, not on a node: a finger's drag changes it there. */
  inPanel: boolean
}>()

const emit = defineEmits<{
  /** `undefined` once it's left empty: its default, or a Subflow parameter's "the inner node's own". */
  update: [value: number | undefined]
}>()

/** The number that applies: its own, else its default. */
const current = () => (props.modelValue as number) ?? (props.control.default as number) ?? 0

const { scrubbing, onPointerdown, onTouchend } = useScrub({
  control: () => props.control,
  value: current,
  inPanel: () => props.inPanel,
  change: (value) => emit('update', value),
})

function onInput(raw: string) {
  // Emptied while typing: wait for blur, so the field doesn't refill with the default mid-edit.
  if (raw.trim() === '') return
  emit('update', parseFloat(raw) || 0)
}

/** Held to its limits when it's left, not at each key: "1" comes before "10". */
function onBlur(el: HTMLInputElement) {
  if (el.value.trim() === '') {
    // Show what now applies (the default, or blank with its placeholder), even when that didn't change
    // the value and nothing re-renders.
    if (props.modelValue !== undefined) emit('update', undefined)
    void nextTick(() => {
      el.value = props.modelValue == null ? '' : String(props.modelValue)
    })
    return
  }
  const { min, max } = props.control.props ?? {}
  emit('update', clampControlNumber(el.value, { min, max, fallback: current() }))
}
</script>

<template>
  <input
    type="number"
    class="control-number"
    :class="{ scrubbing }"
    :aria-label="control.label"
    :value="(modelValue as number) ?? ''"
    :placeholder="(control.props?.placeholder as string) || undefined"
    :min="control.props?.min as number"
    :max="control.props?.max as number"
    :step="(control.props?.step as number) ?? 1"
    @input="onInput(($event.target as HTMLInputElement).value)"
    @blur="onBlur($event.target as HTMLInputElement)"
    @pointerdown="onPointerdown"
    @touchend="onTouchend"
  >
</template>

<style scoped>
.control-number.ctx-canvas {
  width: 60px;
  padding: 2px 4px;
  font-family: var(--font-mono);
  font-size: 10px;
  border: 1px solid var(--color-neutral-200);
  border-radius: 2px;
  background: var(--color-neutral-50);
}

.control-number.ctx-canvas:focus {
  outline: none;
  border-color: var(--color-primary-400);
}

/* Drag-to-scrub affordance: horizontal-resize cursor when hovering an unfocused field (so it still
   reads as editable once focused); lock out text selection while actively scrubbing. */
.control-number:hover:not(:focus) {
  cursor: ew-resize;
}

.control-number.scrubbing {
  cursor: ew-resize;
  user-select: none;
}

/* A finger's sideways drag scrubs; up and down still scrolls. */
.control-number.ctx-panel:not(:focus) {
  touch-action: pan-y;
}

.control-number.ctx-panel {
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
}

.control-number.ctx-panel:focus {
  outline: none;
  border-color: var(--color-primary-400);
  background: var(--color-neutral-0);
}

/* For the keyboard: `:focus` above takes the ring away for the mouse, and this comes after it. */
.control-number.ctx-canvas:focus-visible,
.control-number.ctx-panel:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}
</style>
