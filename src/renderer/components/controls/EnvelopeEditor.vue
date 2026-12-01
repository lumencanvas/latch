<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useApplicationKeyboard } from '@/composables/useApplicationKeyboard'
import { ENV_LIMITS, dragEnvelope, envelopeLayout, hitStage, type Stage } from '@/utils/envelopeLayout'

export interface EnvelopeData {
  attack: number   // 0-2 seconds
  decay: number    // 0-2 seconds
  sustain: number  // 0-1 level
  release: number  // 0-5 seconds
}

const props = withDefaults(defineProps<{
  modelValue: EnvelopeData
  /** Fixed drawing width; without one the editor fills its container (at least 180 px). */
  width?: number
  height?: number
  accentColor?: string
}>(), {
  width: undefined,
  height: 100,
  accentColor: '#ff6b35',
})

const emit = defineEmits<{
  'update:modelValue': [value: EnvelopeData]
}>()

const canvas = ref<HTMLCanvasElement | null>(null)
const isDragging = ref<Stage | null>(null)
const hover = ref<Stage | null>(null)
/** Drawing width: the fixed one, or the canvas's laid-out width. */
const measured = ref(200)
const drawWidth = computed(() => props.width ?? measured.value)

// Keyboard a11y (WCAG 2.1.1 / 4.1.2). A canvas can't expose its handles as separate focusables, so —
// like XYPad — this is one focusable role="application" host with an internally SELECTED stage that arrow
// keys cycle + adjust, announced via aria-valuetext.
const STAGES: Stage[] = ['attack', 'decay', 'sustain', 'release']
const selectedStage = ref<Stage>('attack')
const { focused, onFocus, onBlur } = useApplicationKeyboard()

// Per-stage keyboard steps.
const STAGE_RANGE: Record<Stage, { min: number; max: number; step: number }> = {
  attack: { ...ENV_LIMITS.attack, step: 0.05 },
  decay: { ...ENV_LIMITS.decay, step: 0.05 },
  sustain: { ...ENV_LIMITS.sustain, step: 0.05 },
  release: { ...ENV_LIMITS.release, step: 0.1 },
}

/** Announced to screen readers: which stage is selected + its value (e.g. "attack 0.10s"). */
const valueText = computed(() => {
  const s = selectedStage.value
  const v = props.modelValue[s]
  return `${s} ${s === 'sustain' ? `${Math.round(v * 100)}%` : `${v.toFixed(2)}s`}`
})

const clampStage = (stage: Stage, v: number) => Math.max(STAGE_RANGE[stage].min, Math.min(STAGE_RANGE[stage].max, v))

function adjustStage(stage: Stage, delta: number): void {
  const r = STAGE_RANGE[stage]
  let nv = props.modelValue[stage] + delta
  nv = Math.round(nv / r.step) * r.step
  const dec = (String(r.step).split('.')[1] || '').length
  nv = Number(nv.toFixed(dec)) // kill float dust
  emit('update:modelValue', { ...props.modelValue, [stage]: clampStage(stage, nv) })
}

function onKeydown(e: KeyboardEvent): void {
  const i = STAGES.indexOf(selectedStage.value)
  const r = STAGE_RANGE[selectedStage.value]
  switch (e.key) {
    case 'ArrowRight': selectedStage.value = STAGES[(i + 1) % STAGES.length]; break // next stage
    case 'ArrowLeft': selectedStage.value = STAGES[(i + STAGES.length - 1) % STAGES.length]; break // prev
    case 'ArrowUp': adjustStage(selectedStage.value, r.step); break
    case 'ArrowDown': adjustStage(selectedStage.value, -r.step); break
    case 'PageUp': adjustStage(selectedStage.value, r.step * 4); break
    case 'PageDown': adjustStage(selectedStage.value, -r.step * 4); break
    case 'Home': emit('update:modelValue', { ...props.modelValue, [selectedStage.value]: r.min }); break
    case 'End': emit('update:modelValue', { ...props.modelValue, [selectedStage.value]: r.max }); break
    default: return
  }
  e.preventDefault()
  e.stopPropagation()
}

const layout = computed(() => envelopeLayout(props.modelValue, drawWidth.value, props.height))

