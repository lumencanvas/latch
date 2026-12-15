/**
 * Output windows (node parity plan, 2.2): one window per Output Window node, showing that node's
 * output surface (E9) on another screen, a projector or a second monitor.
 *
 * The window is `output.html`, a same-origin page with no script of its own. LATCH's COOP
 * `same-origin` keeps the opener link for a same-origin popup served with the same headers, so the
 * editor draws into the window's canvas on the *window's* animation frames: they keep running when
 * the editor is covered or minimised, and each one also drives an engine frame (`engine.tick()`,
 * E10) while the editor's own loop is paused. Windows survive Stop (reopening needs a click) and
 * close when their node is deleted or the editor goes away. The desktop app allows exactly this
 * page as a popup (`src/main/security.ts`).
 */
import { defineLifecycle } from '@/engine/nodeState'
import { attachPointerSurface } from '@/services/input/pointer'
import { peekOutputSurface } from './surface'
import { holdScreenAwake } from './wakeLock'

export const OUTPUT_PAGE = 'output.html'

/** A screen's area in desktop coordinates (Window Management API `ScreenDetailed`). */
export interface ScreenArea {
  left: number
  top: number
  width: number
  height: number
  label?: string
}

export interface OpenOptions {
  /** Where to put the window; the editor's screen when omitted. */
  screen?: ScreenArea | null
  /** Fill the screen: real fullscreen in the desktop app, a screen-sized window in a browser. */
  fullscreen?: boolean
  keepAwake?: boolean
}

export type OpenResult = 'opened' | 'focused' | 'blocked'

interface OutputWindow {
  win: Window
  canvas: HTMLCanvasElement | null
  raf: number | null
  lastVersion: number
  lastSize: string
  cleanups: Array<() => void>
}

const windows = new Map<string, OutputWindow>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((fn) => fn())

/** Engine hooks, loaded lazily: this module is imported by a node file, which can't pull the engine in eagerly. */
let engineHooks: Promise<{ tick: () => void; keepAwake: (reason: string) => () => void }> | null = null
function engine() {
  engineHooks ??= import('@/engine/ExecutionEngine').then((m) => {
    const e = m.getExecutionEngine()
    return { tick: () => void e.tick(), keepAwake: (r: string) => e.keepAwake(r) }
  })
  return engineHooks
}

export function isOutputWindowOpen(id: string): boolean {
  const w = windows.get(id)
  return !!w && !w.win.closed
}

export function onOutputWindowsChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The page URL for output `id`. `fullscreen` tells the desktop app to open it fullscreen. */
export function outputPageUrl(id: string, fullscreen: boolean, base = location.href): string {
  const url = new URL(`${import.meta.env.BASE_URL}${OUTPUT_PAGE}`, base)
  url.searchParams.set('id', id)
  if (fullscreen) url.searchParams.set('fullscreen', '1')
  return url.toString()
}

/** `window.open` features placing the window on `screen` (or a 16:9 window here). */
export function windowFeatures(o: OpenOptions): string {
  const s = o.screen
  if (!s) return 'popup,width=960,height=540'
  if (o.fullscreen) return `popup,left=${s.left},top=${s.top},width=${s.width},height=${s.height}`
  const w = Math.round(s.width * 0.6)
  const h = Math.round(s.height * 0.6)
  return `popup,left=${Math.round(s.left + (s.width - w) / 2)},top=${Math.round(s.top + (s.height - h) / 2)},width=${w},height=${h}`
}

/** The largest `aspect` rectangle inside `w` × `h`. */
export function fitRect(aspect: number, w: number, h: number): { width: number; height: number } {
  if (!(aspect > 0) || w <= 0 || h <= 0) return { width: w, height: h }
  return w / h > aspect ? { width: Math.round(h * aspect), height: h } : { width: w, height: Math.round(w / aspect) }
}

/**
 * Open (or focus) the window for output `id`. Call inside a click: browsers only allow popups
 * during a user gesture. 'blocked' means the browser refused.
 */
