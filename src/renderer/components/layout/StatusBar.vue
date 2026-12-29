<script setup lang="ts">
import { computed, ref } from 'vue'
import { Volume2, Moon, AlertTriangle } from '@lucide/vue'
import { useRuntimeStore } from '@/stores/runtime'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { audioManager } from '@/services/audio/AudioManager'
import { usePersistence, useSaveStatus } from '@/composables/usePersistence'
import { useServiceState } from '@/composables/useServiceState'
import { coreTypes, engineInUse } from '@/engine/hybrid/status'

const runtimeStore = useRuntimeStore()
const flowsStore = useFlowsStore()
const uiStore = useUIStore()

// A save that failed (disk full, storage blocked): shown until a save succeeds. Autosave keeps
// trying, less often each time; the button tries now.
const { saveError } = useSaveStatus()
const { saveChangedFlows } = usePersistence()
const retrying = ref(false)
async function retrySave() {
  retrying.value = true
  try { await saveChangedFlows() } finally { retrying.value = false }
}

// Audio needs a user gesture to (re)start when suspended/interrupted (iOS, tab
// inactivity, autoplay policy). Surface a button bound to audioManager.unlock().
const audioNeedsGesture = useServiceState(audioManager, () => audioManager.getState().needsUserGesture)
const enableAudio = () => audioManager.unlock()

const statusText = computed(() => {
  switch (runtimeStore.status) {
    case 'running':
      return 'Running'
    case 'paused':
      return 'Paused'
    default:
      return 'Stopped'
  }
})

const statusClass = computed(() => ({
  'status-indicator': true,
  'status-running': runtimeStore.isRunning,
  'status-paused': runtimeStore.isPaused,
  'status-stopped': runtimeStore.isStopped,
}))

// Keep this flow running when the window is hidden (E10); saved with the flow.
const runInBackground = computed(() => flowsStore.activeFlow?.runInBackground === true)
function toggleRunInBackground() {
  const flow = flowsStore.activeFlow
  if (flow) flowsStore.setRunInBackground(flow.id, !runInBackground.value)
}

// Which engine runs the frames: the Rust core (its node types; the rest in TypeScript) or the
// TypeScript engine (?engine=ts, or no core built).
const engineLabel = computed(() => (engineInUse.value === 'rust' ? 'Rust core' : 'TypeScript'))
const engineTitle = computed(() =>
  engineInUse.value === 'rust'
    ? `${coreTypes.value.size} node types run in Rust, the rest in TypeScript. ?engine=ts runs it all in TypeScript.`
    : 'Running on the TypeScript engine. ?engine=rust runs on the Rust core.',
)

const nodeCount = computed(() => flowsStore.activeNodes.length)
const edgeCount = computed(() => flowsStore.activeEdges.length)
const errorCount = computed(() => runtimeStore.errorCount)

const zoomPercent = computed(() => Math.round(uiStore.zoom * 100))

const isElectron = computed(() => {
  return typeof globalThis.window !== 'undefined' &&
    'electronAPI' in globalThis.window
})
</script>

