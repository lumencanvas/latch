import { app, Menu, screen, type BrowserWindow, type Input } from 'electron'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { handleTrusted } from './security'
import { setKeepAwake } from './power'
import { setRememberedDevicesGranted } from './devices'
import { isPlaying, kill, play, playerPath, stop } from './player'

/**
 * Kiosk mode and its watchdog (decision 37, installations plan 1.13.0 / K1). A flow plays with its
 * Main Output filling one display, the machine kept awake, and nothing a visitor can press to quit
 * it. It starts from Settings → Kiosk ("start now", or at every launch) or from the launch flag
 * `--kiosk [flow name or id]`.
 *
 * - **Leaving it:** only by holding Ctrl+Shift+Q (⌘⇧Q on a Mac) for two seconds. Quit, close,
 *   reload and Escape keys are swallowed while it runs. A system shutdown or logout still quits.
 * - **The watchdog:** the page reports each second that the engine is still making frames. A
 *   crashed page, or ten seconds without a frame, reloads it and the kiosk plays again. Five
 *   restarts in ten minutes and it stops trying, leaves kiosk mode and says why.
 * - **Devices:** remembered serial and HID devices are granted only while it runs (devices.ts).
 * - **Natively**, when Settings says so: the flow plays in `latch` (player.ts), whose window keeps
 *   the same rules (`native/crates/latch-cli/src/kiosk.rs`), and the editor's window is hidden. The
 *   page only hands the flow over; the watchdog starts `latch` again, not the page.
 *
 * The renderer opens and plays the flow (it owns the library); main only names it. The renderer can
 * read the state, change the settings, start the kiosk and report a beat or a problem. It can't end
 * kiosk mode except by reporting a problem, and it never passes a path or a URL.
 */

export interface KioskSettings {
  /** The flow, by id. */
  flowId: string | null
  /** Its name when chosen, to show in Settings if the id is gone. */
  flowName: string
  /** Electron display id; the primary display when null or gone. */
  displayId: number | null
  /** Start kiosk mode whenever the app starts. */
  startAtLaunch: boolean
  /** Open the app at login (macOS and Windows). */
  openAtLogin: boolean
  /** Play it in the native player rather than the page. */
  native: boolean
}

export interface KioskDisplay {
  id: number
  label: string
  primary: boolean
  width: number
  height: number
}

export interface KioskState {
  active: boolean
  /** The flow to play: an id or a name (from the launch flag). */
  flow: string | null
  /** It plays in the native player: the page hands the flow over rather than playing it. */
  native: boolean
  /** Why kiosk mode ended by itself, if it did. */
  gaveUp: string | null
  restarts: number
  settings: KioskSettings
  displays: KioskDisplay[]
  canOpenAtLogin: boolean
  /** This app has a native player. */
  canPlayNatively: boolean
}

export const STALL_MS = 10_000
/** After a start or reload, the page has this long to play before it counts as stalled. */
export const FIRST_BEAT_MS = 30_000
export const CHECK_EVERY_MS = 2_000
export const EXIT_HOLD_MS = 2_000
export const MAX_RESTARTS = 5
/** Before the native player is started again. */
export const RELAUNCH_MS = 2_000
export const RESTART_WINDOW_MS = 10 * 60_000

const DEFAULTS: KioskSettings = { flowId: null, flowName: '', displayId: null, startAtLaunch: false, openAtLogin: false, native: false }

let settings: KioskSettings | null = null
let file = ''
let win: BrowserWindow | null = null
let active = false
let flow: string | null = null
let native = false
/** What the page handed over for the native player, kept to start it again. */
let show: unknown = null
let gaveUp: string | null = null
let restarts: number[] = []
let lastBeat = 0
let beatDeadline = 0
let restarting = false
let quitting = false
let holdTimer: ReturnType<typeof setTimeout> | null = null
let checkTimer: ReturnType<typeof setInterval> | null = null
let savedMenu: Menu | null = null
let now: () => number = () => Date.now()

function settingsPath(): string {
  if (!file) file = join(app.getPath('userData'), 'kiosk.json')
  return file
}

