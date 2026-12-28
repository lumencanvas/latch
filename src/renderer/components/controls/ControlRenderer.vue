<script setup lang="ts">
/** One control, as the widget its type asks for: on a node (`canvas`) or in a panel (`panel`). */
import { computed } from 'vue'
import type { ControlDefinition } from '@/stores/nodes'
import GradientEditor from '@/components/controls/GradientEditor.vue'
import CurveEditor from '@/components/controls/CurveEditor.vue'
import SliderControl from '@/components/controls/SliderControl.vue'
import ToggleControl from '@/components/controls/ToggleControl.vue'
import NumberControl from '@/components/controls/NumberControl.vue'
import ColorControl from '@/components/controls/ColorControl.vue'
import {
  useControlSelectOptions,
  isDeviceOptions,
  coerceSelectValue,
  type DeviceOption,
} from '@/composables/useControlHelpers'

const props = defineProps<{
  control: ControlDefinition
  modelValue: unknown
  context?: string
}>()

const emit = defineEmits<{
  update: [value: unknown]
}>()

// Select-option resolution (device enumeration + static options).
const { getSelectOptions } = useControlSelectOptions()

/** Where it is styles it (each widget's `ctx-*` class). Anywhere but in a panel is as on a node. */
const ctxClass = computed(() => `ctx-${props.context ?? 'canvas'}`)
const inPanel = computed(() => props.context === 'panel')

/** A gradient control's colours: the saved list, else its default (as a string array). */
const gradientValue = computed<string[]>(() => {
  const v = Array.isArray(props.modelValue) ? props.modelValue : props.control.default
  return Array.isArray(v) ? v.map(String) : []
})

/** A vector control's numbers, each a number field of its own (a shader's `vec2` and `vec3`). */
const AXES: Record<string, string> = { vec2: 'XY', vec3: 'XYZ' }
const axes = computed<Array<{ control: ControlDefinition; value: number }>>(() => {
  const { id, type, label, default: own } = props.control
  const from = (v: unknown, i: number) => (Array.isArray(v) && Number.isFinite(v[i]) ? (v[i] as number) : undefined)
  return [...(AXES[type] ?? '')].map((axis, i) => ({
    control: { id: `${id}-${axis}`, type: 'number', label: `${label} ${axis}`, default: from(own, i) ?? 0, props: { step: 0.01 } },
    value: from(props.modelValue, i) ?? from(own, i) ?? 0,
  }))
})
function setAxis(at: number, value: unknown) {
  emit('update', axes.value.map((a, i) => (i === at ? value ?? a.control.default : a.value)))
}

/** On a node, a press on a control mustn't reach Vue Flow, which would drag the node. */
function onControlMousedown(e: MouseEvent) {
  if (!inPanel.value) e.stopPropagation()
}
</script>

