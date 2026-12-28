<script setup lang="ts">
import { formatSlider, guardedStep, snapClamp } from '@/utils/controlValue'
import { computed, ref, onUnmounted, nextTick } from 'vue'
import type { ControlDefinition } from '@/stores/nodes'
import GradientEditor from '@/components/controls/GradientEditor.vue'
import CurveEditor from '@/components/controls/CurveEditor.vue'
import {
  useControlSelectOptions,
  isDeviceOptions,
  clampControlNumber,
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

/**
 * Context seam: `canvas` (on-node, default) vs `panel` (Properties panel). It drives the
 * per-context styling (via the ctx-* class on each widget root) plus two behavioral forks —
 * the panel omits the @mousedown.stop drag guard and the toggle's ON/OFF caption. Any
 * unrecognised context falls back to canvas behavior.
 */
const ctxClass = computed(() => `ctx-${props.context ?? 'canvas'}`)

/**
 * A colour control's value as `#rrggbb` for the colour input. Shader colour uniforms store
 * `[r, g, b]` in 0–1, which the input can't show (it fell back to black).
 */
function colorHex(v: unknown): string {
  if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return v
  if (Array.isArray(v) && v.length >= 3) {
    return '#' + v.slice(0, 3).map((c) => Math.round(Math.min(1, Math.max(0, Number(c) || 0)) * 255).toString(16).padStart(2, '0')).join('')
  }
  return '#808080'
}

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

const showToggleLabel = computed(() => props.context !== 'panel')

/**
 * On-canvas controls stop mousedown from reaching Vue Flow's node-drag handler. The panel
 * host isn't a draggable node, so it opts out — byte-faithful to PropertiesPanel's original
 * markup, which carried no such guard.
 */
function onControlMousedown(e: MouseEvent) {
  if (props.context !== 'panel') e.stopPropagation()
}

/**
 * Clamp a number control to its declared min/max — on blur only. We bind
 * :min/:max for spinner + validation affordances but deliberately do NOT clamp
 * per keystroke (that breaks typing intermediate values, e.g. "1" before "10").
 * Controls without a min/max stay unbounded.
 */
/** A number typed in. Emptied, it goes back to unset (its default, or a Subflow parameter's "the inner node's own"). */
function onNumberInput(raw: string) {
  // Emptied while typing: wait for blur, so the field doesn't refill with the default mid-edit.
  if (raw.trim() === '') return
  emit('update', parseFloat(raw) || 0)
}

function clampNumberControl(control: ControlDefinition, el: HTMLInputElement) {
  const raw = el.value
  if (raw.trim() === '') {
    // Left empty: unset, so the control's default applies. Show what now applies (the default, or
    // blank with its placeholder) even when that didn't change the value and nothing re-renders.
    if (props.modelValue !== undefined) emit('update', undefined)
    void nextTick(() => {
      el.value = props.modelValue == null ? '' : String(props.modelValue)
    })
    return
  }
  const fallback = (props.modelValue as number) ?? (control.default as number) ?? 0
  emit('update', clampControlNumber(raw, { min: control.props?.min, max: control.props?.max, fallback }))
}

/**
 * Drag-to-scrub on the number input (Phase 3 bullet 3). A HORIZONTAL drag past a small threshold scrubs
 * the value; a plain click still focuses + edits normally (the hot-path invariant, shared by ~566
 * controls). Safe-by-design: the press NEVER preventDefaults (that would kill focus/caret) — we only
 * preventDefault once the threshold proves scrub intent. Value maps ABSOLUTELY from the pressed value +
 * total dx, snapped to step and clamped only against DECLARED (finite) min/max (both are optional here).
 * A finger scrubs too, in a panel: on the canvas it moves the node. Each field follows only the pointer
 * that pressed it, so two can be moved at once.
 */
const SCRUB_THRESHOLD = 4 // px of horizontal travel before a drag counts as a scrub, not a click
const isScrubbing = ref(false)
let scrubArmed = false
let scrubStartX = 0
let scrubStartValue = 0
let scrubControl: ControlDefinition | null = null
let scrubPointer = -1
let scrubTouch = false
/** A finger just scrubbed: its lift isn't a tap, which would open the keyboard. */
let swallowTap = false

function scrubUnitsPerPx(c: ControlDefinition): number {
  const min = c.props?.min, max = c.props?.max
  // bounded: whole range over ~200px; unbounded (the common case): one step per 4px.
  if (typeof min === 'number' && typeof max === 'number' && max > min) return (max - min) / 200
  // A finger has a phone's width to move in, not a desk's: a big number moves in proportion.
  return Math.max(guardedStep(c) / 4, scrubTouch ? Math.abs(scrubStartValue) / 200 : 0)
}

function endScrub() {
  scrubArmed = false
  isScrubbing.value = false
  scrubControl = null
  window.removeEventListener('pointermove', onScrubMove)
  window.removeEventListener('pointerup', onScrubEnd)
  window.removeEventListener('pointercancel', onScrubEnd)
}

function onScrubEnd(e: PointerEvent) {
  if (e.pointerId !== scrubPointer) return
  swallowTap = scrubTouch && isScrubbing.value
  endScrub()
}

function onScrubMove(e: PointerEvent) {
  if (!scrubArmed || !scrubControl || e.pointerId !== scrubPointer) return
  const dx = e.clientX - scrubStartX
  if (!isScrubbing.value) {
    if (Math.abs(dx) < SCRUB_THRESHOLD) return // still could be a click — don't scrub, don't preventDefault
    isScrubbing.value = true
  }
  e.preventDefault() // now suppress text selection while dragging
  const fine = e.shiftKey ? 0.25 : 1 // Shift = finer control
  emit('update', snapClamp(scrubControl, scrubStartValue + dx * scrubUnitsPerPx(scrubControl) * fine))
}

function onNumberPointerdown(e: PointerEvent, control: ControlDefinition) {
  swallowTap = false
  if (scrubArmed || e.button > 0) return // a second button while armed; a right-click opens the mapping menu
  scrubTouch = e.pointerType === 'touch'
  // A field being typed in keeps its finger for the caret.
  if (scrubTouch && (props.context !== 'panel' || e.target === document.activeElement)) return
  scrubArmed = true
  scrubPointer = e.pointerId
  scrubStartX = e.clientX
  scrubStartValue = (props.modelValue as number) ?? (control.default as number) ?? 0
  scrubControl = control
  // NOTE: no preventDefault here — a plain click must still focus the input + place the caret.
  window.addEventListener('pointermove', onScrubMove)
  window.addEventListener('pointerup', onScrubEnd)
  window.addEventListener('pointercancel', onScrubEnd)
}

function onNumberTouchend(e: TouchEvent) {
  if (swallowTap) e.preventDefault()
  swallowTap = false
}

onUnmounted(() => {
  if (scrubArmed) endScrub() // no leaked window listeners if unmounted mid-scrub
})
</script>

<template>
  <!-- Slider -->
  <div
    v-if="control.type === 'slider'"
    class="control-slider"
    :class="ctxClass"
  >
    <input
      type="range"
      :aria-label="control.label"
      :value="(modelValue as number) ?? 0"
      :min="(control.props?.min as number) ?? 0"
      :max="(control.props?.max as number) ?? 1"
      :step="(control.props?.step as number) ?? 0.01"
      @input="emit('update', parseFloat(($event.target as HTMLInputElement).value))"
      @mousedown="onControlMousedown"
    >
    <span class="slider-value">{{ formatSlider(modelValue as number, control.props?.step as number | undefined) }}</span>
  </div>

  <!-- Toggle -->
  <label
    v-else-if="control.type === 'toggle'"
    class="control-toggle"
    :class="ctxClass"
    @mousedown="onControlMousedown"
  >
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
      v-if="showToggleLabel"
      class="toggle-label"
    >{{ modelValue ? 'ON' : 'OFF' }}</span>
  </label>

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

  <!-- Number -->
  <input
    v-else-if="control.type === 'number'"
    type="number"
    class="control-number"
    :class="[ctxClass, { scrubbing: isScrubbing }]"
    :aria-label="control.label"
    :value="(modelValue as number) ?? ''"
    :placeholder="(control.props?.placeholder as string) || undefined"
    :min="control.props?.min as number"
    :max="control.props?.max as number"
    :step="(control.props?.step as number) ?? 1"
    @input="onNumberInput(($event.target as HTMLInputElement).value)"
    @blur="clampNumberControl(control, ($event.target as HTMLInputElement))"
    @mousedown="onControlMousedown"
    @pointerdown="onNumberPointerdown($event, control)"
    @touchend="onNumberTouchend"
  >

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

  <!-- Color -->
  <div
    v-else-if="control.type === 'color'"
    class="control-color"
    :class="ctxClass"
    @mousedown="onControlMousedown"
  >
    <input
      type="color"
      :aria-label="control.label"
      :value="colorHex(modelValue)"
      @input="emit('update', ($event.target as HTMLInputElement).value)"
    >
    <span class="color-value">{{ colorHex(modelValue) }}</span>
  </div>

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

/* ─── Canvas context (on-node; compact) ─── */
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
   reads as editable once focused); lock out text selection while actively scrubbing. Scoped to
   .control-number so no other widget shifts. */
