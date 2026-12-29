/**
 * Thermal Printer against a stand-in printer adapter and a canvas that tags what it draws, so a
 * test can see which image (or text) went into a print job.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

interface FakePrinter {
  config: Record<string, unknown>
  status: string
  ready: boolean
  isPrinting: boolean
  connects: number
  connectError: Error | null
  prints: Uint8Array[]
  feeds: number[]
  disposed: boolean
}
const h = vi.hoisted(() => ({
  printers: [] as FakePrinter[],
  jobs: [] as Array<{ protocol: string; tag: number; width: number; height: number; opts: unknown }>,
  texts: [] as string[],
  /** Connections held open until released (a printer still connecting). */
  slow: [] as Array<() => void>,
  holdConnects: false,
  /** Readbacks of the composed source (a GPU readback for a texture). */
  reads: 0,
  /** Textures drawn for printing, and whether drawing one fails (a render target it can't read). */
  renders: 0,
  feedProtocols: [] as string[],
  renderFails: false,
}))
vi.mock('@latch/engine-ts/services/connections/adapters/EscPosPrinterAdapter', () => ({
  EscPosPrinterAdapter: class {
    status = 'disconnected'
    ready = false
    isPrinting = false
    printerProtocol = 'cat'
    name = 'GB01'
    transportLabel = 'Cat (AE30)'
    wantsDensity = false
    connects = 0
    connectError: Error | null = null
    prints: Uint8Array[] = []
    feeds: number[] = []
    disposed = false
    constructor(
      _nodeId: string,
      public config: Record<string, unknown>
    ) {
      h.printers.push(this as unknown as FakePrinter)
    }
    canConnect() {
      return this.status === 'disconnected' || this.status === 'error'
    }
    async connect() {
      this.connects++
      if (h.holdConnects) await new Promise<void>((r) => h.slow.push(r))
      if (this.connectError) {
        this.status = 'error'
        throw this.connectError
      }
      this.status = 'connected'
      this.ready = true
    }
    async print(job: Uint8Array) {
      this.prints.push(job)
    }
    async feed(lines: number, protocol?: string) {
      this.feeds.push(lines)
      h.feedProtocols.push(protocol ?? '')
    }
    dispose() {
      this.disposed = true
    }
  },
}))
vi.mock('@/services/ble/escpos/printerProtocols', async (orig) => ({
  ...(await orig<typeof import('@/services/ble/escpos/printerProtocols')>()),
  buildJob: (protocol: string, data: Uint8ClampedArray, width: number, height: number, opts: unknown) => {
    h.jobs.push({ protocol, tag: data[0], width, height, opts })
    return [{ bytes: new Uint8Array([data[0]]) }]
  },
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    renderToCanvas: () => {
      h.renders++
      if (h.renderFails) throw new Error('no readback')
    },
  }),
}))

import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/connectivity/thermal-printer'
import { press } from '@/engine/nodePresses'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its adapter and canvas are mocks of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

/** An image to print, tagged so the print job says which one it was. */
const tags = new WeakMap<object, number>()
function picture(tag: number, w = 640, hh = 480) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = hh
  tags.set(c, tag)
  return c
}
let now = 100_000
const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'tp', controls: { deviceId: 'dev-1', ...controls }, inputs })
const flush = () => new Promise((r) => setTimeout(r, 0))
/** Connected and ready. */
async function connected(
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = {}
) {
  await frame(controls, inputs)
  await flush()
  now += 16
  return frame(controls, inputs)
}

beforeEach(() => {
  resetNodeState()
  h.printers.length = 0
  h.jobs.length = 0
  h.texts.length = 0
  h.slow.length = 0
  h.holdConnects = false
  h.reads = 0
  h.renders = 0
  h.renderFails = false
  now = 100_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
  if (typeof ImageBitmap === 'undefined') vi.stubGlobal('ImageBitmap', class {})
  if (typeof ImageData === 'undefined') vi.stubGlobal('ImageData', class {})
  let drawn = 0
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    const { width, height } = this // the node sizes the canvas before each getContext
    return {
      font: '',
      fillStyle: '',
      textBaseline: '',
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'low',
      fillRect: () => {
        drawn = 0
      },
      drawImage: (src: object) => {
        drawn = tags.get(src) ?? 99
      },
      measureText: (t: string) => ({ width: t.length * 10 }),
      fillText: (t: string) => {
        h.texts.push(t)
        drawn = 200
      },
      getImageData: () => {
        h.reads++
        return {
          data: new Uint8ClampedArray(4).fill(drawn),
          width,
          height,
        }
      },
      putImageData: () => {},
    } as unknown as CanvasRenderingContext2D
  } as never)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (navigator as unknown as Record<string, unknown>).bluetooth
})

