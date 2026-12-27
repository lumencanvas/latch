import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import { takePress } from '@/engine/nodePresses'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  EscPosPrinterAdapter,
  type PrinterTransport,
} from '../../services/connections/adapters/EscPosPrinterAdapter'
import { type DitherMode } from '@/services/ble/escpos/escpos'
import { buildJob, PRINTER_PROTOCOLS, type PrinterProtocol } from '@/services/ble/escpos/printerProtocols'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { defineLifecycle } from '@/engine/nodeState'
import {
  printerState,
  disposePrinter,
  type PrinterState,
} from './thermal-printer/printerState'
import declaration from '@/registry/connectivity/thermal-printer/node'

// ── Source compositing (image/texture or text → ImageData at print width) ──
// Every printer composes on these two (one at a time: composing never waits). Stop lets them go.
let work: HTMLCanvasElement | null = null
let texScratch: HTMLCanvasElement | null = null
function workCanvas(): HTMLCanvasElement {
  if (!work) work = document.createElement('canvas')
  return work
}
defineLifecycle({
  label: 'thermal-printer-canvas',
  gc: () => {},
  disposeAll: () => {
    work = null
    texScratch = null
  },
})

/** Draw a THREE.Texture / canvas / image / video / bitmap into `ctx` at (w × h). Returns success. */
function drawInput(input: unknown, ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  if (input instanceof THREE.Texture) {
    if (!texScratch) texScratch = document.createElement('canvas')
    const img = input.image as { width?: number; height?: number } | undefined
    texScratch.width = img?.width || w
    texScratch.height = img?.height || h
    try {
      getThreeShaderRenderer().renderToCanvas(input, texScratch)
      ctx.drawImage(texScratch, 0, 0, w, h)
      return true
    } catch {
      return false
    }
  }
  if (
    input instanceof HTMLCanvasElement || input instanceof HTMLImageElement ||
    input instanceof HTMLVideoElement || input instanceof ImageBitmap
  ) {
    ctx.drawImage(input as CanvasImageSource, 0, 0, w, h)
    return true
  }
  if (input instanceof ImageData) {
    // Blit then rescale via a scratch (putImageData ignores transforms).
    if (!texScratch) texScratch = document.createElement('canvas')
    texScratch.width = input.width
    texScratch.height = input.height
    texScratch.getContext('2d')?.putImageData(input, 0, 0)
    ctx.drawImage(texScratch, 0, 0, w, h)
    return true
  }
  return false
}

function sourceDims(input: unknown): { w: number; h: number } | null {
  if (input instanceof THREE.Texture) {
    const img = input.image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number } | undefined
    if (img instanceof HTMLVideoElement) return img.videoWidth ? { w: img.videoWidth, h: img.videoHeight } : null
    if (img?.width) return { w: img.width, h: img.height || img.width }
    // A render-target / GPU texture has no sized `.image` — renderToCanvas can still read it;
    // assume a square so it prints (scaled to the print width) instead of silently blanking.
    return { w: 512, h: 512 }
  }
  if (input instanceof HTMLVideoElement) return input.videoWidth ? { w: input.videoWidth, h: input.videoHeight } : null
  if (input instanceof HTMLCanvasElement || input instanceof HTMLImageElement || input instanceof ImageBitmap || input instanceof ImageData) return { w: (input as { width: number }).width, h: (input as { height: number }).height }
  return null
}

/**
 * Whether a source changes without saying so: a video, a shader's render target, a bare canvas.
 * These are re-read ~10 times a second; anything else (a Webcam Snapshot, an image) only when it
 * changes: a new object, or a texture whose version moved. Since three r184 a render target's
 * texture has a sized `.image` ({ width, height, depth }), so three's own flag says which it is
 * (as `renderToCanvas` asks); a texture with no sized image is still taken as one.
 */
function isLiveSource(input: unknown): boolean {
  if (input instanceof THREE.Texture) {
    const img = input.image as { width?: number } | undefined
    return img instanceof HTMLVideoElement || !img?.width || (input as { isRenderTargetTexture?: boolean }).isRenderTargetTexture === true
  }
  return input instanceof HTMLVideoElement || input instanceof HTMLCanvasElement
}

function composeSource(image: unknown, text: string, width: number, fontPx: number): ImageData | null {
  const canvas = workCanvas()
  const dims = sourceDims(image)
  if (dims && dims.w > 0) {
    const h = Math.max(1, Math.round((width * dims.h) / dims.w))
    canvas.width = width
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, h)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    if (!drawInput(image, ctx, width, h)) return null
    return ctx.getImageData(0, 0, width, h)
  }
  if (text && text.trim()) {
    return renderText(canvas, text, width, fontPx)
  }
  return null
}

