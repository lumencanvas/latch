/**
 * Main Output's Fullscreen button (node parity plan, 2.2): the output, and only the output, filling
 * the screen in the editor's own window. An overlay element shows the output surface (E9),
 * letterboxed to its shape so pointer positions map straight onto it (touches steer shaders), and
 * goes fullscreen in the click. Esc (or leaving fullscreen) removes it.
 */
import { attachPointerSurface } from '@/services/input/pointer'
import { peekOutputSurface, subscribeOutputSurface } from './surface'
import { fitRect } from './windows'

let current: { id: string; close: () => void } | null = null

export function isOutputFullscreen(id?: string): boolean {
  return !!current && (id === undefined || current.id === id)
}

/** Show output `id` fullscreen. Call inside a click: browsers only allow fullscreen from a gesture. */
export function showOutputFullscreen(id: string): void {
  current?.close()
  const overlay = document.createElement('div')
  overlay.className = 'latch-output-fullscreen'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-label', 'Output, fullscreen. Press Escape to leave.')
  Object.assign(overlay.style, {
    position: 'fixed', inset: '0', zIndex: '10000', background: '#000',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  })
  const canvas = document.createElement('canvas')
  canvas.style.display = 'block'
  canvas.style.touchAction = 'none'
  overlay.appendChild(canvas)
  document.body.appendChild(overlay)

  let lastSize = ''
  const draw = () => {
    const surface = peekOutputSurface(id)
    const has = !!surface?.hasFrame
    const fit = fitRect(has ? surface!.canvas.width / surface!.canvas.height : 16 / 9, overlay.clientWidth, overlay.clientHeight)
    const dpr = window.devicePixelRatio || 1
    const size = `${fit.width}x${fit.height}@${dpr}`
    if (size !== lastSize) {
      canvas.style.width = `${fit.width}px`
      canvas.style.height = `${fit.height}px`
      canvas.width = Math.max(1, Math.round(fit.width * dpr))
      canvas.height = Math.max(1, Math.round(fit.height * dpr))
      lastSize = size
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    if (has) {
      // drawImage composites: without the clear, a transparent part of the frame keeps the last one.
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(surface!.canvas, 0, 0, canvas.width, canvas.height)
    } else {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
  }
  const unsubscribe = subscribeOutputSurface(id, draw)
  const resize = new ResizeObserver(draw)
  resize.observe(overlay)
  const detachPointer = attachPointerSurface(canvas, 'main-output')

  // Capture phase: the editor's own shortcuts handle Escape too and would otherwise get it first.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    close()
  }
  const onFullscreenChange = () => {
    if (document.fullscreenElement !== overlay) close()
  }
  window.addEventListener('keydown', onKey, true)

  const close = () => {
    if (current?.close !== close) return
    current = null
    unsubscribe()
    resize.disconnect()
    detachPointer()
    window.removeEventListener('keydown', onKey, true)
    document.removeEventListener('fullscreenchange', onFullscreenChange)
    if (document.fullscreenElement === overlay) void document.exitFullscreen().catch(() => {})
    overlay.remove()
  }
  current = { id, close }
  draw()
  // Inside the click. If the browser refuses, the overlay still fills the window; Esc leaves.
  overlay.requestFullscreen?.().then(
    () => document.addEventListener('fullscreenchange', onFullscreenChange),
    () => {},
  )
}

export function closeOutputFullscreen(): void {
  current?.close()
}
