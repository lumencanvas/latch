<script setup lang="ts">
/**
 * A Trigger's tile: held on while pressed, from the pointer or Space/Enter (a key repeat does
 * nothing more); released on lift, leave, cancel or blur, but never sooner than MIN_HOLD_MS after
 * the press.
 */
import { computed, onBeforeUnmount, watch } from 'vue'
import { Zap } from '@lucide/vue'
import type { PanelTileProps } from '@/components/controlPanel/panelTile'

const props = defineProps<PanelTileProps>()
const value = computed<unknown>(() => props.node.data?.value ?? false)

// The value as last set: what the store holds, even before the panel re-renders (as on a Slider's fader).
let current = value.value
watch(value, (v) => { current = v })

/** Whether this tile is holding the trigger on (pressed here, not set elsewhere). */
let held = false

/**
 * A press holds the trigger on at least this long, as the node's own button does: a trackpad tap's
 * down and up come a few ms apart, inside one frame, so the flow never saw it on.
 */
const MIN_HOLD_MS = 100
/** Running from a press until MIN_HOLD_MS have passed; a release meanwhile waits for it. */
let minHold: ReturnType<typeof setTimeout> | null = null

function write(on: boolean) {
  if ((current as boolean) !== on) {
    current = on
    props.set({ value: on })
  }
}

function hold(on: boolean) {
  if (props.editMode) return
  held = on
  if (on) {
    if (minHold) clearTimeout(minHold)
    minHold = setTimeout(() => {
      minHold = null
      if (!held) write(false)
    }, MIN_HOLD_MS)
    write(true)
  } else if (!minHold) {
    write(false)
  }
}

/** Let go now: Edit Layout turning on, or the panel closing, with a press held or not yet let go. */
function release() {
  if (minHold) clearTimeout(minHold)
  minHold = null
  held = false
  current = false
  props.set({ value: false })
}

// Edit Layout turning on releases a held trigger: its release is ignored in edit mode.
watch(() => props.editMode, (edit) => {
  if (edit && (held || minHold)) release()
})
onBeforeUnmount(() => {
  if (held || minHold) release()
})

function onKey(e: KeyboardEvent, on: boolean) {
  if (e.key !== ' ' && e.key !== 'Enter') return
  e.preventDefault()
  if (on && e.repeat) return
  hold(on)
}
</script>

<template>
  <button
    class="trigger-btn"
    :data-bind-node="node.id"
    data-bind-control="value"
    :class="{ active: value }"
    :aria-label="`${label} (hold)`"
    :aria-pressed="!!value"
    @pointerdown="$event.button === 0 && hold(true)"
    @pointerup="hold(false)"
    @pointerleave="hold(false)"
    @pointercancel="hold(false)"
    @keydown="onKey($event, true)"
    @keyup="onKey($event, false)"
    @blur="hold(false)"
  >
    <Zap :size="24" />
  </button>
</template>

<style scoped>
.trigger-btn {
  width: 56px;
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #1a1a1a;
  border: 2px solid var(--accent-color, #ef4444);
  border-radius: 50%;
  color: var(--accent-color, #ef4444);
  cursor: pointer;
  transition: all 0.1s;
}

.trigger-btn:hover {
  background: #222;
}

.trigger-btn.active {
  background: var(--accent-color, #ef4444);
  color: #000;
  transform: scale(0.95);
  box-shadow: 0 0 20px var(--accent-color, #ef4444);
}

.trigger-btn:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}
</style>
