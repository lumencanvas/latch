<script setup lang="ts">
/**
 * Curve editor (node parity plan, E5): points in 0–1 joined by straight lines, ends pinned to the
 * left and right edges. Pointer: drag a point, click empty space to add one, double-click a point
 * to remove it. Keyboard: Tab to a point, arrows move it (Shift for bigger steps), Delete removes it.
 */
import { computed, ref } from 'vue'
import { normalizeCurve, type CurvePoint } from '@/utils/curve'

const props = withDefaults(defineProps<{
  modelValue: CurvePoint[] | unknown
  label?: string
  width?: number
  height?: number
}>(), { label: 'Curve', width: 180, height: 100 })

const emit = defineEmits<{ 'update:modelValue': [value: CurvePoint[]] }>()

const points = computed(() => normalizeCurve(props.modelValue))
const svg = ref<SVGSVGElement | null>(null)
const dragging = ref<number | null>(null)
const PAD = 6

const toX = (x: number) => PAD + x * (props.width - 2 * PAD)
const toY = (y: number) => PAD + (1 - y) * (props.height - 2 * PAD)
const polyline = computed(() => points.value.map(([x, y]) => `${toX(x)},${toY(y)}`).join(' '))
const isEnd = (i: number) => i === 0 || i === points.value.length - 1
const round = (v: number) => Math.round(v * 1000) / 1000
const describe = (p: CurvePoint) => `x ${p[0].toFixed(2)}, y ${p[1].toFixed(2)}`

function fromEvent(e: PointerEvent | MouseEvent): CurvePoint | null {
  const r = svg.value?.getBoundingClientRect()
  if (!r || r.width === 0 || r.height === 0) return null
  const x = ((e.clientX - r.left) / r.width * props.width - PAD) / (props.width - 2 * PAD)
  const y = 1 - ((e.clientY - r.top) / r.height * props.height - PAD) / (props.height - 2 * PAD)
  return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]
}

/** Move point i, keeping x between its neighbours (ends stay at x = 0 / 1). */
function moveTo(i: number, x: number, y: number) {
  const next = points.value.map((p) => [...p] as CurvePoint)
  const lo = i === 0 ? 0 : next[i - 1][0]
  const hi = i === next.length - 1 ? 1 : next[i + 1][0]
  next[i] = [isEnd(i) ? next[i][0] : round(Math.min(hi, Math.max(lo, x))), round(Math.min(1, Math.max(0, y)))]
  emit('update:modelValue', next)
}

function addAt(p: CurvePoint) {
  const next = [...points.value, [round(p[0]), round(p[1])] as CurvePoint].sort((a, b) => a[0] - b[0])
  emit('update:modelValue', next)
}

function removeAt(i: number) {
  if (isEnd(i)) return
  emit('update:modelValue', points.value.filter((_, j) => j !== i))
}

function onPointDown(i: number, e: PointerEvent) {
  dragging.value = i
  ;(e.target as Element).setPointerCapture?.(e.pointerId)
}
function onPointerMove(e: PointerEvent) {
  if (dragging.value === null) return
  const p = fromEvent(e)
  if (p) moveTo(dragging.value, p[0], p[1])
}
function onPointerUp() {
  dragging.value = null
}
function onBackgroundDown(e: PointerEvent) {
  if (e.target !== svg.value && !(e.target as Element).classList.contains('ce-bg')) return
  const p = fromEvent(e)
  if (p) addAt(p)
}

function onKey(i: number, e: KeyboardEvent) {
  const step = e.shiftKey ? 0.1 : 0.01
  const [x, y] = points.value[i]
  const moves: Record<string, [number, number]> = {
    ArrowUp: [x, y + step], ArrowDown: [x, y - step], ArrowLeft: [x - step, y], ArrowRight: [x + step, y],
  }
  if (moves[e.key]) {
    e.preventDefault()
    moveTo(i, ...moves[e.key])
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    removeAt(i)
  }
}
</script>

<template>
  <svg
    ref="svg"
    class="curve-editor nodrag nopan"
    :viewBox="`0 0 ${width} ${height}`"
    :width="width"
    :height="height"
    role="group"
    :aria-label="`${label}: ${points.length} points. Click empty space to add a point.`"
    @pointerdown="onBackgroundDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <rect
      class="ce-bg"
      :x="PAD"
      :y="PAD"
      :width="width - 2 * PAD"
      :height="height - 2 * PAD"
    />
    <polyline
      class="ce-line"
      :points="polyline"
    />
    <circle
      v-for="(p, i) in points"
      :key="i"
      class="ce-point"
      :class="{ end: isEnd(i) }"
      :cx="toX(p[0])"
      :cy="toY(p[1])"
      r="5"
      tabindex="0"
      role="slider"
      aria-roledescription="curve point"
      :aria-label="`${label} point ${i + 1} of ${points.length}`"
      :aria-valuenow="p[1]"
      aria-valuemin="0"
      aria-valuemax="1"
      :aria-valuetext="describe(p)"
      @pointerdown.stop="onPointDown(i, $event)"
      @dblclick="removeAt(i)"
      @keydown="onKey(i, $event)"
    />
  </svg>
</template>

<style scoped>
.curve-editor {
  display: block;
  touch-action: none;
  cursor: crosshair;
}

.ce-bg {
  fill: var(--color-neutral-50);
  stroke: var(--color-neutral-300);
}

.ce-line {
  fill: none;
  stroke: var(--color-primary-500);
  stroke-width: 1.5;
}

.ce-point {
  fill: var(--color-neutral-0);
  stroke: var(--color-primary-500);
  stroke-width: 1.5;
  cursor: grab;
}

.ce-point.end {
  fill: var(--color-primary-500);
}

.ce-point:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
  stroke-width: 3;
}
</style>
