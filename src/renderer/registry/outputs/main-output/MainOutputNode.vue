<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import type { NodeProps } from '@vue-flow/core'
import { Circle, ExternalLink, Maximize, Presentation, RotateCcw, Square, Sun } from '@lucide/vue'
import { categoryMeta, dataTypeMeta, type NodeDefinition, useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useFlowsStore } from '@/stores/flows'
import { attachPointerSurface } from '@/services/input/pointer'
import { drawOutputSurface, peekOutputSurface, subscribeOutputSurface } from '@/services/output/surface'
import { getScreenAwakeState, onScreenAwakeChange, type ScreenAwakeState } from '@/services/output/wakeLock'
import { getPlatformCapabilities } from '@/utils/platform'
import { showOutputFullscreen } from '@/services/output/fullscreen'
import { closeOutputWindow, isOutputWindowOpen, onOutputWindowsChange, openOutputWindow } from '@/services/output/windows'
import { useUIStore } from '@/stores/ui'
import { useRouter } from 'vue-router'
import { isRecordingOutput, onOutputRecordingChange, outputRecordingStartedAt, startOutputRecording, stopOutputRecording } from '@/services/capture/outputRecording'

const props = defineProps<NodeProps>()
const runtimeStore = useRuntimeStore()

// Keep screen awake (1.3): the `keepAwake` control, toggled from the footer. The executor holds the
// lock while the flow plays; the footer shows whether the browser granted it.
const canKeepAwake = getPlatformCapabilities().wakeLock
const keepAwake = computed(() => props.data?.keepAwake === true)
const awakeState = ref<ScreenAwakeState>(getScreenAwakeState())
const stopAwakeWatch = onScreenAwakeChange((s) => (awakeState.value = s))
onUnmounted(stopAwakeWatch)
const awakeTitle = computed(() => {
  if (!keepAwake.value) return 'Keep the screen awake while the flow plays'
  if (!runtimeStore.isRunning) return 'Keeps the screen awake once the flow plays (click to turn off)'
  return awakeState.value === 'on' ? 'Keeping the screen awake (click to turn off)'
    : awakeState.value === 'refused' ? 'The browser refused to keep the screen awake (battery saver?)'
      : 'Will keep the screen awake when this tab is visible'
})
function toggleKeepAwake(): void {
  flowsStore.updateNodeData(props.id, { keepAwake: !keepAwake.value })
}

// Record (2.1): one click records this output and the master sound; Stop (or clicking again)
// saves the file. The recording lives in a service, so it survives this preview unmounting.
const canRecord = getPlatformCapabilities().mediaRecorder
const recording = ref(isRecordingOutput(props.id))
const recordError = ref<string | null>(null)
const elapsed = ref(0)
let tick: ReturnType<typeof setInterval> | null = null
function syncRecording(): void {
  recording.value = isRecordingOutput(props.id)
  if (recording.value && !tick) {
    tick = setInterval(() => {
      const t0 = outputRecordingStartedAt(props.id)
      elapsed.value = t0 === null ? 0 : (performance.now() - t0) / 1000
    }, 250)
  } else if (!recording.value && tick) {
    clearInterval(tick)
    tick = null
    elapsed.value = 0
  }
}
const stopRecordWatch = onOutputRecordingChange(syncRecording)
syncRecording()
onUnmounted(() => {
  stopRecordWatch()
  if (tick) clearInterval(tick)
})
const elapsedText = computed(() => {
  const s = Math.floor(elapsed.value)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
})
// Fullscreen and Perform (2.2). Both go fullscreen inside the click, as browsers require.
const uiStore = useUIStore()
const router = useRouter()
function goFullscreen(): void {
  showOutputFullscreen(props.id)
}
// Pop out: the output in its own window, to drag onto a projector or a second screen. It keeps
// drawing while the editor is covered, and closes with the node.
const poppedOut = ref(isOutputWindowOpen(props.id))
const popoutBlocked = ref(false)
const stopWindowWatch = onOutputWindowsChange(() => { poppedOut.value = isOutputWindowOpen(props.id) })
onUnmounted(stopWindowWatch)
function togglePopout(): void {
  if (isOutputWindowOpen(props.id)) closeOutputWindow(props.id)
  else popoutBlocked.value = openOutputWindow(props.id) === 'blocked'
  poppedOut.value = isOutputWindowOpen(props.id)
}
function startPerform(): void {
  uiStore.startPerform(props.id)
  void document.documentElement.requestFullscreen?.().catch(() => {})
  void router.push({ name: 'controls' })
}