export function openOutputWindow(id: string, o: OpenOptions = {}): OpenResult {
  const existing = windows.get(id)
  if (existing && !existing.win.closed) {
    existing.win.focus()
    return 'focused'
  }
  if (existing) closeEntry(id)
  const win = window.open(outputPageUrl(id, !!o.fullscreen), `latch-output-${id}`, windowFeatures(o))
  if (!win) return 'blocked'
  const entry: OutputWindow = { win, canvas: null, raf: null, lastVersion: -1, lastSize: '', cleanups: [] }
  windows.set(id, entry)
  notify()
  waitForPage(id, entry, o)
  return 'opened'
}

/** Close output `id`'s window, if open. */
export function closeOutputWindow(id: string): void {
  const entry = windows.get(id)
  if (!entry) return
  try {
    entry.win.close()
  } catch {
    /* already gone */
  }
  closeEntry(id)
}

function closeEntry(id: string): void {
  const entry = windows.get(id)
  if (!entry) return
  windows.delete(id)
  if (entry.raf !== null) {
    try {
      entry.win.cancelAnimationFrame(entry.raf)
    } catch {
      /* window closed */
    }
  }
  for (const fn of entry.cleanups.splice(0)) {
    try {
      fn()
    } catch {
      /* best effort */
    }
  }
  notify()
}

/** The new window starts on about:blank; set up once our page (its canvas) is there. */
function waitForPage(id: string, entry: OutputWindow, o: OpenOptions): void {
  const started = Date.now()
  const poll = () => {
    if (windows.get(id) !== entry) return
    if (entry.win.closed) return closeEntry(id)
    let canvas: HTMLCanvasElement | null
    try {
      canvas = entry.win.document.getElementById('output') as HTMLCanvasElement | null
    } catch {
      // Not same-origin (shouldn't happen): give up rather than spin.
      return closeOutputWindow(id)
    }
    if (canvas && entry.win.document.readyState !== 'loading') return setUp(id, entry, canvas, o)
    if (Date.now() - started > 10_000) return closeOutputWindow(id)
    setTimeout(poll, 30)
  }
  poll()
}

function setUp(id: string, entry: OutputWindow, canvas: HTMLCanvasElement, o: OpenOptions): void {
  const { win } = entry
  const doc = win.document
  entry.canvas = canvas
  doc.title = 'LATCH Output'

  // Drawing and engine frames on this window's animation frames.
  let tick: (() => void) | null = null
  void engine().then((e) => {
    if (windows.get(id) !== entry) return
    tick = e.tick
    entry.cleanups.push(e.keepAwake('output window'))
  })
  const frame = () => {
    if (win.closed) return closeEntry(id)
    draw(id, entry)
    tick?.()
    entry.raf = win.requestAnimationFrame(frame)
  }
  entry.raf = win.requestAnimationFrame(frame)

  // Touches and the mouse over the window steer shaders like the preview does (E7).
  entry.cleanups.push(attachPointerSurface(canvas, 'output-window'))

  // Fullscreen with a double-click or F (a browser only allows it from a gesture in this window).
  const toggleFullscreen = () => {
    if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => {})
    else void doc.documentElement.requestFullscreen().catch(() => {})
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'f' || e.key === 'F') toggleFullscreen()
  }
  doc.addEventListener('dblclick', toggleFullscreen)
  doc.addEventListener('keydown', onKey)

  // Hide the cursor when it rests; show a hint at first.
  const hint = doc.getElementById('hint')
  let idleTimer = 0
  const wake = () => {
    doc.body.classList.remove('idle')
    win.clearTimeout(idleTimer)
    idleTimer = win.setTimeout(() => doc.body.classList.add('idle'), 2000)
  }
  doc.addEventListener('pointermove', wake)
  wake()
  if (hint && !doc.fullscreenElement) {
    hint.textContent = 'Double-click or press F for fullscreen'
    hint.classList.remove('hidden')
    win.setTimeout(() => hint.classList.add('hidden'), 3000)
  }

  if (o.keepAwake) entry.cleanups.push(holdWindowAwake(win))

  // The person closed the window.
  const onHide = () => closeEntry(id)
  win.addEventListener('pagehide', onHide)
  const closedCheck = setInterval(() => {
    if (win.closed) closeEntry(id)
  }, 1000)
  entry.cleanups.push(() => {
    clearInterval(closedCheck)
    try {
      doc.removeEventListener('dblclick', toggleFullscreen)
      doc.removeEventListener('keydown', onKey)
      doc.removeEventListener('pointermove', wake)
      win.removeEventListener('pagehide', onHide)
    } catch {
      /* window closed */
    }
  })
  notify()
}

