<script setup lang="ts">
/** The fields a connection type's settings ask for, two to a row where they're short. */
import { computed, useId } from 'vue'
import { evaluateWhen } from '@/composables/useControlHelpers'
import { REDACTED_SECRET } from '@/services/connections/redactSecrets'
import type { ControlDefinition } from '@/stores/nodes'
import HeadersField from './HeadersField.vue'

const props = defineProps<{ controls: ControlDefinition[]; values: Record<string, unknown> }>()
const emit = defineEmits<{ 'update:values': [values: Record<string, unknown>] }>()

const id = useId()
const visible = computed(() => props.controls.filter((c) => evaluateWhen(c.when, props.values)))
const isWide = (c: ControlDefinition) => ['textarea', 'select', 'checkbox'].includes(c.type) || /url/i.test(c.id)

const prop = <T,>(c: ControlDefinition, name: string) => c.props?.[name] as T | undefined
const options = (c: ControlDefinition) => prop<Array<{ value: string | number; label: string }>>(c, 'options') ?? []

/** A saved password is only a placeholder here (redactSecrets.ts): the field is empty until another is typed. */
const isKept = (c: ControlDefinition) => props.values[c.id] === REDACTED_SECRET
const shown = (c: ControlDefinition) => (isKept(c) ? '' : (props.values[c.id] ?? c.default ?? ''))
const hint = (c: ControlDefinition) => (isKept(c) ? 'Saved. Type here to replace it' : prop<string>(c, 'placeholder'))

function set(c: ControlDefinition, value: unknown): void {
  emit('update:values', { ...props.values, [c.id]: value })
}
function onInput(c: ControlDefinition, el: HTMLInputElement): void {
  if (c.type !== 'number') set(c, el.value)
  else if (el.value !== '') set(c, Number(el.value)) // emptied while typing: the next digit sets it
}
/** A number left empty shows what it still is. */
function onBlur(c: ControlDefinition, el: HTMLInputElement): void {
  if (c.type === 'number') el.value = String(shown(c))
}
</script>

<template>
  <div class="form-fields">
    <template
      v-for="control in visible"
      :key="control.id"
    >
      <label
        v-if="control.type === 'checkbox'"
        class="is-wide checkbox-field"
      >
        <input
          type="checkbox"
          :checked="!!shown(control)"
          @change="set(control, ($event.target as HTMLInputElement).checked)"
        >
        <span>
          {{ control.label }}
          <span
            v-if="control.description"
            class="description"
          >{{ control.description }}</span>
        </span>
      </label>

      <HeadersField
        v-else-if="control.type === 'headers'"
        class="is-wide"
        :title="control.label"
        :description="control.description"
        :model-value="(values[control.id] as Record<string, string> | undefined)"
        @update:model-value="set(control, $event)"
      />

      <div
        v-else
        class="input-wrapper"
        :class="{ 'is-wide': isWide(control) }"
      >
        <label
          :for="`${id}-${control.id}`"
          class="input-label"
        >{{ control.label }}</label>
        <select
          v-if="control.type === 'select'"
          :id="`${id}-${control.id}`"
          class="input input-sm select"
          :value="shown(control)"
          @change="set(control, ($event.target as HTMLSelectElement).value)"
        >
          <option
            v-for="option in options(control)"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>
        <textarea
          v-else-if="control.type === 'textarea'"
          :id="`${id}-${control.id}`"
          class="input input-sm"
          :rows="prop<number>(control, 'rows') ?? 3"
          :placeholder="hint(control)"
          :value="String(shown(control))"
          @input="set(control, ($event.target as HTMLTextAreaElement).value)"
        />
        <input
          v-else
          :id="`${id}-${control.id}`"
          class="input input-sm"
          :type="control.type === 'number' ? 'number' : (prop<string>(control, 'type') ?? 'text')"
          :min="prop<number>(control, 'min')"
          :max="prop<number>(control, 'max')"
          :step="prop<number>(control, 'step')"
          :placeholder="hint(control)"
          autocomplete="off"
          :value="shown(control)"
          @input="onInput(control, $event.target as HTMLInputElement)"
          @blur="onBlur(control, $event.target as HTMLInputElement)"
        >
        <span
          v-if="control.description"
          class="description"
        >{{ control.description }}</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.form-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: var(--space-3);
}

.form-fields > * {
  min-width: 0;
}

.is-wide {
  grid-column: 1 / -1;
}

.input {
  width: 100%;
}

.description {
  display: block;
  color: var(--color-neutral-500);
  font-size: var(--font-size-xs);
  line-height: 1.4;
}

.checkbox-field {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.checkbox-field input {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  margin: 2px 0 0;
  accent-color: var(--color-primary-500);
}
</style>