function draw() {
  const el = canvas.value
  if (!el) return
  const ctx = el.getContext('2d')
  if (!ctx) return
  const w = drawWidth.value
  const h = props.height
  const dpr = window.devicePixelRatio || 1
  el.width = Math.round(w * dpr)
  el.height = Math.round(h * dpr)
  if (props.width !== undefined) {
    el.style.width = w + 'px'
    el.style.height = h + 'px'
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)

  // A dark display (literal colours: canvas-drawn, like the other editors).
  ctx.fillStyle = '#0a0a0a'
  ctx.fillRect(0, 0, w, h)
  const L = layout.value
  ctx.strokeStyle = '#1a1a1a'
  ctx.lineWidth = 1
  for (let i = 0; i <= 4; i++) {
    const y = L.top + (i / 4) * (L.bottom - L.top)
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  // Where each stage's share of the width ends, faintly, so the scale reads.
  ctx.strokeStyle = '#151515'
  for (const x of [L.attack.x, L.decay.x, L.sustain.x]) {
    ctx.beginPath()
    ctx.moveTo(x, L.top)
    ctx.lineTo(x, L.bottom)
    ctx.stroke()
  }

  ctx.beginPath()
  ctx.moveTo(L.start.x, L.start.y)
  ctx.lineTo(L.attack.x, L.attack.y)
  ctx.lineTo(L.decay.x, L.decay.y)
  ctx.lineTo(L.sustain.x, L.sustain.y)
  ctx.lineTo(L.release.x, L.release.y)
  ctx.strokeStyle = props.accentColor
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.lineTo(L.start.x, L.bottom)
  ctx.closePath()
  ctx.fillStyle = props.accentColor + '20'
  ctx.fill()

  // A handle is "active" while dragged, hovered, or the keyboard-selected stage on a focused editor.
  const active = (s: Stage) => isDragging.value === s || hover.value === s || (focused.value && selectedStage.value === s)
  for (const s of STAGES) {
    const p = L[s]
    ctx.beginPath()
    ctx.arc(p.x, p.y, active(s) ? 7 : 5, 0, Math.PI * 2)
    ctx.fillStyle = active(s) ? props.accentColor : '#1a1a1a'
    ctx.fill()
    ctx.strokeStyle = props.accentColor
    ctx.lineWidth = 2
    ctx.stroke()
  }

  ctx.fillStyle = '#777'
  ctx.font = '9px monospace'
  ctx.textAlign = 'center'
  ctx.fillText('A', L.attack.x, h - 2)
  ctx.fillText('D', L.decay.x, h - 2)
  ctx.fillText('S', (L.decay.x + L.sustain.x) / 2, h - 2)
  ctx.fillText('R', L.release.x, h - 2)
}

function local(e: PointerEvent): { x: number; y: number } {
  const rect = canvas.value!.getBoundingClientRect()
  // The canvas may be drawn scaled (a zoomed canvas node): map back to drawing pixels.
  const sx = rect.width ? drawWidth.value / rect.width : 1
  const sy = rect.height ? props.height / rect.height : 1
  return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy }
}

function onPointerDown(e: PointerEvent) {
  if (!canvas.value || e.button > 0) return
  const { x, y } = local(e)
  const hit = hitStage(props.modelValue, x, y, drawWidth.value, props.height, e.pointerType === 'touch' ? 20 : 12)
  if (!hit) return
  isDragging.value = hit
  selectedStage.value = hit
  canvas.value.setPointerCapture?.(e.pointerId)
  e.preventDefault()
}

function onPointerMove(e: PointerEvent) {
  if (!canvas.value) return
  const { x, y } = local(e)
  if (!isDragging.value) {
    hover.value = hitStage(props.modelValue, x, y, drawWidth.value, props.height)
    return
  }
  const next = dragEnvelope(props.modelValue, isDragging.value, x, y, drawWidth.value, props.height)
  for (const s of STAGES) next[s] = clampStage(s, next[s])
  emit('update:modelValue', next)
}

function onPointerUp(e: PointerEvent) {
  if (!isDragging.value) return
  isDragging.value = null
  canvas.value?.releasePointerCapture?.(e.pointerId)
}

