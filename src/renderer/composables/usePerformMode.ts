/**
 * Perform mode (2.2): Main Output's Perform button shows the output large beside the Control
 * Panel, fullscreen; Esc, or leaving fullscreen, returns to the editor (in the player, Esc just
 * leaves fullscreen). Out of ControlPanelView (refactor 3.5).
 */
import { ref, computed, watch, nextTick, onMounted, onUnmounted, useTemplateRef } from 'vue'
import { useUIStore } from '@/stores/ui'
import { attachPointerSurface } from '@/services/input/pointer'
import { drawOutputSurface, peekOutputSurface, subscribeOutputSurface } from '@/services/output/surface'
import { fitRect } from '@/services/output/windows'

export interface PerformModeOptions {
  /** In the standalone player there is no editor to return to (read when needed, like the prop). */
  player: () => boolean
  goToEditor: () => void
}

export function usePerformMode(opts: PerformModeOptions) {
  const uiStore = useUIStore()
  const goToEditor = opts.goToEditor

  // ── Perform mode (2.2): Main Output's Perform button shows the output large beside the panel,
  // fullscreen; Esc, or leaving fullscreen, returns to the editor.
  const performId = computed(() => uiStore.performOutputId)
  // The view's `ref="performPaneRef"` / `ref="performCanvasRef"`, bound by key.
  const performPaneRef = useTemplateRef<HTMLElement>('performPaneRef')
  const performCanvasRef = useTemplateRef<HTMLCanvasElement>('performCanvasRef')
  const performHintHidden = ref(false)
  let performTeardown: (() => void) | null = null

  function drawPerform(): void {
    const id = performId.value
    const pane = performPaneRef.value
    const canvas = performCanvasRef.value
    if (!id || !pane || !canvas) return
    const surface = peekOutputSurface(id)
    const fit = fitRect(surface?.hasFrame ? surface.canvas.width / surface.canvas.height : 16 / 9, pane.clientWidth, pane.clientHeight)
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(fit.width * dpr))
    const h = Math.max(1, Math.round(fit.height * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      canvas.style.width = `${fit.width}px`
      canvas.style.height = `${fit.height}px`
    }
    drawOutputSurface(id, canvas, dpr)
  }

  function setUpPerform(): void {
    performTeardown?.()
    performTeardown = null
    const id = performId.value
    const pane = performPaneRef.value
    const canvas = performCanvasRef.value
    if (!id || !pane || !canvas) return
    const unsubscribe = subscribeOutputSurface(id, drawPerform)
    const observer = new ResizeObserver(drawPerform)
    observer.observe(pane)
    const detachPointer = attachPointerSurface(canvas, 'control-panel')
    // Capture phase, so tile shortcuts that use Escape don't swallow it first.
    // The player has nowhere to return to: there Escape just leaves fullscreen (the browser's own).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || opts.player()) return
      e.stopPropagation()
      exitPerform()
    }
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && !opts.player()) exitPerform()
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('fullscreenchange', onFullscreenChange)
    performHintHidden.value = false
    const hintTimer = setTimeout(() => (performHintHidden.value = true), 3000)
    drawPerform()
    performTeardown = () => {
      unsubscribe()
      observer.disconnect()
      detachPointer()
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      clearTimeout(hintTimer)
    }
  }

  function exitPerform(): void {
    if (!uiStore.performOutputId) return
    uiStore.endPerform()
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    goToEditor()
  }

  watch(performId, () => nextTick(setUpPerform))

  onMounted(() => {
    if (performId.value) nextTick(setUpPerform)
  })
  onUnmounted(() => {
    performTeardown?.()
    // Leaving the panel any other way also ends perform mode.
    if (uiStore.performOutputId) uiStore.endPerform()
  })

  return { performId, performPaneRef, performCanvasRef, performHintHidden, exitPerform }
}