function toggleRecord(): void {
  recordError.value = null
  if (recording.value) {
    void stopOutputRecording(props.id)
    return
  }
  try {
    startOutputRecording(props.id)
  } catch (err) {
    recordError.value = err instanceof Error ? err.message : String(err)
  }
}
const nodesStore = useNodesStore()
const flowsStore = useFlowsStore()
const { getViewport } = useVueFlow()

const previewCanvas = ref<HTMLCanvasElement | null>(null)
const inputResolution = ref({ w: 0, h: 0 })

// Arbitrary display size (CSS px), persisted on the node so it survives reloads.
const DEFAULT_SIZE = { w: 320, h: 180 }
const MIN = { w: 160, h: 90 }
const MAX = { w: 1280, h: 720 }
const size = ref({
  w: (props.data?.outputSize as { w: number; h: number } | undefined)?.w ?? DEFAULT_SIZE.w,
  h: (props.data?.outputSize as { w: number; h: number } | undefined)?.h ?? DEFAULT_SIZE.h,
})
// Cap the device-pixel-ratio so a 4K screen doesn't allocate a huge buffer.
const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)

const definition = computed<NodeDefinition | null>(() => {
  const nodeType = (props.data?.nodeType as string) ?? 'main-output'
  return nodesStore.getDefinition(nodeType) ?? props.data?.definition ?? null
})

const categoryColor = computed(() => {
  if (!definition.value) return 'var(--color-neutral-400)'
  return categoryMeta[definition.value.category]?.color ?? 'var(--color-neutral-400)'
})

/** Size the backing buffer to the display size × DPR for crisp output. */
function syncCanvasResolution() {
  const c = previewCanvas.value
  if (!c) return
  const bw = Math.round(size.value.w * dpr)
  const bh = Math.round(size.value.h * dpr)
  if (c.width !== bw || c.height !== bh) {
    c.width = bw
    c.height = bh
  }
}

/**
 * Draw the output surface (E9) into the preview: a scaled 2D copy of the full-resolution frame
 * the executor already blitted, so no GPU read-back here. The surface outlives this component,
 * so a preview that remounts (scrolled back into view) shows the last frame at once.
 */
function updatePreview() {
  const c = previewCanvas.value
  if (!c) return
  syncCanvasResolution()
  const surface = peekOutputSurface(props.id)
  if (surface?.hasFrame) inputResolution.value = { w: surface.canvas.width, h: surface.canvas.height }
  drawOutputSurface(props.id, c, dpr)
}

let unsubscribeSurface: (() => void) | null = null

// ---- Drag-to-resize ----
const resizing = ref(false)
let startX = 0, startY = 0, startW = 0, startH = 0

function clamp(w: number, h: number) {
  return {
    w: Math.round(Math.max(MIN.w, Math.min(MAX.w, w))),
    h: Math.round(Math.max(MIN.h, Math.min(MAX.h, h))),
  }
}

function onResizeMove(e: PointerEvent) {
  if (!resizing.value) return
  // Drag deltas are screen px; divide by the flow zoom so resizing feels 1:1.
  const zoom = getViewport().zoom || 1
  size.value = clamp(startW + (e.clientX - startX) / zoom, startH + (e.clientY - startY) / zoom)
}
function onResizeEnd() {
  if (!resizing.value) return
  resizing.value = false
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  flowsStore.updateNodeData(props.id, { outputSize: { ...size.value } })
}
function onResizeStart(e: PointerEvent) {
  resizing.value = true
  startX = e.clientX
  startY = e.clientY
  startW = size.value.w
  startH = size.value.h
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
  e.preventDefault()
  e.stopPropagation()
}

function resetSize() {
  // Reset to the input's aspect ratio at a comfortable width, else the default.
  const { w: iw, h: ih } = inputResolution.value
  if (iw > 0 && ih > 0) {
    size.value = clamp(DEFAULT_SIZE.w, (DEFAULT_SIZE.w * ih) / iw)
  } else {
    size.value = { ...DEFAULT_SIZE }
  }
  flowsStore.updateNodeData(props.id, { outputSize: { ...size.value } })
}

