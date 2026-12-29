<script setup lang="ts">
/**
 * Perform mode's output, large beside the Control Panel, fullscreen (Main Output's Perform button).
 * Escape, or leaving fullscreen, ends it and goes back to the editor. In the player there's no editor to
 * go back to: Escape leaves fullscreen, as the browser does by itself.
 */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { attachPointerSurface } from '@/services/input/pointer'
import { showOutputFullscreen } from '@/services/output/fullscreen'
import { drawOutputSurface, peekOutputSurface, subscribeOutputSurface } from '@/services/output/surface'
import { fitRect } from '@/services/output/windows'
import { useUIStore } from '@/stores/ui'

const props = defineProps<{ outputId: string; player: boolean; kiosk: boolean }>()
const emit = defineEmits<{ leave: [] }>()

const ui = useUIStore()
const pane = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const hintHidden = ref(false)

/** The picture as large as fits, at the screen's own pixels. */
function draw(): void {
  const el = canvas.value
  if (!el || !pane.value) return
  const surface = peekOutputSurface(props.outputId)
  const fit = fitRect(surface?.hasFrame ? surface.canvas.width / surface.canvas.height : 16 / 9, pane.value.clientWidth, pane.value.clientHeight)
  const dpr = window.devicePixelRatio || 1
  const w = Math.max(1, Math.round(fit.width * dpr))
  const h = Math.max(1, Math.round(fit.height * dpr))
  if (el.width !== w || el.height !== h) {
    el.width = w
    el.height = h
    el.style.width = `${fit.width}px`
    el.style.height = `${fit.height}px`
  }
  drawOutputSurface(props.outputId, el, dpr)
}

function leave(): void {
  if (!ui.performOutputId) return
  ui.endPerform()
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  emit('leave')
}
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || props.player) return
  e.stopPropagation()
  leave()
}
function onFullscreenChange(): void {
  if (!document.fullscreenElement && !props.player) leave()
}

let cleanUp: Array<() => void> = []
function stop(): void {
  for (const f of cleanUp.splice(0)) f()
}
function start(): void {
  stop()
  if (!pane.value || !canvas.value) return
  const observer = new ResizeObserver(draw)
  observer.observe(pane.value)
  hintHidden.value = false
  const hint = setTimeout(() => (hintHidden.value = true), 3000)
  cleanUp = [
    subscribeOutputSurface(props.outputId, draw),
    attachPointerSurface(canvas.value, 'control-panel'),
    () => observer.disconnect(),
    () => clearTimeout(hint),
  ]
  draw()
}
watch(() => props.outputId, start, { flush: 'post' })

onMounted(() => {
  start()
  // Capture phase, so tile shortcuts that use Escape don't swallow it first.
  window.addEventListener('keydown', onKey, true)
  document.addEventListener('fullscreenchange', onFullscreenChange)
})
onUnmounted(() => {
  stop()
  window.removeEventListener('keydown', onKey, true)
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  // Leaving the panel any other way ends it too.
  if (ui.performOutputId) ui.endPerform()
})
</script>

<template>
  <div
    ref="pane"
    class="perform-output"
  >
    <canvas
      ref="canvas"
      class="perform-canvas"
      aria-label="Output"
    />
    <template v-if="kiosk" />
    <button
      v-else-if="player"
      class="perform-fullscreen"
      title="Fill the screen with the output (Escape leaves)"
      @click="showOutputFullscreen(outputId)"
    >
      Fullscreen
    </button>
    <p
      v-else
      class="perform-hint"
      :class="{ hidden: hintHidden }"
      role="status"
    >
      Perform mode. Press Escape to return to the editor.
    </p>
  </div>
</template>

<style scoped>
.perform-output {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
}

.perform-canvas {
  display: block;
  touch-action: none;
}

.perform-hint {
  position: absolute;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  margin: 0;
  padding: 6px 12px;
  border-radius: 4px;
  font-size: 13px;
  color: #ddd;
  background: rgba(0, 0, 0, 0.7);
  transition: opacity 0.6s;
  pointer-events: none;
}

.perform-hint.hidden {
  opacity: 0;
}

.perform-fullscreen {
  position: absolute;
  top: 12px;
  right: 12px;
  padding: 6px 12px;
  border: 1px solid #444;
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  color: #ddd;
  background: rgba(0, 0, 0, 0.6);
  cursor: pointer;
  opacity: 0.6;
  transition: opacity 0.2s;
}

.perform-fullscreen:hover,
.perform-fullscreen:focus-visible {
  opacity: 1;
}
</style>