<template>
  <SliderControl
    v-if="control.type === 'slider'"
    :class="ctxClass"
    :control="control"
    :model-value="modelValue"
    @update="emit('update', $event)"
    @mousedown="onControlMousedown"
  />

  <ToggleControl
    v-else-if="control.type === 'toggle'"
    :class="ctxClass"
    :control="control"
    :model-value="modelValue"
    :caption="!inPanel"
    @update="emit('update', $event)"
    @mousedown="onControlMousedown"
  />

  <!-- Select -->
  <select
    v-else-if="control.type === 'select'"
    class="control-select"
    :class="ctxClass"
    :aria-label="control.label"
    :value="modelValue"
    @change="emit('update', coerceSelectValue(($event.target as HTMLSelectElement).value, getSelectOptions(control, modelValue)))"
    @mousedown="onControlMousedown"
  >
    <template v-if="isDeviceOptions(getSelectOptions(control, modelValue))">
      <option
        v-for="option in getSelectOptions(control, modelValue) as DeviceOption[]"
        :key="option.value"
        :value="option.value"
      >
        {{ option.label }}
      </option>
    </template>
    <template v-else>
      <option
        v-for="option in getSelectOptions(control, modelValue) as string[]"
        :key="option"
        :value="option"
      >
        {{ option }}
      </option>
    </template>
  </select>

  <NumberControl
    v-else-if="control.type === 'number'"
    :class="ctxClass"
    :control="control"
    :model-value="modelValue"
    :in-panel="inPanel"
    @update="emit('update', $event)"
    @mousedown="onControlMousedown"
  />

  <!-- Multi-line text (`props.multiline`), e.g. Cue List's cues: one entry per line (prose such as a
       prompt sets `props.wrap` so long lines wrap); and code, which commits when it loses focus: a
       shader or kernel rebuilt on every keystroke runs half-typed code -->
  <textarea
    v-else-if="(control.type === 'text' && control.props?.multiline) || control.type === 'code'"
    class="control-text control-textarea nowheel"
    :class="[ctxClass, { 'control-code-text': control.type === 'code', 'control-textarea-wrap': !!control.props?.wrap }]"
    :aria-label="control.label"
    :rows="(control.props?.rows as number) ?? (control.type === 'code' ? 8 : 4)"
    spellcheck="false"
    :value="(modelValue as string) ?? ''"
    :placeholder="(control.props?.placeholder as string) ?? ''"
    @input="control.type !== 'code' && emit('update', ($event.target as HTMLTextAreaElement).value)"
    @change="control.type === 'code' && emit('update', ($event.target as HTMLTextAreaElement).value)"
    @mousedown="onControlMousedown"
  />

  <!-- Text -->
  <input
    v-else-if="control.type === 'text'"
    type="text"
    class="control-text"
    :class="ctxClass"
    :aria-label="control.label"
    :value="(modelValue as string) ?? ''"
    :placeholder="(control.props?.placeholder as string) ?? ''"
    @input="emit('update', ($event.target as HTMLInputElement).value)"
    @mousedown="onControlMousedown"
  >

  <ColorControl
    v-else-if="control.type === 'color'"
    :class="ctxClass"
    :control="control"
    :model-value="modelValue"
    @update="emit('update', $event)"
    @mousedown="onControlMousedown"
  />

  <!-- Vector -->
  <div
    v-else-if="axes.length"
    class="control-vector"
    role="group"
    :aria-label="control.label"
  >
    <ControlRenderer
      v-for="(axis, i) in axes"
      :key="axis.control.id"
      :control="axis.control"
      :model-value="axis.value"
      :context="context"
      @update="setAxis(i, $event)"
    />
  </div>

  <!-- Gradient: a list of colours (E5; `color[]` effect uniforms) -->
  <GradientEditor
    v-else-if="control.type === 'gradient'"
    :class="ctxClass"
    :model-value="gradientValue"
    :label="control.label"
    @update:model-value="(v: string[]) => emit('update', v)"
    @mousedown="onControlMousedown"
  />

  <!-- Curve: points in 0–1 (E5) -->
  <CurveEditor
    v-else-if="control.type === 'curve'"
    :class="ctxClass"
    :model-value="modelValue ?? control.default"
    :label="control.label"
    @update:model-value="(v: unknown) => emit('update', v)"
    @mousedown="onControlMousedown"
  />
</template>

<style scoped>
.control-vector {
  display: flex;
  flex: 1;
  gap: var(--space-1);
  min-width: 0;
}

.control-vector > * {
  flex: 1;
  min-width: 0;
}

.control-select.ctx-canvas {
  flex: 1;
  padding: 2px 4px;
  font-family: var(--font-mono);
  font-size: 10px;
  border: 1px solid var(--color-neutral-200);
  border-radius: 2px;
  background: var(--color-neutral-50);
  cursor: pointer;
}

.control-select.ctx-canvas:focus {
  outline: none;
  border-color: var(--color-primary-400);
}

.control-text.ctx-canvas {
  flex: 1;
  padding: 2px 4px;
  font-family: var(--font-mono);
  font-size: 10px;
  border: 1px solid var(--color-neutral-200);
  border-radius: 2px;
  background: var(--color-neutral-50);
}

.control-textarea {
  width: 100%;
  min-height: 3em;
  line-height: 1.4;
  white-space: pre;
  resize: vertical;
}

.control-textarea-wrap {
  white-space: pre-wrap;
}

.control-code-text {
  font-family: var(--font-mono);
  font-size: 11px;
}

.control-text.ctx-canvas:focus {
  outline: none;
  border-color: var(--color-primary-400);
}

.control-select.ctx-panel {
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
  cursor: pointer;
}

.control-select.ctx-panel:focus {
  outline: none;
  border-color: var(--color-primary-400);
}

.control-text.ctx-panel {
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
}

.control-text.ctx-panel:focus {
  outline: none;
  border-color: var(--color-primary-400);
  background: var(--color-neutral-0);
}

/* Keyboard focus rings (WCAG 2.4.7). The per-control `:focus { outline: none }` rules above clear the
   ring for MOUSE focus (keeping just the border tint); these same-specificity `:focus-visible` rules come
   later in source order so they win for KEYBOARD focus, restoring a visible ring. */
.control-select.ctx-canvas:focus-visible,
.control-text.ctx-canvas:focus-visible,
.control-select.ctx-panel:focus-visible,
.control-text.ctx-panel:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}
</style>
