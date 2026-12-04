/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * EmulatorJS loader — boots a libretro core via EmulatorJS, feeds controller input
 * through gameManager.simulateInput, and exposes the emulator's canvas + audio so
 * LATCH can route them as a texture/audio output.
 *
 * EmulatorJS keeps a single window.EJS_emulator, so only ONE emulator may run at a
 * time (the node enforces this). Adapted from the doot-games retro-arcade integration.
 *
 * Its code is pinned (decision 30): from the CDN, every file EmulatorJS runs or reads (its scripts,
 * stylesheet, cores, decompressors, translations) is checked by SHA-256 against
 * security/emulatorjsPins.ts before use, and anything else it asks the CDN for is refused.
 */
import { fetchPinned } from '@/services/security/pinnedFetch'
import { pinOf } from '@/services/security/runtimePins'
import { EMULATORJS, EMULATORJS_SCRIPTS } from '@/services/security/emulatorjsPins'

interface EJSWindow extends Window {
  EJS_player?: string
  EJS_core?: string
  EJS_gameUrl?: string
  EJS_gameName?: string
  EJS_pathtodata?: string
  EJS_startOnLoaded?: boolean
  EJS_threads?: boolean
  EJS_volume?: number
  EJS_color?: string
  EJS_onGameStart?: () => void
  EJS_emulator?: any
}

export interface EmulatorBootOptions {
  core: string
  gameUrl: string
  gameName?: string
  pathToData: string
  volume?: number
  threaded?: boolean
  onStart?: () => void
  /** A file EmulatorJS needs didn't download or wasn't the pinned one: it won't start. */
  onError?: (message: string) => void
}

/**
 * The EmulatorJS release, pinned file by file (security/emulatorjsPins.ts): its scripts run in the
 * app's window, so `stable` (whatever the CDN publishes next) would run unreviewed code with the
 * app's reach. Bump with `node scripts/pin-emulatorjs.mjs`.
 */
export const EJS_VERSION = '4.2.3'
const EJS_CDN = 'https://cdn.emulatorjs.org'
export const DEFAULT_EJS_DATA = `${EJS_CDN}/${EJS_VERSION}/data/`

/**
 * `pathToData` comes from flow data (a shared file can set it) and says where EmulatorJS's scripts
 * come from, so only the pinned release's data folder or a same-origin path (a copy hosted with the
 * app, run as the app's own files) is accepted — anything else (another host, or another path on
 * the CDN such as `stable`) would let a flow file run script nobody reviewed, without the import
 * trust prompt. Falls back to the default.
 */
export function safeEjsDataPath(raw: string | undefined | null): string {
  const v = (raw ?? '').trim()
  if (!v) return DEFAULT_EJS_DATA
  try {
    const u = new URL(v, window.location.href)
    const href = u.href.endsWith('/') ? u.href : `${u.href}/`
    if (href === DEFAULT_EJS_DATA || (u.origin === window.location.origin && u.protocol !== 'blob:')) return href
    console.warn('[EmulatorJS] Ignoring untrusted data URL:', v)
    return DEFAULT_EJS_DATA
  } catch {
    return DEFAULT_EJS_DATA
  }
}

const PINNED = { cache: EMULATORJS.cache, what: EMULATORJS.what }
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/** Told when a file EmulatorJS needs to run is refused (one emulator at a time). */
type Report = ((message: string) => void) | undefined
/**
 * Who hears that a file was refused: the node that started the EmulatorJS instance asking. Keyed by
 * instance, since a stopped one has no real teardown and its downloads go on; `constructing` covers
 * any it starts before its constructor returns.
 */
const refusers = new WeakMap<object, (message: string) => void>()
let constructing: Report = undefined
function refuse(message: string, name: string, report: Report): void {
  console.error('[EmulatorJS]', message)
  // A missing report or translation doesn't stop EmulatorJS; code does.
  if (!name.endsWith('.json')) report?.(message)
}

