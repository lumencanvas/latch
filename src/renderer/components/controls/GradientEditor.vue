<script setup lang="ts">
/**
 * Gradient editor (node parity plan, E5): a list of evenly spaced colours, as `color[]` effect
 * uniforms and colour maps take it. Native colour inputs keep it keyboard- and screen-reader
 * friendly; a preview bar shows the result.
 */
import { computed } from 'vue'
import { Plus, X } from 'lucide-vue-next'

const props = withDefaults(defineProps<{
  modelValue: string[]
  label?: string
  min?: number
  max?: number
}>(), { label: 'Gradient', min: 2, max: 8 })

const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>()

const HEX = /^#[0-9a-f]{6}$/i
const colors = computed(() => {
  const valid = (props.modelValue ?? []).filter((c) => typeof c === 'string' && HEX.test(c))
  return valid.length >= props.min ? valid : ['#000000', '#ffffff']
})
const preview = computed(() => `linear-gradient(to right, ${colors.value.join(', ')})`)

function setColor(i: number, value: string) {
  const next = [...colors.value]
  next[i] = value
  emit('update:modelValue', next)
}
function addColor() {
  if (colors.value.length >= props.max) return
  emit('update:modelValue', [...colors.value, colors.value[colors.value.length - 1]])
}
function removeColor(i: number) {
  if (colors.value.length <= props.min) return
  emit('update:modelValue', colors.value.filter((_, j) => j !== i))
}
</script>

<template>
  <div
    class="gradient-editor nodrag nopan"
    role="group"
    :aria-label="label"
  >
    <div
      class="ge-preview"
      :style="{ background: preview }"
      aria-hidden="true"
    />
    <div class="ge-stops">
      <span
        v-for="(c, i) in colors"
        :key="i"
        class="ge-stop"
      >
        <input
          type="color"
          class="ge-swatch"
          :value="c"
          :aria-label="`${label} colour ${i + 1} of ${colors.length}`"
          @input="setColor(i, ($event.target as HTMLInputElement).value)"
        >
        <button
          v-if="colors.length > min"
          type="button"
          class="ge-icon-btn"
          :aria-label="`Remove colour ${i + 1}`"
          @click="removeColor(i)"
        >
          <X :size="10" />
        </button>
      </span>
      <button
        v-if="colors.length < max"
        type="button"
        class="ge-icon-btn ge-add"
        :aria-label="`Add a colour to ${label}`"
        @click="addColor"
      >
        <Plus :size="12" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.gradient-editor {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  width: 100%;
  min-width: 140px;
}

.ge-preview {
  height: 12px;
  border: 1px solid var(--color-neutral-300);
}

.ge-stops {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
}

.ge-stop {
  display: inline-flex;
  align-items: center;
}

.ge-swatch {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--color-neutral-300);
  background: none;
  cursor: pointer;
}

.ge-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  color: var(--color-neutral-600);
  background: none;
  border: 1px solid transparent;
  cursor: pointer;
}

.ge-icon-btn:hover {
  border-color: var(--color-neutral-300);
}

.ge-add {
  width: 22px;
  height: 22px;
  border-color: var(--color-neutral-300);
}

.ge-swatch:focus-visible,
.ge-icon-btn:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}
</style>