watch(size, () => { if (previewCanvas.value) { syncCanvasResolution(); updatePreview() } }, { deep: true })

// The preview is the pointer surface shaders read as iMouse (E7).
let detachPointer: (() => void) | null = null

onMounted(() => {
  if (previewCanvas.value) {
    syncCanvasResolution()
    updatePreview()
    unsubscribeSurface = subscribeOutputSurface(props.id, updatePreview)
    detachPointer = attachPointerSurface(previewCanvas.value, 'main-output')
  }
})
onUnmounted(() => {
  detachPointer?.()
  unsubscribeSurface?.()
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
})

function getTypeColor(type: string): string {
  return dataTypeMeta[type as keyof typeof dataTypeMeta]?.color ?? 'var(--color-neutral-400)'
}
</script>

<template>
  <div
    class="main-output-node"
    :class="{ selected: props.selected, resizing }"
  >
    <!-- Header -->
    <div
      class="node-header"
      :style="{ borderLeftColor: categoryColor }"
    >
      <span class="node-title">OUTPUT</span>
      <button
        class="reset-btn nodrag"
        title="Reset size to input aspect ratio"
        @click.stop="resetSize"
      >
        <RotateCcw :size="13" />
      </button>
    </div>

    <!-- Preview Area -->
    <div
      class="preview-area"
      :style="{ width: `${size.w}px` }"
    >
      <canvas
        ref="previewCanvas"
        class="preview-canvas nodrag nopan"
        :style="{ width: `${size.w}px`, height: `${size.h}px` }"
      />

      <!-- Input Port -->
      <div class="input-port">
        <Handle
          id="texture"
          type="target"
          :position="Position.Left"
          :style="{ background: getTypeColor('texture') }"
          class="port-handle"
        />
        <span class="port-label">Texture</span>
      </div>

      <!-- Drag-to-resize handle -->
      <div
        class="resize-handle nodrag nopan"
        title="Drag to resize"
        @pointerdown="onResizeStart"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
        >
          <path
            d="M11 1 L1 11 M11 5 L5 11 M11 9 L9 11"
            stroke="currentColor"
            stroke-width="1.2"
            fill="none"
          />
        </svg>
      </div>
    </div>

    <!-- Footer with status -->
    <div class="node-footer">
      <span class="status-text">{{ runtimeStore.isRunning ? 'Live' : 'Stopped' }}</span>
      <button
        v-if="canKeepAwake"
        type="button"
        class="awake-btn nodrag"
        :class="{ on: keepAwake, granted: keepAwake && runtimeStore.isRunning && awakeState === 'on' }"
        :aria-pressed="keepAwake"
        aria-label="Keep screen awake"
        :title="awakeTitle"
        @click.stop="toggleKeepAwake"
      >
        <Sun :size="12" />
      </button>
      <button
        v-if="canRecord"
        type="button"
        class="record-btn nodrag"
        :class="{ recording }"
        :aria-pressed="recording"
        :aria-label="recording ? 'Stop recording and save' : 'Record the output'"
        :title="recordError ?? (recording ? 'Recording the output and its sound. Click (or Stop the flow) to save it.' : 'Record this output and the sound to a video file')"
        @click.stop="toggleRecord"
      >
        <Square
          v-if="recording"
          :size="10"
        />
        <Circle
          v-else
          :size="11"
        />
        <span
          v-if="recording"
          class="record-time"
          aria-live="off"
        >{{ elapsedText }}</span>
      </button>
      <span
        v-if="recordError"
        class="sr-only"
        role="alert"
      >{{ recordError }}</span>
      <button
        type="button"
        class="footer-btn nodrag"
        aria-label="Show the output fullscreen"
        title="Fullscreen: the output fills the screen (Esc to leave)"
        @click.stop="goFullscreen"
      >
        <Maximize :size="12" />
      </button>
      <button
        type="button"
        class="footer-btn nodrag"
        :class="{ active: poppedOut }"
        :aria-pressed="poppedOut"
        aria-label="Pop the output out into its own window"
        :title="popoutBlocked ? 'The browser blocked the window: allow pop-ups for this site, then try again' : poppedOut ? 'Close the output window' : 'Pop out: the output in its own window, for a projector or a second screen'"
        @click.stop="togglePopout"
      >
        <ExternalLink :size="12" />
      </button>
      <button
        type="button"
        class="footer-btn nodrag"
        aria-label="Perform: the output beside the Control Panel, fullscreen"
        title="Perform: the output beside the Control Panel, fullscreen (Esc to return)"
        @click.stop="startPerform"
      >
        <Presentation :size="12" />
      </button>
      <span class="resolution-text">
        {{ inputResolution.w > 0 ? `${inputResolution.w}×${inputResolution.h}` : '—' }}
        · {{ size.w }}×{{ size.h }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.main-output-node {
  min-width: 200px;
  background: var(--color-neutral-900);
  border: 2px solid var(--color-primary-400);
  border-radius: var(--radius-default);
  box-shadow: 4px 4px 0 0 var(--color-primary-300);
  font-family: var(--font-mono);
  transition: box-shadow var(--transition-fast), border-color var(--transition-fast);
  display: inline-block;
}

.main-output-node.selected {
  border-color: var(--color-primary-300);
  box-shadow: 6px 6px 0 0 var(--color-primary-200);
}

.main-output-node.resizing {
  user-select: none;
}

.node-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  background: var(--color-primary-600);
  border-bottom: 1px solid var(--color-primary-400);
  border-left: 3px solid var(--color-primary-300);
  border-radius: var(--radius-default) var(--radius-default) 0 0;
}