/** One of EmulatorJS's own files, checked, in the shape its download gives (or -1, its failure). */
async function downloadPinned(name: string, progressCB: unknown, opts: { method?: string; responseType?: string } | undefined, report: Report): Promise<unknown> {
  if (!Object.hasOwn(EMULATORJS.files, name)) {
    refuse(`EmulatorJS asked for ${name}, which isn't one of its pinned files, so it was not loaded`, name, report)
    return -1
  }
  if (opts?.method === 'HEAD') return { headers: {} }
  try {
    const progress = typeof progressCB === 'function' ? (f: number) => progressCB(` ${Math.floor(f * 100)}%`) : undefined
    // A copy of its own: EmulatorJS may hand the buffer to a worker.
    const bytes = (await fetchPinned(pinOf(EMULATORJS, name), { ...PINNED, progress })).slice()
    if (opts?.responseType === 'arraybuffer') return { data: bytes.buffer, headers: {} }
    try {
      return { data: JSON.parse(text(bytes)), headers: {} }
    } catch {
      return { data: text(bytes), headers: {} }
    }
  } catch (e) {
    refuse(e instanceof Error ? e.message : String(e), name, report)
    return -1
  }
}

/**
 * Route EmulatorJS's downloads from the CDN through the pins. Every file it fetches (core report,
 * core, decompressor, its fallback to the CDN) goes through `downloadFile`; patching it is safe
 * because the class is the pinned release's. Other URLs (the ROM's blob:, a same-origin copy) are
 * left to it.
 */
export function pinEmulatorJSDownloads(EJS: { prototype: any }): void {
  const proto = EJS.prototype
  if (proto.__latchPinned) return
  const original = proto.downloadFile
  proto.downloadFile = function (this: any, path: unknown, progressCB: unknown, notWithPath: unknown, opts: any) {
    if (typeof path === 'string') {
      const report = refusers.get(this) ?? constructing
      const url = notWithPath ? path : `${this.config?.dataPath ?? ''}${path}`
      if (url.startsWith(DEFAULT_EJS_DATA)) return downloadPinned(url.slice(DEFAULT_EJS_DATA.length), progressCB, opts, report)
      if (url.startsWith(`${EJS_CDN}/`)) {
        refuse(`EmulatorJS asked for ${url}, outside its pinned release, so it was not loaded`, url, report)
        return Promise.resolve(-1)
      }
    }
    return original.call(this, path, progressCB, notWithPath, opts)
  }
  proto.__latchPinned = true
}

let pinnedReady: Promise<any> | null = null
/** What has run already: a script runs once per page (running one twice redeclares its classes). */
const scriptsRun = new Set<string>()
let styleAdded = false
/**
 * EmulatorJS's scripts and stylesheet, checked, then run once per page: the sources in its loader's
 * order (the npm package's, matching the release tag; its minified build is published only on the
 * CDN, so there is nothing to check it against). Everything is checked before anything runs, so a
 * failed download leaves nothing half-loaded. After any failure the next Load tries again, running
 * only what hasn't run.
 */
export function loadPinnedEmulatorJS(): Promise<any> {
  if (pinnedReady) return pinnedReady
  const files = Promise.all(['emulator.css', ...EMULATORJS_SCRIPTS].map((n) => fetchPinned(pinOf(EMULATORJS, n), PINNED)))
  const ready = files.then(async ([css, ...scripts]) => {
    if (!styleAdded) {
      const style = document.createElement('style')
      style.dataset.latch = 'emulatorjs'
      style.textContent = text(css)
      document.head.appendChild(style)
      styleAdded = true
    }
    for (const [i, bytes] of scripts.entries()) {
      const name = EMULATORJS_SCRIPTS[i]
      if (scriptsRun.has(name)) continue
      const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }))
      try {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script')
          script.src = url
          script.onload = () => { scriptsRun.add(name); resolve() }
          script.onerror = () => reject(new Error("EmulatorJS's scripts didn't run"))
          document.head.appendChild(script)
        })
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    const EJS = (window as any).EmulatorJS
    if (typeof EJS !== 'function') throw new Error("EmulatorJS's scripts didn't run")
    pinEmulatorJSDownloads(EJS)
    return EJS
  })
  pinnedReady = ready
  ready.catch(() => { if (pinnedReady === ready) pinnedReady = null })
  return ready
}