<template>
  <footer class="status-bar">
    <div class="status-left">
      <span :class="statusClass" />
      <span class="status-text">{{ statusText }}</span>

      <span
        v-if="runtimeStore.isRunning"
        class="status-fps"
      >
        <span class="status-value">{{ runtimeStore.fps }}</span> fps
      </span>

      <button
        v-if="flowsStore.activeFlow"
        type="button"
        class="background-toggle"
        :class="{ on: runInBackground }"
        :aria-pressed="runInBackground"
        title="Keep this flow running when the window is hidden or minimized, for installations whose output isn't on screen (MIDI, DMX, CLASP). Uses more power. Saved with the flow."
        @click="toggleRunInBackground"
      >
        <Moon :size="12" />
        <span>{{ runInBackground ? 'Runs in background' : 'Pauses when hidden' }}</span>
      </button>

      <span
        v-if="errorCount > 0"
        class="status-errors"
      >
        <span class="status-value error">{{ errorCount }}</span> errors
      </span>

      <button
        v-if="saveError"
        type="button"
        class="save-error-btn"
        :disabled="retrying"
        :title="`Your changes aren't saved: ${saveError}. LATCH keeps trying; click to try now. Export the flow to keep a copy.`"
        @click="retrySave"
      >
        <AlertTriangle :size="13" />
        <span>{{ retrying ? 'Saving…' : 'Not saved · Try again' }}</span>
      </button>

      <button
        v-if="audioNeedsGesture"
        class="enable-audio-btn"
        title="Audio is suspended (iOS / inactivity / autoplay). Tap to enable sound."
        @click="enableAudio"
      >
        <Volume2 :size="13" />
        <span>Enable Audio</span>
      </button>
    </div>

    <div class="status-right">
      <span class="status-item">
        <span class="status-value">{{ nodeCount }}</span> {{ nodeCount === 1 ? 'node' : 'nodes' }}
      </span>

      <span class="status-item">
        <span class="status-value">{{ edgeCount }}</span> {{ edgeCount === 1 ? 'connection' : 'connections' }}
      </span>

      <span class="status-item">
        <span class="status-value">{{ zoomPercent }}%</span> zoom
      </span>

      <span
        class="status-platform"
        :title="engineTitle"
      >
        {{ isElectron ? 'Electron' : 'Web' }} · {{ engineLabel }}
      </span>
    </div>
  </footer>
</template>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--statusbar-height);
  padding: 0 var(--space-4);
  background: var(--color-neutral-200);
  border-top: 1px solid var(--color-neutral-300);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700); /* WCAG AA: neutral-500 was 3.6:1 on the neutral-200 bar */
  white-space: nowrap;
  flex-shrink: 0;
}

/* Prominent so a muted-audio state (esp. on iOS) is noticed and fixable in one tap. */
.enable-audio-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding: 2px var(--space-2);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  color: var(--color-warning-ink);
  background: var(--color-warning);
  border: 1px solid var(--color-warning);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.enable-audio-btn:hover {
  filter: brightness(1.05);
}

.background-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding: 2px var(--space-2);
  font-family: inherit;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.background-toggle:hover {
  border-color: var(--color-neutral-300);
}

.background-toggle.on {
  color: var(--color-neutral-800);
  border-color: var(--color-neutral-400);
}

.save-error-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
  padding: 2px var(--space-2);
  font-family: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  color: #fff;
  background: var(--color-error-700); /* white on error-700 clears AA; error-500 doesn't */
  border: 1px solid var(--color-error-700);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.save-error-btn:disabled {
  cursor: progress;
  opacity: 0.8;
}

.background-toggle:focus-visible,
.save-error-btn:focus-visible,
.enable-audio-btn:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}

@media (pointer: coarse) {
  .enable-audio-btn,
  .save-error-btn,
  .background-toggle {
    min-height: 32px;
    padding: 4px var(--space-3);
  }
}

.status-left,
.status-right {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.status-indicator {
  width: 8px;
  height: 8px;
  border-radius: var(--radius-full);
  background: var(--color-neutral-600); /* stopped dot: neutral-400 was 2.3:1, below the 3:1 UI floor */
}

.status-indicator.status-running {
  background: var(--color-success);
  animation: pulse 1s infinite;
}

.status-indicator.status-paused {
  background: var(--color-warning);
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.status-text {
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.status-value {
  /* primary-400 is a light-on-dark accent (1.9:1 on the light bar); primary-700 clears AA. */
  color: var(--color-primary-700);
  font-weight: var(--font-weight-semibold);
}

.status-value.error {
  color: var(--color-error);
}

.status-fps,
.status-errors,
.status-item {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.status-platform {
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-600); /* was neutral-400 = 2.3:1 on the bar */
}

/* A phone has room for what's running, not for the counts, and what needs a person comes first.
   (After the rules it overrides: they weigh the same.) */
@media (max-width: 640px) {
  .status-right { display: none; }
  .status-left { overflow-x: auto; }
  .background-toggle { order: 1; }
}
</style>