// Exact values: the fields under the curve (sustain in percent).
function fieldValue(s: Stage): string {
  const v = props.modelValue[s]
  return s === 'sustain' ? String(Math.round(v * 100)) : String(Number(v.toFixed(3)))
}
function onField(s: Stage, e: Event) {
  const raw = Number((e.target as HTMLInputElement).value)
  if (!Number.isFinite(raw)) return
  emit('update:modelValue', { ...props.modelValue, [s]: clampStage(s, s === 'sustain' ? raw / 100 : raw) })
}
const FIELDS: Array<{ s: Stage; label: string; unit: string; step: number; max: number }> = [
  { s: 'attack', label: 'A', unit: 's', step: 0.001, max: ENV_LIMITS.attack.max },
  { s: 'decay', label: 'D', unit: 's', step: 0.001, max: ENV_LIMITS.decay.max },
  { s: 'sustain', label: 'S', unit: '%', step: 1, max: 100 },
  { s: 'release', label: 'R', unit: 's', step: 0.001, max: ENV_LIMITS.release.max },
]

let resize: ResizeObserver | null = null
watch([() => props.modelValue, selectedStage, focused, hover, isDragging, drawWidth, () => props.height], draw, { deep: true })

onMounted(() => {
  if (props.width === undefined && canvas.value && typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(() => {
      const w = canvas.value?.clientWidth ?? 0
      if (w > 0 && Math.abs(w - measured.value) > 0.5) measured.value = w
    })
    resize.observe(canvas.value)
    measured.value = canvas.value.clientWidth || measured.value
  }
  draw()
})

onUnmounted(() => resize?.disconnect())
</script>

<template>
  <div
    class="envelope-editor"
    :class="{ fill: width === undefined }"
  >
    <div
      class="canvas-box"
      :style="width === undefined ? { height: `${height}px` } : undefined"
    >
      <canvas
        ref="canvas"
        class="envelope-canvas nodrag"
        role="application"
        tabindex="0"
        aria-roledescription="ADSR envelope"
        aria-label="Envelope"
        :aria-valuetext="valueText"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @pointerleave="hover = null"
        @keydown="onKeydown"
        @focus="onFocus"
        @blur="onBlur"
      />
    </div>
    <span
      class="sr-only"
      aria-live="polite"
    >{{ valueText }}</span>
    <div class="envelope-values">
      <label
        v-for="f in FIELDS"
        :key="f.s"
        class="field"
      >
        <span>{{ f.label }}</span>
        <input
          type="number"
          class="nodrag"
          :min="f.s === 'sustain' ? 0 : ENV_LIMITS[f.s].min"
          :max="f.max"
          :step="f.step"
          :value="fieldValue(f.s)"
          :aria-label="`${f.s} (${f.unit === '%' ? 'percent' : 'seconds'})`"
          @change="onField(f.s, $event)"
        >
        <span class="unit">{{ f.unit }}</span>
      </label>
    </div>
  </div>
</template>

<style scoped>
.envelope-editor {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.envelope-editor.fill {
  width: 100%;
  min-width: 180px;
}

.envelope-canvas {
  display: block;
  border: 1px solid #333;
  border-radius: 4px;
  cursor: crosshair;
  touch-action: none;
}

/* Filling its container: the canvas is out of flow, so its drawing size can't widen a node that
   sizes to its content (which then measures wider, redraws wider … without end). */
.fill .canvas-box {
  position: relative;
  width: 100%;
}

.fill .envelope-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.envelope-canvas:focus {
  outline: none;
}

.envelope-canvas:focus-visible {
  outline: 2px solid var(--color-primary-400, #ff6b35);
  outline-offset: 2px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.envelope-values {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  color: var(--color-neutral-600, #666);
}

.field {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.field input {
  flex: 1 1 auto;
  /* An explicit width: a number input's built-in size would otherwise widen the node. */
  width: 3.5em;
  min-width: 0;
  padding: 1px 2px;
  font: inherit;
  color: var(--color-neutral-800, #222);
  background: var(--color-neutral-0, #fff);
  border: 1px solid var(--color-neutral-300, #ccc);
  border-radius: 2px;
}

.field input {
  appearance: textfield;
  -moz-appearance: textfield;
}

/* No spin buttons: they take half the field; arrows and typing still work. */
.field input::-webkit-inner-spin-button,
.field input::-webkit-outer-spin-button {
  margin: 0;
  -webkit-appearance: none;
}

.field input:focus-visible {
  outline: 2px solid var(--color-primary-400, #ff6b35);
  outline-offset: 1px;
}

.unit {
  color: var(--color-neutral-500, #888);
}
</style>