.control-number:hover:not(:focus) {
  cursor: ew-resize;
}

.control-number.scrubbing {
  cursor: ew-resize;
  user-select: none;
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

/* ─── Panel context (Properties panel; roomier) — lifted byte-faithful from PropertiesPanel ─── */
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

/* A finger's sideways drag scrubs; up and down still scrolls. */
.control-number.ctx-panel:not(:focus) {
  touch-action: pan-y;
}

/* Number + text share PropertiesPanel's original .control-input styling. */
.control-number.ctx-panel,
.control-text.ctx-panel {
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
}

.control-number.ctx-panel:focus,
.control-text.ctx-panel:focus {
  outline: none;
  border-color: var(--color-primary-400);
  background: var(--color-neutral-0);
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

/* Keyboard focus rings (WCAG 2.4.7). The per-control `:focus { outline: none }` rules above clear the
   ring for MOUSE focus (keeping just the border tint); these same-specificity `:focus-visible` rules come
   later in source order so they win for KEYBOARD focus, restoring a visible ring. The toggle's ring sits
   on the faux switch since the real checkbox is visually hidden. */
.control-select.ctx-canvas:focus-visible,
.control-number.ctx-canvas:focus-visible,
.control-text.ctx-canvas:focus-visible,
.control-select.ctx-panel:focus-visible,
.control-number.ctx-panel:focus-visible,
.control-text.ctx-panel:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}

.control-toggle input:focus-visible + .toggle-track {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}
</style>