/** Its translation for the browser's language, as its loader would pick it (none: English). */
async function pinnedLanguage(): Promise<{ language?: string; langJson?: unknown }> {
  let lang: string | undefined
  try { lang = Intl.DateTimeFormat().resolvedOptions().locale } catch { /* none */ }
  const name = `localization/${lang}.json`
  if (!lang || !Object.hasOwn(EMULATORJS.files, name)) return {}
  try {
    return { language: lang, langJson: JSON.parse(text(await fetchPinned(pinOf(EMULATORJS, name), PINNED))) }
  } catch {
    return {}
  }
}

let capturePatched = false
let lastAudioTap: MediaStream | null = null
// Context to NOT tap (LATCH's own Tone context); otherwise the tap would capture
// the master mix — wrong audio, and a feedback loop once the emulator's audio
// output is routed back to the master. Set by the emulation executor.
let excludedContext: BaseAudioContext | null = null

/** Exclude an AudioContext (e.g. Tone's) from the emulator audio tap. */
export function setExcludedAudioContext(ctx: BaseAudioContext | null): void {
  excludedContext = ctx
}

/**
 * Patch (once) so the emulator canvas is sampleable as a texture and its audio is
 * tappable. EmulatorJS renders WebGL without preserveDrawingBuffer (→ black when
 * sampled) and plays via Web Audio (no media element), so we force the flag and
 * tap a MediaStreamAudioDestinationNode on connect-to-destination.
 */
function patchForCapture(): void {
  if (capturePatched || typeof HTMLCanvasElement === 'undefined') return
  capturePatched = true

  const proto = HTMLCanvasElement.prototype
  const origGetContext = proto.getContext
  proto.getContext = function (this: HTMLCanvasElement, type: string, attrs?: any) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
      attrs = { ...(attrs || {}), preserveDrawingBuffer: true }
    }
    return (origGetContext as any).call(this, type, attrs)
  } as any

  if (typeof AudioNode !== 'undefined') {
    const aproto = AudioNode.prototype
    const origConnect = aproto.connect
    aproto.connect = function (this: AudioNode, dest: any, ...rest: any[]) {
      try {
        const ctx = this.context as any
        if (ctx && ctx !== excludedContext && dest === ctx.destination && typeof ctx.createMediaStreamDestination === 'function') {
          const tap = ctx.__latchTap ?? (ctx.__latchTap = ctx.createMediaStreamDestination())
          lastAudioTap = tap.stream
          ;(origConnect as any).call(this, tap)
        }
      } catch {
        /* never let the tap break real audio routing */
      }
      return (origConnect as any).call(this, dest, ...rest)
    } as any
  }
}

export class EmulatorJSLoader {
  private container: HTMLElement
  private playerId: string
  private loaderScript: HTMLScriptElement | null = null
  private ready = false
  /** Bumped by each boot and teardown: a boot still loading when it changes gives up. */
  private generation = 0

  constructor(container: HTMLElement) {
    this.container = container
    if (!container.id) {
      container.id = `ejs-${Math.random().toString(36).slice(2, 10)}`
    }
    this.playerId = container.id
  }