/** Settings from anything: unknown fields dropped, wrong types replaced by the defaults. */
export function cleanSettings(raw: unknown, base: KioskSettings = DEFAULTS): KioskSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const id = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 128 ? v : null)
  return {
    flowId: 'flowId' in r ? id(r.flowId) : base.flowId,
    flowName: typeof r.flowName === 'string' ? r.flowName.slice(0, 200) : base.flowName,
    displayId: 'displayId' in r ? (Number.isInteger(r.displayId) ? (r.displayId as number) : null) : base.displayId,
    startAtLaunch: typeof r.startAtLaunch === 'boolean' ? r.startAtLaunch : base.startAtLaunch,
    openAtLogin: typeof r.openAtLogin === 'boolean' ? r.openAtLogin : base.openAtLogin,
    native: typeof r.native === 'boolean' ? r.native : base.native,
  }
}

export function kioskSettings(): KioskSettings {
  if (settings) return settings
  try {
    settings = cleanSettings(JSON.parse(readFileSync(settingsPath(), 'utf8')))
  } catch {
    settings = { ...DEFAULTS }
  }
  return settings
}

function saveSettings(next: KioskSettings): void {
  settings = next
  try {
    mkdirSync(dirname(settingsPath()), { recursive: true })
    writeFileSync(settingsPath(), JSON.stringify(next, null, 2))
  } catch (e) {
    console.warn('[kiosk] could not save settings:', e)
  }
}

/** `--kiosk`, `--kiosk <flow>` or `--kiosk=<flow>` in the launch arguments. */
export function kioskArg(argv: readonly string[]): { on: boolean; flow: string | null } {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--kiosk') {
      const next = argv[i + 1]
      return { on: true, flow: next && !next.startsWith('-') ? next.slice(0, 200) : null }
    }
    if (a.startsWith('--kiosk=')) return { on: true, flow: a.slice(8).slice(0, 200) || null }
  }
  return { on: false, flow: null }
}

const canOpenAtLogin = () => process.platform === 'darwin' || process.platform === 'win32'

function displays(): KioskDisplay[] {
  const primary = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: d.label || `Display ${i + 1}`,
    primary: d.id === primary,
    width: d.size.width,
    height: d.size.height,
  }))
}

export function kioskState(): KioskState {
  return {
    active,
    flow,
    native,
    gaveUp,
    restarts: restarts.length,
    settings: kioskSettings(),
    displays: displays(),
    canOpenAtLogin: canOpenAtLogin(),
    canPlayNatively: playerPath() !== null,
  }
}

function publish(): void {
  const wc = win?.webContents
  if (wc && !wc.isDestroyed()) wc.send('kiosk:changed', kioskState())
}

/** Keys that would quit, close, reload or leave the performance. */
export function blockedKey(input: Pick<Input, 'key' | 'control' | 'meta' | 'alt' | 'shift'>): boolean {
  const key = input.key.toLowerCase()
  const cmd = input.control || input.meta
  if (cmd && ['q', 'w', 'r', 'm', 'h', 'n', 't'].includes(key)) return true
  if (input.alt && key === 'f4') return true
  return key === 'escape' || key === 'f5' || key === 'f11' || key === 'f12'
}

/** The exit chord: Ctrl+Shift+Q or ⌘⇧Q. */
export function isExitChord(input: Pick<Input, 'key' | 'control' | 'meta' | 'shift'>): boolean {
  return input.key.toLowerCase() === 'q' && input.shift && (input.control || input.meta)
}

function onInput(event: Electron.Event, input: Input): void {
  if (!active) return
  if (input.type === 'keyDown' && isExitChord(input)) {
    event.preventDefault()
    if (!holdTimer) holdTimer = setTimeout(() => exitKiosk(null), EXIT_HOLD_MS)
    return
  }
  if (input.type === 'keyUp' && holdTimer && (input.key.toLowerCase() === 'q' || ['Shift', 'Control', 'Meta'].includes(input.key))) {
    clearTimeout(holdTimer)
    holdTimer = null
  }
  if (blockedKey(input)) event.preventDefault()
}

function onClose(event: Electron.Event): void {
  if (active && !quitting) event.preventDefault()
}

function onGone(_event: Electron.Event, details: { reason: string }): void {
  const wc = win?.webContents
  if (!wc) return
  if (native) {
    // Only the hidden editor: the show goes on, and it's there again when the kiosk is left.
    if (!wc.isDestroyed()) wc.reload()
    return
  }
  if (restarting) {
    restarting = false
    reload()
    return
  }
  if (active && details.reason !== 'clean-exit') restart(`the page stopped (${details.reason})`)
}

