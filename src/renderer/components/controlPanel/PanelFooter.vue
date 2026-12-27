<script setup lang="ts">
/** Play, Stop and the frame rate under a panel with no app header over it: the player's, a phone's, perform mode's. */
import { inject } from 'vue'
import { useRuntimeStore } from '@/stores/runtime'

defineProps<{ count: number; reflowed: boolean }>()

const runtime = useRuntimeStore()
// Play has to start the engine (App.vue gives this), not just say it's running: that showed LIVE at 0 fps.
const execution = inject<{ start: () => unknown; stop: () => void } | null>('executionControls', null)
function play(): void {
  if (execution) void execution.start()
  else runtime.start()
}
function stop(): void {
  if (execution) execution.stop()
  else runtime.stop()
}
</script>

<template>
  <footer class="control-panel-footer">
    <div class="playback-controls">
      <button
        v-if="!runtime.isRunning"
        class="play-btn"
        @click="play"
      >
        PLAY
      </button>
      <button
        v-else
        class="stop-btn"
        @click="stop"
      >
        STOP
      </button>
      <span class="fps-display">{{ runtime.fps }} FPS</span>
    </div>
    <div class="flow-info">
      <span>{{ count }} {{ count === 1 ? 'control' : 'controls' }}</span>
      <span
        v-if="reflowed"
        class="reflow-note"
      > · re-packed for this screen</span>
    </div>
  </footer>
</template>

<style scoped>
.control-panel-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 16px;
  background: #111;
  border-top: 1px solid #222;
  flex-shrink: 0;
}

.playback-controls {
  display: flex;
  align-items: center;
  gap: 12px;
}

.play-btn,
.stop-btn {
  padding: 8px 20px;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  border: none;
  cursor: pointer;
  transition: all 0.15s;
}

.play-btn {
  background: #22c55e;
  color: #000;
}

.play-btn:hover {
  background: #16a34a;
}

.stop-btn {
  background: #ef4444;
  color: #fff;
}

.stop-btn:hover {
  background: #dc2626;
}

.fps-display,
.flow-info {
  font-family: var(--font-mono);
  font-size: 10px;
  color: #666;
}

.reflow-note {
  color: #f59e0b;
}
</style>