.node-title {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: white;
}

.reset-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  background: rgba(255, 255, 255, 0.1);
  border: none;
  border-radius: 2px;
  color: white;
  cursor: pointer;
  transition: background var(--transition-fast);
}
.reset-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.preview-area {
  position: relative;
  padding: var(--space-2);
}

.preview-canvas {
  display: block;
  background: #000;
  border: 1px solid var(--color-neutral-700);
  image-rendering: auto;
}

.input-port {
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.port-label {
  font-size: 10px;
  color: var(--color-neutral-400);
  margin-left: var(--space-3);
}

.resize-handle {
  position: absolute;
  right: var(--space-2);
  bottom: var(--space-2);
  width: 16px;
  height: 16px;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  color: var(--color-neutral-400);
  cursor: nwse-resize;
  border-radius: 2px;
  opacity: 0.65;
  transition: opacity var(--transition-fast), color var(--transition-fast);
}
.resize-handle:hover {
  opacity: 1;
  color: var(--color-primary-300);
}

.node-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-800);
  border-top: 1px solid var(--color-neutral-700);
  border-radius: 0 0 var(--radius-default) var(--radius-default);
}

.status-text {
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  color: var(--color-success);
}

.awake-btn {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  margin-right: auto;
  color: var(--color-neutral-500);
  background: none;
  border: 1px solid transparent;
  cursor: pointer;
}

.awake-btn:hover {
  color: var(--color-neutral-300);
}

.awake-btn.on {
  color: var(--color-primary-300);
  border-color: var(--color-neutral-600);
}

.awake-btn.granted {
  color: var(--color-success);
}

.footer-btn {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  color: var(--color-neutral-500);
  background: none;
  border: 1px solid transparent;
  cursor: pointer;
}

.footer-btn:hover {
  color: var(--color-neutral-300);
}

.footer-btn.active {
  color: var(--color-primary-300);
  border-color: var(--color-neutral-600);
}

.footer-btn:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}

.record-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  color: var(--color-neutral-500);
  background: none;
  border: 1px solid transparent;
  cursor: pointer;
  font-family: var(--font-mono);
  font-size: 10px;
}

.record-btn:hover {
  color: var(--color-neutral-300);
}

.record-btn.recording {
  color: var(--color-error-500);
  border-color: var(--color-neutral-600);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.record-btn:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}

.awake-btn:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}

.resolution-text {
  font-size: 10px;
  color: var(--color-neutral-500);
  white-space: nowrap;
}

/* Handle styles */
:deep(.port-handle) {
  width: var(--node-port-size) !important;
  height: var(--node-port-size) !important;
  border: 2px solid var(--color-neutral-900) !important;
  border-radius: var(--radius-full) !important;
}

:deep(.vue-flow__handle-left) {
  left: calc(var(--node-port-size) / -2 - 2px) !important;
}
</style>