/** Copy the surface into the window, letterboxed to the output's shape, only when something changed. */
function draw(id: string, entry: OutputWindow): void {
  const canvas = entry.canvas
  if (!canvas) return
  const win = entry.win
  const surface = peekOutputSurface(id)
  const has = !!surface?.hasFrame
  const aspect = has ? surface!.canvas.width / surface!.canvas.height : 16 / 9
  // The canvas itself is the output's shape, so pointer positions map straight onto the output.
  const fit = fitRect(aspect, win.innerWidth, win.innerHeight)
  const dpr = win.devicePixelRatio || 1
  const size = `${fit.width}x${fit.height}@${dpr}`
  if (size !== entry.lastSize) {
    canvas.style.width = `${fit.width}px`
    canvas.style.height = `${fit.height}px`
    canvas.width = Math.max(1, Math.round(fit.width * dpr))
    canvas.height = Math.max(1, Math.round(fit.height * dpr))
    entry.lastSize = size
    entry.lastVersion = -1
  }
  const version = has ? surface!.version : -2
  if (version === entry.lastVersion) return
  entry.lastVersion = version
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

/**
 * Keep the display on while the window is open: the desktop app's blocker, or the window's own
 * Screen Wake Lock in a browser (asked for again whenever the window becomes visible).
 */
function holdWindowAwake(win: Window): () => void {
  const desktop = (window as unknown as { electronAPI?: { power?: unknown } }).electronAPI?.power
  if (desktop) return holdScreenAwake()
  type Sentinel = { release(): Promise<void> }
  const wl = (win.navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<Sentinel> } }).wakeLock
  if (!wl) return () => {}
  let sentinel: Sentinel | null = null
  let held = true
  const request = () => {
    if (!held || win.document.visibilityState !== 'visible') return
    wl.request('screen').then(
      (s) => {
        if (held) sentinel = s
        else void s.release()
      },
      () => {},
    )
  }
  win.document.addEventListener('visibilitychange', request)
  request()
  return () => {
    held = false
    void sentinel?.release().catch(() => {})
    try {
      win.document.removeEventListener('visibilitychange', request)
    } catch {
      /* window closed */
    }
  }
}

/** Screens for placing a window (Window Management API); null where unsupported or refused. */
export async function getScreens(): Promise<{ current: ScreenArea; others: ScreenArea[] } | null> {
  const w = window as unknown as {
    getScreenDetails?: () => Promise<{
      currentScreen: ScreenArea & { availLeft: number; availTop: number }
      screens: Array<ScreenArea & { availLeft: number; availTop: number }>
    }>
  }
  if (typeof w.getScreenDetails !== 'function') return null
  try {
    const d = await w.getScreenDetails()
    const area = (s: ScreenArea & { availLeft: number; availTop: number }): ScreenArea => ({ left: s.availLeft, top: s.availTop, width: s.width, height: s.height, label: s.label })
    return { current: area(d.currentScreen), others: d.screens.filter((s) => s !== d.currentScreen).map(area) }
  } catch {
    return null
  }
}

// Windows survive Stop; they close when their node is deleted, and when the editor goes away
// (a reloaded editor can't reach them again).
defineLifecycle({
  label: 'output-windows',
  gc: (valid) => {
    for (const id of [...windows.keys()]) if (!valid.has(id)) closeOutputWindow(id)
  },
})
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const id of [...windows.keys()]) closeOutputWindow(id)
  })
}

/** Test and browser-check seam: the open window for output `id`. */
export function _outputWindowFor(id: string): Window | null {
  return windows.get(id)?.win ?? null
}

/** Test seam. */
export function _resetOutputWindows(): void {
  for (const id of [...windows.keys()]) closeEntry(id)
}
