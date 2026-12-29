<script setup lang="ts">
/** The header's middle: undo and redo, Play, Pause and Stop, and Play natively on the desktop. */
import { computed } from 'vue'
import { Pause, Play, Redo2, Square, Undo2 } from '@lucide/vue'
import { useExecutionControls } from '@/composables/useExecutionControls'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { shortcut } from '@/utils/platform'
import NativePlayButton from './NativePlayButton.vue'

const runtime = useRuntimeStore()
const flows = useFlowsStore()
const execution = useExecutionControls()
const { canUndo, canRedo, undo, redo, undoDescription, redoDescription } = useFlowHistory()

const undoTitle = computed(() => `Undo${undoDescription.value ? `: ${undoDescription.value}` : ''} (${shortcut('Z')})`)
const redoTitle = computed(() => `Redo${redoDescription.value ? `: ${redoDescription.value}` : ''} (${shortcut('Z', { shift: true })})`)

/** Not on an empty flow: it said RUNNING, 60 fps, with nothing in it. */
const canRun = computed(() => flows.activeNodes.length > 0)
const stop = () => execution?.stop()
</script>

<template>
  <div class="history">
    <button
      type="button"
      class="btn btn-icon btn-ghost"
      :disabled="!canUndo"
      :title="undoTitle"
      aria-label="Undo"
      @click="undo"
    >
      <Undo2 />
    </button>
    <button
      type="button"
      class="btn btn-icon btn-ghost"
      :disabled="!canRedo"
      :title="redoTitle"
      aria-label="Redo"
      @click="redo"
    >
      <Redo2 />
    </button>
  </div>

  <span class="header-divider" />

  <div class="playback">
    <button
      type="button"
      class="btn btn-icon"
      :class="runtime.isRunning ? 'btn-primary' : canRun ? 'btn-play' : 'btn-secondary'"
      :disabled="!runtime.isRunning && !canRun"
      :title="runtime.isRunning ? 'Pause' : canRun ? 'Play' : 'Add nodes to run'"
      :aria-label="runtime.isRunning ? 'Pause' : canRun ? 'Play' : 'Play (add nodes to run)'"
      @click="execution?.toggle?.()"
    >
      <Pause v-if="runtime.isRunning" />
      <Play v-else />
    </button>
    <button
      type="button"
      class="btn btn-icon btn-secondary"
      :disabled="runtime.isStopped"
      title="Stop"
      aria-label="Stop"
      @click="stop"
    >
      <Square />
    </button>
    <NativePlayButton
      :can-play="canRun"
      :stop-editor="stop"
    />
  </div>
</template>

<style scoped>
.history {
  display: flex;
  gap: var(--space-1);
}

.history .btn {
  color: var(--color-neutral-400);
}

.history .btn:hover:not(:disabled) {
  background: var(--color-neutral-700);
  color: var(--color-neutral-0);
}

.history .btn:disabled {
  color: var(--color-neutral-600);
  cursor: not-allowed;
  opacity: 0.5;
}

.playback {
  display: flex;
  gap: var(--space-2);
}

/* Ready to play reads as the thing to press. White on it needs 3:1. */
.btn-play {
  border-color: var(--color-success-700);
  background: var(--color-success-700);
  color: #fff;
}

.btn-play:hover {
  filter: brightness(1.08);
}

@container app-header (max-width: 868px) {
  .history {
    display: none;
  }
}
</style>