/** Play what the page handed over in the native player, on the chosen display. */
function launch(): void {
  lastBeat = 0
  beatDeadline = now() + FIRST_BEAT_MS
  const { bounds } = chosenDisplay()
  const middle = { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) }
  void play(show, {
    // Windows' windows are placed in pixels, not in Electron's scaled ones.
    display: process.platform === 'win32' ? screen.dipToScreenPoint(middle) : middle,
    onBeat: kioskBeat,
    onEnd: playerEnded,
  })
}

function playerEnded(why: string | null): void {
  if (!active || !native) return
  lastBeat = 0
  if (restarting) {
    restarting = false
    nativeStage.begin()
  } else if (why === null) {
    // A person held the way out, in its own window.
    exitKiosk(null)
  } else restart(`the native player stopped (${why})`)
}

/** What plays the flow, as the watchdog sees it: gone or not, started again, ended by force. */
interface Stage { gone: () => boolean; begin: () => void; end: () => void }

const pageStage: Stage = {
  gone: () => win?.webContents.isCrashed() ?? true,
  begin: () => reload(),
  end: () => win?.webContents.forcefullyCrashRenderer(),
}
const nativeStage: Stage = {
  gone: () => !isPlaying(),
  begin: () => {
    // Nothing handed over yet: the page didn't get that far.
    if (show === null) return reload()
    beatDeadline = now() + FIRST_BEAT_MS
    // In a moment: what stopped it at once (a display still waking) mustn't use up its restarts.
    setTimeout(() => { if (active && native && !isPlaying()) launch() }, RELAUNCH_MS)
  },
  end: kill,
}

function reload(): void {
  const wc = win?.webContents
  if (!wc || wc.isDestroyed()) return
  lastBeat = 0
  beatDeadline = now() + FIRST_BEAT_MS
  wc.reload()
}

/** Count a restart; stop trying after too many. */
function restart(why: string): void {
  const t = now()
  restarts = [...restarts.filter((r) => t - r < RESTART_WINDOW_MS), t]
  if (restarts.length > MAX_RESTARTS) {
    const wasNative = native
    exitKiosk(`Kiosk mode stopped: ${why}, ${MAX_RESTARTS} restarts in ten minutes.`)
    // Back to a working page that can say why: a crashed one reloads, a stalled one is crashed
    // first (onGone reloads it). The native player's end left the page well.
    const wc = win?.webContents
    if (wc && !wc.isDestroyed() && !wasNative) {
      if (wc.isCrashed()) wc.reload()
      else {
        restarting = true
        wc.forcefullyCrashRenderer()
      }
    }
    return
  }
  console.warn(`[kiosk] restarting: ${why}`)
  if (!win || win.webContents.isDestroyed()) return
  const stage = native ? nativeStage : pageStage
  if (stage.gone()) stage.begin()
  else {
    restarting = true
    stage.end()
  }
}

/** The page's or the native player's beat: the engine made a frame in the last second. */
export function kioskBeat(): void {
  if (!active) return
  lastBeat = now()
  // The display blocker is released whenever the page reloads (power.ts), and the page is
  // reloaded at launch and on every restart: take it again.
  const wc = win?.webContents
  if (wc && !wc.isDestroyed()) setKeepAwake(wc, true)
}

/** Every couple of seconds: no frame for too long restarts the page. */
export function checkKiosk(): void {
  if (!active || restarting) return
  const t = now()
  if (lastBeat > 0 ? t - lastBeat > STALL_MS : t > beatDeadline) restart(lastBeat > 0 ? 'no frame for ten seconds' : "the flow didn't start")
}

function chosenDisplay() {
  return screen.getAllDisplays().find((d) => d.id === kioskSettings().displayId) ?? screen.getPrimaryDisplay()
}

function place(w: BrowserWindow): void {
  if (w.isFullScreen()) w.setFullScreen(false)
  w.setBounds(chosenDisplay().bounds)
  w.setKiosk(true)
}