describe('thermal-printer (Thermal Printer)', () => {
  it('reads its source for the preview ten times a second, not every frame', async () => {
    const img = picture(7)
    for (let i = 0; i < 12; i++) {
      await frame({ deviceId: '' }, { image: img })
      now += 16
    }
    expect(h.reads).toBe(2) // at 0 and 112 ms
  })

  it('reads a still picture again only when it changes (a Webcam Snapshot between captures)', async () => {
    const snap = new THREE.Texture(picture(8))
    for (let i = 0; i < 30; i++) { await frame({ deviceId: '' }, { image: snap }); now += 16 }
    expect(h.renders).toBe(1) // half a second of frames, one readback
    snap.needsUpdate = true // a new capture
    await frame({ deviceId: '' }, { image: snap })
    expect(h.renders).toBe(2)
    now += 100
    const live = new THREE.Texture() // no sized image: taken as a render target
    for (let i = 0; i < 12; i++) { await frame({ deviceId: '' }, { image: live }); now += 16 }
    expect(h.renders).toBe(4) // ten times a second
    now += 100
    // A shader's output as three 0.187 makes it: a sized image, flagged as a render target's. It
    // changes unannounced (its version never moves), so it too is read ten times a second.
    const target = new THREE.WebGLRenderTarget(64, 32).texture
    expect(target.image).toMatchObject({ width: 64, height: 32 })
    for (let i = 0; i < 12; i++) { await frame({ deviceId: '' }, { image: target }); now += 16 }
    expect(h.renders).toBe(6)
  })

  it('says so without Web Bluetooth, and with no printer paired', async () => {
    delete (navigator as unknown as Record<string, unknown>).bluetooth
    let out = await frame()
    expect([out.get('status'), out.get('error')]).toEqual([
      'unsupported',
      'Web Bluetooth needs Chrome/Edge or the desktop app',
    ])
    Object.defineProperty(navigator, 'bluetooth', { value: {}, configurable: true })
    out = await frame({ deviceId: '' })
    expect([out.get('status'), out.get('connected')]).toEqual(['no device', false])
    expect(h.printers).toEqual([])
  })

  it('connects by itself, tries again every 2 s at most, and says why it could not', async () => {
    await frame()
    const p = h.printers[0]
    expect([p.config.deviceId, p.config.autoReconnect, p.connects]).toEqual(['dev-1', false, 1])
    p.status = 'error'
    p.connectError = new Error('Device out of range')
    now += 1000
    await frame()
    expect(p.connects).toBe(1)
    now += 1000
    await frame()
    await flush()
    expect(p.connects).toBe(2)
    expect((await frame()).get('error')).toBe('Device out of range')
  })

  it('prints the image at the paper’s width once per press, with the dither and feed', async () => {
    const img = picture(5)
    await connected(
      { width: '576', dither: 'atkinson', threshold: 100, feedLines: 6 },
      { image: img, print: 0 }
    )
    now += 200
    const out = await frame(
      { width: '576', dither: 'atkinson', threshold: 100, feedLines: 6 },
      { image: img, print: 1 }
    )
    now += 200
    await frame(
      { width: '576', dither: 'atkinson', threshold: 100, feedLines: 6 },
      { image: img, print: 1 }
    )
    expect(h.jobs).toEqual([
      { protocol: 'cat', tag: 5, width: 576, height: 432, opts: { mode: 'atkinson', threshold: 100, darkness: 50, feedLines: 6, density: false, flip: false } },
    ])
    expect(out.get('_printer')).toBe('GB01 · Cat printer (GB01, GT01, MX, YT) over Cat (AE30)')
    expect([out.get('connected'), out.get('ready')]).toEqual([true, true])
    expect(h.printers[0].prints).toHaveLength(1)
  })

  it('prints the picture that arrives with the press (a photo booth), not the one before', async () => {
    await connected({}, { image: picture(1), print: 0 })
    now += 16 // the same moment: a snapshot and Print fire together
    await frame({}, { image: picture(2), print: 1 })
    expect(h.jobs.map((j) => j.tag)).toEqual([2])
  })

  it('the first press prints even when nothing was there the frame before', async () => {
    await connected({}, { print: 0 })
    now += 16
    await frame({}, { image: picture(3), print: 1 })
    expect(h.jobs.map((j) => j.tag)).toEqual([3])
  })

  it('prints text, a number included, word-wrapped at the Text Size', async () => {
    await connected({ fontSize: 20 }, { text: 'Ticket', print: 0 })
    now += 16
    await frame({ fontSize: 20 }, { text: 42, print: 1 })
    expect(h.texts).toContain('42')
    expect(h.jobs.map((j) => j.tag)).toEqual([200])
  })

  it('the preview’s Print waits for the printer, then prints once', async () => {
    const img = picture(4)
    h.holdConnects = true
    await frame({}, { image: img })
    press('tp', 'print')
    await frame({}, { image: img }) // still connecting
    expect(h.jobs).toEqual([])
    h.slow[0]()
    await flush()
    now += 200
    await frame({}, { image: img })
    now += 200
    await frame({}, { image: img })
    expect(h.jobs.map((j) => j.tag)).toEqual([4])
  })

  it('a press with nothing it can print is spent, not tried again every frame', async () => {
    const { Texture } = await import('three')
    const tex = new Texture()
    h.renderFails = true
    await connected({}, { image: tex })
    h.renders = 0
    press('tp', 'print')
    for (let i = 0; i < 5; i++) {
      now += 16
      await frame({}, { image: tex })
    }
    expect(h.jobs).toEqual([])
    expect(h.renders).toBeLessThanOrEqual(2) // the press's, and the preview's 10 a second
  })

  it('a press during a print prints after it, the latest press’s picture; a feed during it is dropped', async () => {
    await connected({ feedLines: 4 }, { image: picture(6), print: 0, feed: 0 })
    h.printers[0].isPrinting = true
    now += 16
    await frame({ feedLines: 4 }, { image: picture(7), print: 1, feed: 1 })
    await frame({ feedLines: 4 }, { image: picture(8), print: 0, feed: 0 })
    now += 16
    await frame({ feedLines: 4 }, { image: picture(9), print: 1, feed: 0 })
    expect([h.jobs.length, h.printers[0].feeds]).toEqual([0, []])
    h.printers[0].isPrinting = false
    now += 16
    await frame({ feedLines: 4 }, { image: picture(10), print: 0, feed: 0 })
    await frame({ feedLines: 4 }, { image: picture(10), print: 0, feed: 1 })
    await frame({ feedLines: 4 }, { image: picture(10), print: 0, feed: 1 })
    expect(h.jobs.map((j) => j.tag)).toEqual([9]) // once, the picture at the second press
    expect(h.printers[0].feeds).toEqual([4])
  })

  it('a wired press while connecting prints its picture once connected', async () => {
    h.holdConnects = true
    await frame({}, { image: picture(11), print: 0 })
    now += 16
    await frame({}, { image: picture(11), print: 1 }) // still connecting
    now += 16
    await frame({}, { image: picture(12), print: 0 })
    expect(h.jobs).toEqual([])
    h.slow[0]()
    await flush()
    now += 16
    await frame({}, { image: picture(12), print: 0 })
    now += 16
    await frame({}, { image: picture(12), print: 0 })
    expect(h.jobs.map((j) => j.tag)).toEqual([11])
  })

  it('a press waiting for one printer is not printed on the next one chosen', async () => {
    h.holdConnects = true
    await frame({}, { image: picture(14), print: 0 })
    now += 16
    await frame({}, { image: picture(14), print: 1 }) // waits: still connecting
    h.holdConnects = false
    now += 16
    await frame({ deviceId: 'dev-2' }, { image: picture(14), print: 0 }) // another printer
    await flush()
    for (let i = 0; i < 3; i++) {
      now += 16
      await frame({ deviceId: 'dev-2' }, { image: picture(14), print: 0 })
    }
    expect(h.printers.at(-1)!.ready).toBe(true)
    expect(h.jobs).toEqual([])
  })

  it('a press with no printer paired is not kept for later', async () => {
    await frame({ deviceId: '' }, { image: picture(13), print: 1 })
    await connected({}, { image: picture(13), print: 0 })
    now += 16
    await frame({}, { image: picture(13), print: 0 })
    expect(h.jobs).toEqual([])
  })

  it('a new device or transport replaces the printer; Stop lets go of it', async () => {
    await connected()
    await frame({ transport: 'phomemo' })
    expect([h.printers[0].disposed, h.printers.length, h.printers[1].config.transport]).toEqual([
      true,
      2,
      'phomemo',
    ])
    resetNodeState()
    expect(h.printers[1].disposed).toBe(true)
  })
})
