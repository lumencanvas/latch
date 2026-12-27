<script setup lang="ts">
/** An Oscilloscope's tile: its number's recent history, or its audio's waveform, drawn each frame while the flow runs. */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { PanelTileProps } from '@/components/controlPanel/panelTile'
import { useRuntimeStore } from '@/stores/runtime'

const props = defineProps<PanelTileProps>()
const runtime = useRuntimeStore()

const MAX_SCOPE_SAMPLES = 128
const canvas = ref<HTMLCanvasElement | null>(null)
const history: number[] = []
let frame: number | null = null

function draw() {
  const el = canvas.value
  const ctx = el?.getContext('2d')
  if (!el || !ctx) return
  const { width, height } = el

  // Clear with dark background
  ctx.fillStyle = '#0a0a0a'
  ctx.fillRect(0, 0, width, height)

  // Draw grid
  ctx.strokeStyle = '#1a3a1a'
  ctx.lineWidth = 1

  // Horizontal center line
  ctx.beginPath()
  ctx.moveTo(0, height / 2)
  ctx.lineTo(width, height / 2)
  ctx.stroke()

  // Vertical divisions
  for (let i = 0; i < 8; i++) {
    const x = (width / 8) * i
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, height)
    ctx.stroke()
  }

  // Get data from runtime
  const metrics = runtime.nodeMetrics.get(props.node.id)
  const mode = metrics?.outputValues?.['_mode'] as string ?? 'signal'
  const waveform = metrics?.outputValues?.['_input_waveform'] as number[] | null
  const inputValue = (metrics?.outputValues?.['_input_signal'] as number) ?? 0

  if (mode === 'audio' && waveform && waveform.length > 0) {
    // Audio waveform mode - draw full waveform from Tone.js analyzer
    ctx.strokeStyle = '#3b82f6'
    ctx.lineWidth = 2
    ctx.beginPath()

    const step = width / waveform.length
    for (let i = 0; i < waveform.length; i++) {
      const x = i * step
      const y = height / 2 - (waveform[i] * (height / 2 - 4))

      if (i === 0) {
        ctx.moveTo(x, y)
      } else {
        ctx.lineTo(x, y)
      }
    }

    ctx.stroke()

    // Glow effect
    ctx.shadowColor = '#3b82f6'
    ctx.shadowBlur = 4
    ctx.stroke()
    ctx.shadowBlur = 0

    // Display mode indicator
    ctx.fillStyle = '#3b82f6'
    ctx.font = '10px monospace'
    ctx.fillText('AUDIO', 4, 12)
  } else {
    // Number signal mode - accumulate history
    history.push(inputValue)
    if (history.length > MAX_SCOPE_SAMPLES) {
      history.shift()
    }

    // Draw waveform from history
    if (history.length > 1) {
      ctx.strokeStyle = '#3b82f6'
      ctx.lineWidth = 2
      ctx.beginPath()

      const step = width / MAX_SCOPE_SAMPLES

      for (let i = 0; i < history.length; i++) {
        const x = i * step
        const y = height / 2 - (history[i] * (height / 2 - 4))

        if (i === 0) {
          ctx.moveTo(x, y)
        } else {
          ctx.lineTo(x, y)
        }
      }

      ctx.stroke()

      // Glow effect
      ctx.shadowColor = '#3b82f6'
      ctx.shadowBlur = 4
      ctx.stroke()
      ctx.shadowBlur = 0
    }

    // Display current value
    ctx.fillStyle = '#3b82f6'
    ctx.font = '10px monospace'
    ctx.fillText(`${inputValue.toFixed(3)}`, 4, 12)
  }
}

function loop() {
  draw()
  frame = runtime.isRunning ? requestAnimationFrame(loop) : null
}

function stop() {
  if (frame !== null) cancelAnimationFrame(frame)
  frame = null
}

watch(() => runtime.isRunning, (running) => {
  if (!running) stop()
  else frame ??= requestAnimationFrame(loop)
})
onMounted(() => { if (runtime.isRunning) frame ??= requestAnimationFrame(loop) })
onUnmounted(stop)
</script>

<template>
  <canvas
    ref="canvas"
    class="scope-canvas"
    :width="Math.max(40, width - 2)"
    :height="Math.max(24, height - 2)"
  />
</template>

<style scoped>
.scope-canvas {
  border: 1px solid #333;
  border-radius: 4px;
  background: #0a0a0a;
  max-width: 100%;
}
</style>