/** Start kiosk mode with `flowRef` (an id or a name). */
export function startKiosk(flowRef: string | null): KioskState {
  const w = win
  if (!w || w.isDestroyed()) return kioskState()
  // Already running: starting again would save the removed menu as the one to restore.
  if (active) return kioskState()
  flow = flowRef ?? kioskSettings().flowId
  if (!flow) {
    gaveUp = 'Choose the flow for kiosk mode in Settings → Kiosk.'
    publish()
    return kioskState()
  }
  active = true
  native = kioskSettings().native && playerPath() !== null
  show = null
  gaveUp = null
  restarts = []
  lastBeat = 0
  beatDeadline = now() + FIRST_BEAT_MS
  savedMenu = Menu.getApplicationMenu()
  Menu.setApplicationMenu(null)
  if (native) w.hide()
  else place(w)
  w.webContents.setBackgroundThrottling(false)
  setKeepAwake(w.webContents, true)
  setRememberedDevicesGranted(true)
  if (!checkTimer) checkTimer = setInterval(checkKiosk, CHECK_EVERY_MS)
  publish()
  return kioskState()
}

/** The native player has the screen: the editor's window stays out of the way. */
export function kioskHidesEditor(): boolean {
  return active && native
}

/** Leave kiosk mode: the chord, too many restarts (`why`), or the page's problem. */
export function exitKiosk(why: string | null): void {
  if (holdTimer) clearTimeout(holdTimer)
  holdTimer = null
  if (!active) return
  active = false
  const wasNative = native
  native = false
  show = null
  gaveUp = why
  restarting = false
  if (checkTimer) clearInterval(checkTimer)
  checkTimer = null
  setRememberedDevicesGranted(false)
  Menu.setApplicationMenu(savedMenu)
  const w = win
  if (w && !w.isDestroyed()) {
    if (wasNative) {
      void stop()
      w.show()
    } else w.setKiosk(false)
    w.webContents.setBackgroundThrottling(true)
    setKeepAwake(w.webContents, false)
  }
  publish()
}

/** Apply the login item (macOS and Windows). */
function applyLoginItem(open: boolean): void {
  if (!canOpenAtLogin()) return
  try {
    app.setLoginItemSettings({ openAtLogin: open })
  } catch (e) {
    console.warn('[kiosk] login item:', e)
  }
}

/** Attach to the editor window; start at launch when asked (flag or setting). */
export function attachKiosk(w: BrowserWindow, argv: readonly string[] = process.argv): void {
  win = w
  w.webContents.on('before-input-event', onInput)
  w.webContents.on('render-process-gone', onGone)
  w.on('close', onClose)
  // Windows logging off or shutting down: let the window close.
  w.on('session-end', () => { quitting = true })
  w.on('closed', () => {
    if (win === w) {
      exitKiosk(null)
      win = null
    }
  })
  const arg = kioskArg(argv)
  if (arg.on || kioskSettings().startAtLaunch) startKiosk(arg.flow)
}

export function registerKioskIpc(): void {
  app.on('before-quit', () => {
    quitting = true
  })
  handleTrusted('kiosk:get', () => kioskState())
  handleTrusted('kiosk:setSettings', (_event, patch: unknown) => {
    const before = kioskSettings()
    const next = cleanSettings(patch, before)
    saveSettings(next)
    if (next.openAtLogin !== before.openAtLogin) applyLoginItem(next.openAtLogin)
    publish()
    return kioskState()
  })
  handleTrusted('kiosk:start', (_event, flowId: unknown) => startKiosk(typeof flowId === 'string' && flowId.length <= 128 ? flowId : null))
  handleTrusted('kiosk:alive', () => {
    kioskBeat()
  })
  // The flow to play natively. Once: a page that comes back (it was reloaded) finds it playing.
  handleTrusted('kiosk:show', (_event, request: unknown) => {
    if (!active || !native || show !== null) return
    show = request
    launch()
  })
  handleTrusted('kiosk:problem', (_event, message: unknown) => {
    exitKiosk(typeof message === 'string' ? message.slice(0, 300) : 'Kiosk mode stopped.')
  })
}

/** Tests only. */
export function resetKioskForTest(path: string, clock: () => number): void {
  settings = null
  file = path
  win = null
  active = false
  flow = null
  native = false
  show = null
  gaveUp = null
  restarts = []
  lastBeat = 0
  beatDeadline = 0
  restarting = false
  quitting = false
  if (holdTimer) clearTimeout(holdTimer)
  holdTimer = null
  if (checkTimer) clearInterval(checkTimer)
  checkTimer = null
  savedMenu = null
  now = clock
}
