<script setup lang="ts">
/**
 * A Trigger node's Control Panel tile: held on while pressed, from the pointer or Space/Enter (a
 * key repeat does nothing more); released on lift, leave, cancel or blur, but never sooner than
 * MIN_HOLD_MS after the press. Out of ControlPanelView (refactor 3.5); the view writes the value
 * to the node.
 */
import { onBeforeUnmount, watch } from 'vue'
import { Zap } from '@lucide/vue'

const props = defineProps<{ label: string; value: unknown; editMode: boolean }>()
const emit = defineEmits<{ update: [on: boolean] }>()

// The value as last set: what the store holds, even before the panel re-renders (see FaderTile).
let current = props.value
watch(() => props.value, (v) => { current = v })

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
    emit('update', on)
  }
}

function set(on: boolean) {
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
  emit('update', false)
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
  set(on)
}
</script>

<template>
  <button
    class="trigger-btn"
    :class="{ active: value }"
    :aria-label="`${label} (hold)`"
    :aria-pressed="!!value"
    @pointerdown="$event.button === 0 && set(true)"
    @pointerup="set(false)"
    @pointerleave="set(false)"
    @pointercancel="set(false)"
    @keydown="onKey($event, true)"
    @keyup="onKey($event, false)"
    @blur="set(false)"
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
