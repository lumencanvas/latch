<script setup lang="ts">
/**
 * An XY Pad node's Control Panel tile: press and drag to set x and y (0–1, y up), anywhere in the
 * window once pressed, following only the finger (pointer) that pressed it; arrows nudge by 0.01
 * (Shift 0.1). Out of ControlPanelView (refactor 3.5); the view writes the values to the node.
 */
import { ref, watch, onMounted, onUnmounted } from 'vue'

const props = defineProps<{
  label: string
  x: number
  y: number
  editMode: boolean
  /** The node and controls X and Y write: right-clicking a readout maps that axis to MIDI or a key. */
  bind?: { node: string; x: string; y: string }
}>()
const emit = defineEmits<{ update: [value: { x: number; y: number }] }>()

const drag = ref<{ pointerId: number; el: HTMLElement } | null>(null)
// Edit Layout turning on lets go of a held pad (see FaderTile).
watch(() => props.editMode, (on) => { if (on) drag.value = null })

// The point as last set: what the store holds, even before the panel re-renders (see FaderTile).
let current = { x: props.x, y: props.y }
watch([() => props.x, () => props.y], ([x, y]) => { current = { x, y } })
function update(v: { x: number; y: number }) {
  current = v
  emit('update', v)
}

function setFromPointer(el: HTMLElement, e: PointerEvent) {
  const rect = el.getBoundingClientRect()
  const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  const y = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height))
  update({ x, y })
}

function startDrag(e: PointerEvent) {
  if (props.editMode || e.button > 0) return // a right-click opens the mapping menu
  const el = e.currentTarget as HTMLElement
  e.preventDefault()
  drag.value = { pointerId: e.pointerId, el }
  setFromPointer(el, e)
}

function onPointerMove(e: PointerEvent) {
  if (drag.value && e.pointerId === drag.value.pointerId) setFromPointer(drag.value.el, e)
}

function onPointerUp(e: PointerEvent) {
  if (drag.value?.pointerId === e.pointerId) drag.value = null
}

function onKeydown(e: KeyboardEvent) {
  const step = e.shiftKey ? 0.1 : 0.01
  const clamp = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000
  const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
  const m = moves[e.key]
  if (!m) return
  e.preventDefault()
  update({ x: clamp(current.x + m[0]), y: clamp(current.y + m[1]) })
}

onMounted(() => {
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
})
onUnmounted(() => {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
})
</script>

<template>
  <div
    class="xy-pad"
    tabindex="0"
    role="application"
    :aria-label="`${label} XY pad: X ${x.toFixed(2)}, Y ${y.toFixed(2)}. Arrow keys move.`"
    @pointerdown="startDrag"
    @keydown="onKeydown"
  >
    <div
      class="xy-cursor"
      :style="{
        left: `${x * 100}%`,
        bottom: `${y * 100}%`
      }"
    />
  </div>
  <div class="xy-values">
    <span
      :data-bind-node="bind?.node"
      :data-bind-control="bind?.x"
      :title="bind ? 'Right-click to map X to MIDI or a key' : undefined"
    >X: {{ x.toFixed(2) }}</span>
    <span
      :data-bind-node="bind?.node"
      :data-bind-control="bind?.y"
      :title="bind ? 'Right-click to map Y to MIDI or a key' : undefined"
    >Y: {{ y.toFixed(2) }}</span>
  </div>
</template>

<style scoped>
.xy-pad {
  width: 100%;
  flex: 1;
  min-height: 60px;
  background: #111;
  border: 1px solid #333;
  border-radius: 4px;
  position: relative;
  cursor: crosshair;
}

.xy-cursor {
  position: absolute;
  width: 12px;
  height: 12px;
  background: var(--accent-color, #ec4899);
  border: 2px solid #fff;
  border-radius: 50%;
  transform: translate(-50%, 50%);
  pointer-events: none;
  box-shadow: 0 0 8px var(--accent-color, #ec4899);
}

.xy-values {
  display: flex;
  justify-content: space-between;
  width: 100%;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  color: #666;
  margin-top: 4px;
}

/* Touch: a drag must not scroll or zoom the page. */
.xy-pad {
  touch-action: none;
}

.xy-pad:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}
</style>
