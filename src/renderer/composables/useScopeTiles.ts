/**
 * Oscilloscope tiles: each draws its node's signal (a scrolling history) or audio waveform on its
 * canvas, every animation frame while the flow runs. Out of ControlPanelView (refactor 3.5).
 */
import { ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useRuntimeStore } from '@/stores/runtime'

export function useScopeTiles() {
  const runtimeStore = useRuntimeStore()

  // Oscilloscope state
  const scopeCanvases = ref<Map<string, HTMLCanvasElement>>(new Map())
  const scopeHistories = ref<Map<string, number[]>>(new Map())
  const MAX_SCOPE_SAMPLES = 128
  let scopeAnimationFrame: number | null = null

  function registerScopeCanvas(nodeId: string, canvas: HTMLCanvasElement | null) {
    if (canvas) {
      scopeCanvases.value.set(nodeId, canvas)
      if (!scopeHistories.value.has(nodeId)) {
        scopeHistories.value.set(nodeId, [])
      }
    } else {
      scopeCanvases.value.delete(nodeId)
    }
  }

  function updateScopes() {
    for (const [nodeId, canvas] of scopeCanvases.value) {
      const ctx = canvas.getContext('2d')
      if (!ctx) continue

      const width = canvas.width
      const height = canvas.height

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
      const metrics = runtimeStore.nodeMetrics.get(nodeId)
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
        const history = scopeHistories.value.get(nodeId) ?? []
        history.push(inputValue)
        if (history.length > MAX_SCOPE_SAMPLES) {
          history.shift()
        }
        scopeHistories.value.set(nodeId, history)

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

    if (runtimeStore.isRunning) {
      scopeAnimationFrame = requestAnimationFrame(updateScopes)
    }
  }

  function startScopeLoop() {
    if (scopeAnimationFrame === null && runtimeStore.isRunning) {
      scopeAnimationFrame = requestAnimationFrame(updateScopes)
    }
  }

  function stopScopeLoop() {
    if (scopeAnimationFrame !== null) {
      cancelAnimationFrame(scopeAnimationFrame)
      scopeAnimationFrame = null
    }
  }

  watch(() => runtimeStore.isRunning, (running) => {
    if (running) {
      startScopeLoop()
    } else {
      stopScopeLoop()
    }
  })

  onMounted(() => {
    if (runtimeStore.isRunning) {
      nextTick(() => {
        startScopeLoop()
      })
    }
  })
  onUnmounted(stopScopeLoop)

  return { registerScopeCanvas }
}
