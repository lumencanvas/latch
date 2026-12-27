<script setup lang="ts">
/**
 * A Slider's tile: a vertical fader. Drag up or down anywhere in the window (150px is the full
 * range), or use the keys of an ARIA slider. A held fader follows only the finger (pointer) that
 * pressed it, so two faders can be played at once.
 */
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { tileNumber, type PanelTileProps } from '@/components/controlPanel/panelTile'

const props = defineProps<PanelTileProps>()
const value = computed(() => tileNumber(props, 'value'))

const drag = ref<{ pointerId: number; startY: number; startValue: number } | null>(null)
// Edit Layout turning on lets go of a held fader: its finger then moves tiles, not the value.
watch(() => props.editMode, (on) => { if (on) drag.value = null })

// The value as last set: what the store holds, even before the panel re-renders (an event straight
// after another, as from a script, must see the first one's value, as when this read the store).
let current = value.value
watch(value, (v) => { current = v })
function update(v: number) {
  current = v
  props.set({ value: v })
}

function startDrag(e: PointerEvent) {
  // Not in edit mode, and not a right-click: that opens the menu to map the fader to MIDI or a key,
  // and the fader would follow the pointer to it.
  if (props.editMode || e.button > 0) return
  e.preventDefault()
  e.stopPropagation()
  drag.value = { pointerId: e.pointerId, startY: e.clientY, startValue: current }
}

function onPointerMove(e: PointerEvent) {
  if (!drag.value || e.pointerId !== drag.value.pointerId) return
  const deltaY = drag.value.startY - e.clientY
  const sensitivity = 1 / 150 // 150px for full range
  let newValue = drag.value.startValue + deltaY * sensitivity
  newValue = Math.max(0, Math.min(1, newValue))
  update(newValue)
}

function onPointerUp(e: PointerEvent) {
  if (drag.value?.pointerId === e.pointerId) drag.value = null
}

// Keyboard: an ARIA slider (arrows ±0.01, Shift ±0.1, Home/End, PageUp/Down ±0.1).
function onKeydown(e: KeyboardEvent) {
  const cur = current
  const step = e.shiftKey ? 0.1 : 0.01
  let next: number | null = null
  switch (e.key) {
    case 'ArrowUp': case 'ArrowRight': next = cur + step; break
    case 'ArrowDown': case 'ArrowLeft': next = cur - step; break
    case 'PageUp': next = cur + 0.1; break
    case 'PageDown': next = cur - 0.1; break
    case 'Home': next = 0; break
    case 'End': next = 1; break
  }
  if (next === null) return
  e.preventDefault()
  update(Math.round(Math.max(0, Math.min(1, next)) * 1000) / 1000)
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
  <!-- data-bind-*: a right-click maps it to MIDI or a key (ControlBindMenu) -->
  <div
    class="fader-container"
    :data-bind-node="node.id"
    data-bind-control="value"
  >
    <div
      class="fader-track"
      role="slider"
      tabindex="0"
      :aria-label="label"
      aria-valuemin="0"
      aria-valuemax="1"
      :aria-valuenow="value"
      :aria-valuetext="value.toFixed(2)"
      @pointerdown="startDrag"
      @keydown="onKeydown"
    >
      <div
        class="fader-fill"
        :style="{ height: `${value * 100}%` }"
      />
      <div
        class="fader-thumb"
        :style="{ bottom: `${value * 100}%` }"
      />
    </div>
    <div class="fader-value">
      {{ value.toFixed(2) }}
    </div>
  </div>
</template>

<style scoped>
.fader-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  height: 100%;
  gap: 8px;
}

.fader-track {
  position: relative;
  width: 12px;
  flex: 1;
  min-height: 80px;
  background: #1a1a1a;
  border: 1px solid #333;
  border-radius: 6px;
  cursor: ns-resize;
  overflow: hidden;
}

.fader-fill {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: linear-gradient(to top, var(--accent-color, #00d4aa), var(--accent-color, #00d4aa)88, transparent);
  border-radius: 0 0 5px 5px;
  transition: height 0.05s ease-out;
}

.fader-thumb {
  position: absolute;
  left: -4px;
  right: -4px;
  height: 8px;
  background: var(--accent-color, #00d4aa);
  border: 2px solid #fff;
  border-radius: 3px;
  transform: translateY(50%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
  transition: bottom 0.05s ease-out;
}

.fader-value {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 11px;
  color: #888;
}

/* Touch: a drag must not scroll or zoom the page. */
.fader-track {
  touch-action: none;
}

.fader-track:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}
</style>