/** Word-wrap `text` at `fontPx` into a `width`-wide black-on-white bitmap. */
function renderText(canvas: HTMLCanvasElement, text: string, width: number, fontPx: number): ImageData {
  const pad = 8
  const lineH = Math.round(fontPx * 1.35)
  const measure = canvas.getContext('2d')!
  measure.font = `${fontPx}px monospace`
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(' ')) {
      const trial = line ? `${line} ${word}` : word
      if (measure.measureText(trial).width > width - pad * 2 && line) { lines.push(line); line = word }
      else line = trial
    }
    lines.push(line)
  }
  canvas.width = width
  canvas.height = Math.max(lineH, lines.length * lineH + pad * 2)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#000'
  ctx.font = `${fontPx}px monospace`
  ctx.textBaseline = 'top'
  lines.forEach((l, i) => ctx.fillText(l, pad, pad + i * lineH))
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/** The service a hand-chosen protocol points Auto at first: LuckPrinter is on FF00, cat printers on AE30. */
const PREFERRED_SERVICE: Partial<Record<string, Exclude<PrinterTransport, 'auto'>>> = { luck: 'phomemo', phomemo: 'phomemo', cat: 'cat', mxw: 'cat' }

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const deviceId = (ctx.controls.get('deviceId') as string) ?? ''
  const transport = ((ctx.controls.get('transport') as string) ?? 'auto') as PrinterTransport
  const protocolPick = (ctx.controls.get('protocol') as string) ?? 'auto'
  const darkness = Number(ctx.controls.get('darkness') ?? 50)
  const paceMs = Number(ctx.controls.get('pace') ?? 28) || 28
  const flip = ctx.controls.get('flip') === true
  // A protocol chosen by hand points Auto at its service first (LuckPrinter is FF00, cat AE30).
  const prefer = PREFERRED_SERVICE[protocolPick]
  const width = parseInt((ctx.controls.get('width') as string) ?? '384', 10)
  const dither = ((ctx.controls.get('dither') as string) ?? 'floyd') as DitherMode
  const threshold = (ctx.controls.get('threshold') as number) ?? 128
  const fontSize = (ctx.controls.get('fontSize') as number) ?? 24
  const feedLines = (ctx.controls.get('feedLines') as number) ?? 3
  const image = ctx.inputs.get('image')
  // ctx.str: a wired number (a ticket counter) is text too; read raw, it threw in composing.
  const text = ctx.str('text', '')
  const printTrig = ctx.inputs.get('print')
  const feedTrig = ctx.inputs.get('feed')

  const outputs = new Map<string, unknown>()
  const emit = (s: PrinterState, connected: boolean, ready: boolean, printing: boolean) => {
    outputs.set('connected', connected)
    outputs.set('ready', ready)
    outputs.set('printing', printing)
    outputs.set('status', s.status)
    outputs.set('error', s.error)
    // Internal: the preview reads the composed source + dither settings each frame.
    outputs.set('_source', s.source)
    outputs.set('_dither', s.dither)
    outputs.set('_threshold', s.threshold)
    outputs.set('_width', s.width)
    return outputs
  }

  let state = printerState.get(ctx.nodeId)
  if (!state) {
    state = { adapter: null, deviceId: '', transport, prefer, lastConnectAt: 0, lastComposeAt: 0, source: null, width, dither, threshold, pending: null, lastPrintHigh: false, lastFeedHigh: false, status: 'idle', error: null }
    printerState.set(ctx.nodeId, state)
  }
  state.width = width
  state.dither = dither
  state.threshold = threshold

  // Edge-detect the Print/Feed triggers EVERY frame, before the unsupported/no-device early
  // returns — otherwise a trigger held across those frames left lastPrintHigh stale and
  // fired (or was swallowed) on the first connected frame.
  const printHigh = printTrig === true || printTrig === 1 || (typeof printTrig === 'number' && printTrig > 0)
  const printEdge = takePress(ctx.nodeId, 'print') || (printHigh && !state.lastPrintHigh)
  state.lastPrintHigh = printHigh
  const feedHigh = feedTrig === true || feedTrig === 1 || (typeof feedTrig === 'number' && feedTrig > 0)
  const feedEdge = feedHigh && !state.lastFeedHigh
  state.lastFeedHigh = feedHigh

  // Compose the print source from the current inputs (used by the preview + print). Throttled
  // to ~10 fps by TIME (not by source===null): a texture source needs a GPU readback
  // (renderToCanvas + getImageData) that is too costly for the 60 fps loop, and a null result
  // (no input / failed readback) must not bypass the throttle and re-attempt every frame.
  const nowC = Date.now()
  let composedNow = false
  const compose = (s: PrinterState) => {
    s.lastComposeAt = nowC
    s.source = composeSource(image, text, width, fontSize)
    composedNow = true
  }
  // Re-read only when the source changed (or is live): a Webcam Snapshot's picture used to be
  // read back from the GPU and re-dithered ten times a second while it stood still.
  const from = [image, image instanceof THREE.Texture ? image.version : 0, text, width, fontSize]
  const before = state.composedFrom
  const changed = !before || from.some((v, i) => !Object.is(v, before[i]))
  if ((changed || isLiveSource(image)) && nowC - state.lastComposeAt >= 100) {
    compose(state)
    state.composedFrom = from
  }

  // Web Bluetooth is Chromium-only — feature-detect so the node reports "unsupported"
  // with guidance instead of a confusing adapter connect error on Safari/Firefox.
  if (!('bluetooth' in navigator)) {
    state.status = 'unsupported'
    state.error = 'Web Bluetooth needs Chrome/Edge or the desktop app'
    return emit(state, false, false, false)
  }

  if (!deviceId) {
    if (state.adapter) { disposePrinter(ctx.nodeId); state = { adapter: null, deviceId: '', transport, prefer, lastConnectAt: 0, lastComposeAt: state.lastComposeAt, source: state.source, width, dither, threshold, pending: null, lastPrintHigh: printHigh, lastFeedHigh: feedHigh, status: 'no device', error: 'No device — click "Pair device…" to connect a printer' }; printerState.set(ctx.nodeId, state) }
    else { state.status = 'no device'; state.error = 'No device — click "Pair device…" to connect a printer' }
    return emit(state, false, false, false)
  }

  if (!state.adapter || state.deviceId !== deviceId || state.transport !== transport || state.prefer !== prefer) {
    if (state.adapter) state.adapter.dispose()
    // autoReconnect:false — the executor's canConnect()-throttled loop below owns
    // reconnection; adapter autoReconnect would trap drops in 'reconnecting' and
    // starve the executor retry (see muse-eeg for the rationale).
    state.adapter = new EscPosPrinterAdapter(ctx.nodeId, { id: ctx.nodeId, name: 'Thermal Printer', protocol: 'ble', deviceId, transport, paceMs, prefer, autoConnect: false, autoReconnect: false, reconnectDelay: 2000, maxReconnectAttempts: 0 })
    state.deviceId = deviceId
    state.transport = transport
    state.prefer = prefer
    state.lastConnectAt = 0
    state.error = null
    // A print waiting for the printer before is not for this one.
    state.pending = null
  }
  const adapter = state.adapter
  adapter.paceMs = paceMs // between prints, without reconnecting

  // Throttled, state-machine-guarded gesture-free connect (fires + retries, never storms).
  const now = Date.now()
  if (adapter.canConnect() && now - state.lastConnectAt >= 2000) {
    state.lastConnectAt = now
    const a = adapter
    a.connect().catch((e) => { const s = printerState.get(ctx.nodeId); if (s && s.adapter === a) s.error = e instanceof Error ? e.message : 'Connection failed' })
  }

  const connected = adapter.status === 'connected'
  const protocol: PrinterProtocol = PRINTER_PROTOCOLS.some((p) => p.value === protocolPick) ? (protocolPick as PrinterProtocol) : adapter.printerProtocol
  // "connected: YHK D346 · YHK / WalkPrint over Cat (AE30)": what it found, to tell why if it doesn't print.
  state.status = adapter.status
  // "YHK D346 · YHK / WalkPrint over Cat (AE30)": what it found, to tell why if it doesn't print.
  outputs.set('_printer', adapter.ready
    ? `${adapter.name || 'Printer'} · ${PRINTER_PROTOCOLS.find((p) => p.value === protocol)?.label ?? protocol} over ${adapter.transportLabel}`
    : '')

  // A press: a RISING EDGE of the trigger (a held-high trigger must NOT re-print every frame) or
  // the preview's Print button. It takes the picture there now: the preview's
  // source can be 100 ms old, and in a photo booth, where Snapshot and Print fire together, that
  // printed the picture before, or nothing at all. The picture waits while the printer connects
  // or prints (a wired press then used to be dropped), one at a time: a later press replaces it.
  if (printEdge) {
    if (!composedNow) compose(state)
    // Nothing to print (no picture or text, or a texture that couldn't be read): the press is spent.
    if (state.source) state.pending = state.source
  }
  if (state.pending && adapter.ready && !adapter.isPrinting) {
    const src = state.pending
    state.pending = null
    const a = adapter
    const job = buildJob(protocol, src.data, src.width, src.height, { mode: dither, threshold, darkness, feedLines, density: a.wantsDensity, flip })
    a.print(job).catch((e) => { const s = printerState.get(ctx.nodeId); if (s && s.adapter === a) s.error = e instanceof Error ? e.message : 'Print failed' })
  }
  // Feed on a rising edge only, and never mid-print (a queued feed corrupts the raster stream).
  if (feedEdge && adapter.ready && !adapter.isPrinting) adapter.feed(feedLines, protocol, width).catch(() => {})

  return emit(state, connected, adapter.ready, adapter.isPrinting)
}

export default defineNode({ ...declaration, executor })
