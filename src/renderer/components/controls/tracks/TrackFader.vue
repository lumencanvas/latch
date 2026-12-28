<script setup lang="ts">
/** One setting of a track: its name, a slider and the value as text. */
const props = defineProps<{
  label: string
  /** What a screen reader calls it: the track is part of it. */
  name: string
  min: number
  max: number
  step: number
  value: number
  text: string
  /** It has a value to go back to: by a double-click, or Delete. */
  resets?: boolean
}>()
const emit = defineEmits<{ update: [value: number]; reset: [] }>()

function reset() {
  if (props.resets) emit('reset')
}
function onKey(e: KeyboardEvent) {
  if (!props.resets || (e.key !== 'Delete' && e.key !== 'Backspace')) return
  e.preventDefault()
  emit('reset')
}
</script>

<template>
  <label class="fader">
    <span>{{ label }}</span>
    <input
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="value"
      :aria-label="name"
      @input="emit('update', Number(($event.target as HTMLInputElement).value))"
      @dblclick="reset"
      @keydown="onKey"
    >
    <output>{{ text }}</output>
  </label>
</template>

<style scoped src="./trackControls.css"></style>
<style scoped>
.fader {
  display: grid;
  grid-template-columns: 62px 1fr 34px;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-neutral-600);
}

.fader input {
  width: 100%;
  min-width: 0;
  accent-color: var(--color-primary-500);
}

.fader output {
  font-family: var(--font-mono);
  text-align: right;
  color: var(--color-neutral-700);
}
</style>