  /**
   * Start a game. From the CDN (the default), EmulatorJS is loaded pinned and its downloads are
   * checked; rejects if its scripts don't download or don't match. A same-origin copy is the app's
   * own files, run by its loader as before.
   */
  async boot(opts: EmulatorBootOptions): Promise<void> {
    patchForCapture()
    this.teardown()
    const generation = this.generation
    const dataPath = safeEjsDataPath(opts.pathToData)
    if (dataPath !== DEFAULT_EJS_DATA) {
      this.bootFromLoader(opts, dataPath)
      return
    }
    const [EmulatorJS, lang] = await Promise.all([loadPinnedEmulatorJS(), pinnedLanguage()])
    if (generation !== this.generation) return // stopped while loading
    const w = window as EJSWindow
    // As EmulatorJS's loader builds it from the EJS_* globals. Its own IndexedDB cache is off:
    // a core kept there would run unchecked next time; checked copies live in Cache Storage.
    constructing = opts.onError
    let emulator: any
    try {
      emulator = new EmulatorJS(`#${this.playerId}`, {
        gameUrl: opts.gameUrl,
        dataPath,
        system: opts.core,
        gameName: opts.gameName ?? 'game',
        volume: opts.volume ?? undefined,
        startOnLoad: true,
        threads: !!(opts.threaded && (globalThis as any).crossOriginIsolated),
        disableDatabases: true,
        shaders: { ...(w as any).EJS_SHADERS },
        ...lang,
      })
    } finally {
      constructing = undefined
    }
    if (opts.onError) refusers.set(emulator, opts.onError)
    w.EJS_emulator = emulator
    emulator.on('start', () => {
      this.ready = true
      opts.onStart?.()
    })
  }

  /** A same-origin EmulatorJS copy, through its own loader script. */
  private bootFromLoader(opts: EmulatorBootOptions, dataPath: string): void {
    const w = window as EJSWindow
    w.EJS_player = `#${this.playerId}`
    w.EJS_core = opts.core
    w.EJS_gameUrl = opts.gameUrl
    w.EJS_gameName = opts.gameName ?? 'game'
    w.EJS_pathtodata = dataPath
    w.EJS_startOnLoaded = true
    w.EJS_threads = !!(opts.threaded && (globalThis as any).crossOriginIsolated)
    if (opts.volume != null) w.EJS_volume = opts.volume
    w.EJS_onGameStart = () => {
      this.ready = true
      opts.onStart?.()
    }

    const script = document.createElement('script')
    script.src = `${dataPath}loader.js`
    document.body.appendChild(script)
    this.loaderScript = script
  }

  isReady(): boolean {
    return this.ready && !!(window as EJSWindow).EJS_emulator?.gameManager?.simulateInput
  }

  /** Inject one input. Indices/values come from coreMap.controllerStateToEmuInputs. */
  simulate(player: number, index: number, value: number): void {
    const gm = (window as EJSWindow).EJS_emulator?.gameManager
    if (gm?.simulateInput) {
      try {
        gm.simulateInput(player, index, value)
      } catch {
        /* a dropped frame is harmless */
      }
    }
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.container.querySelector('canvas')
  }

  /**
   * The DOM element EmulatorJS renders into. It outlives the Vue node component
   * (which Vue Flow unmounts when the node scrolls off-screen) so the emulator can
   * be re-adopted on remount and torn down on real removal.
   */
  getHost(): HTMLElement {
    return this.container
  }

  getAudioStream(): MediaStream | null {
    return lastAudioTap
  }

  reset(): void {
    try { (window as EJSWindow).EJS_emulator?.gameManager?.restart?.() } catch { /* ignore */ }
  }

  setVolume(volume: number): void {
    const w = window as EJSWindow
    w.EJS_volume = volume
    try { w.EJS_emulator?.setVolume?.(volume) } catch { /* ignore */ }
  }

  /** Stop + clear the emulator. EmulatorJS has no clean teardown, so reset globals. */
  teardown(): void {
    const w = window as EJSWindow
    if (w.EJS_emulator) refusers.delete(w.EJS_emulator) // its downloads go on, unheard
    try { w.EJS_emulator?.callEvent?.('exit') } catch { /* ignore */ }
    try { w.EJS_emulator?.pause?.() } catch { /* ignore */ }
    this.container.innerHTML = ''
    if (this.loaderScript?.parentNode) {
      this.loaderScript.parentNode.removeChild(this.loaderScript)
    }
    this.loaderScript = null
    delete w.EJS_emulator
    this.ready = false
    this.generation++
  }
}
