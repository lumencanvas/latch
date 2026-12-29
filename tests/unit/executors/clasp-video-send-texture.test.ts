/**
 * CLASP Video Send drew a texture input's `image` straight onto its capture canvas. A render
 * target's image (any shader's or effect's output) is only `{ width, height, depth }`, which
 * Chrome's drawImage refuses with a TypeError: the error was caught and logged, and nothing was
 * ever sent. It now copies such a texture to a canvas, as the overlay nodes do (`overlayCanvas.drawableOf`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as THREE from 'three'

const h = vi.hoisted(() => ({ clients: [] as Array<{ connected: boolean }> }))
const drawable = vi.hoisted(() => vi.fn((_texture: unknown, canvas: unknown) => canvas))

vi.mock('@clasp-to/core', () => {
  class ClaspBuilder {
    constructor(public url: string) {}
    name() { return this }
    reconnect() { return this }
    token() { return this }
    async connect() {
      const c = {
        connected: true,
        session: 's',
        close: () => { c.connected = false },
        onDisconnect: () => {},
        onError: () => {},
        on: () => () => {},
        set: () => {},
        stream: () => {},
      }
      h.clients.push(c)
      return c
    }
  }
  return { ClaspBuilder, Clasp: class {} }
})
vi.mock('@/stores/connections', () => ({ useConnectionsStore: () => ({ connections: [] }) }))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({ drawable }) }))
vi.mock('@/services/visual/imageData', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  // The GPU readback: a render's pixels.
  convertToImageData: vi.fn(() => ({ width: 4, height: 2, data: new Uint8ClampedArray(4 * 2 * 4) })),
}))

import { collectedLifecycles } from '@/engine/nodeState'
import { convertToImageData } from '@/services/visual/imageData'
import connectionNode from '@latch/engine-ts/nodes/clasp/clasp-connection'
import videoSendNode from '@latch/engine-ts/nodes/clasp/clasp-video-send'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

const stop = () => { for (const l of collectedLifecycles()) if (l.label === 'clasp') l.disposeAll() }
const context = (nodeId: string, inputs: Map<string, unknown>, controls: Map<string, unknown>) => ({
  nodeId,
  inputs,
  controls,
  definition: { controls: [] } as unknown as ExecutionContext['definition'],
  deltaTime: 0,
  totalTime: 0,
  frameCount: 0,
} as ExecutionContext)

/** What was drawn on any 2D canvas; like Chrome's, drawImage takes only a picture. */
const drawn: unknown[] = []
const encoded: unknown[] = []
const configs: VideoEncoderConfig[] = []

beforeEach(() => {
  stop()
  h.clients.length = 0
  drawn.length = 0
  encoded.length = 0
  configs.length = 0
  vi.mocked(convertToImageData).mockClear()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage(src: unknown) {
      if (!(src instanceof HTMLCanvasElement || src instanceof HTMLVideoElement || src instanceof HTMLImageElement)) {
        throw new TypeError("Failed to execute 'drawImage' on 'CanvasRenderingContext2D': The provided value is not of type '(CanvasImageSource)'.")
      }
      drawn.push(src)
    },
    putImageData() {},
  } as unknown as RenderingContext)
  vi.stubGlobal('VideoFrame', class { close() {} })
  vi.stubGlobal('VideoEncoder', class {
    state = 'unconfigured'
    encodeQueueSize = 0
    configure(config: VideoEncoderConfig) { this.state = 'configured'; configs.push(config) }
    close() { this.state = 'closed' }
    encode(frame: unknown) { encoded.push(frame) }
    static async isConfigSupported() { return { supported: true } }
  })
})

afterEach(() => {
  stop()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('CLASP Video Send and a texture input', () => {
  it("sends a render target's texture, copied to a canvas, since its image is no picture", async () => {
    await connectionNode.executor!(context('conn', new Map(), new Map<string, unknown>([['connectionId', 'c1'], ['url', 'ws://x']])))
    const render = new THREE.WebGLRenderTarget(4, 2).texture

    const out = await videoSendNode.executor!(context(
      'send',
      new Map<string, unknown>([['texture', render]]),
      new Map<string, unknown>([['connectionId', 'c1'], ['autoStart', true]]),
    ))

    expect(out.get('broadcasting')).toBe(true)
    expect(drawable).toHaveBeenCalledWith(render, drawn[0])
    expect(convertToImageData).not.toHaveBeenCalled()
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toBeInstanceOf(HTMLCanvasElement)
    expect(encoded).toHaveLength(1)
  })

  it("draws a canvas texture's own canvas, with no readback", async () => {
    await connectionNode.executor!(context('conn', new Map(), new Map<string, unknown>([['connectionId', 'c1'], ['url', 'ws://x']])))
    const canvas = document.createElement('canvas')
    canvas.width = 8
    canvas.height = 6
    const texture = new THREE.CanvasTexture(canvas)

    await videoSendNode.executor!(context(
      'send',
      new Map<string, unknown>([['texture', texture]]),
      new Map<string, unknown>([['connectionId', 'c1'], ['autoStart', true]]),
    ))

    expect(convertToImageData).not.toHaveBeenCalled()
    expect(drawn).toEqual([canvas])
    expect(encoded).toHaveLength(1)
  })
})

/** The largest picture an H.264 level allows, in 16 × 16 blocks (Table A-1): Chrome refuses a larger one. */
const LEVEL_BLOCKS: Record<string, number> = { '1e': 1620, '1f': 3600, '28': 8192 }

describe("CLASP Video Send's encoder", () => {
  it.each(['low', 'medium', 'high'])('asks for a level its picture fits in, at %s quality', async (quality) => {
    await connectionNode.executor!(context('conn', new Map(), new Map<string, unknown>([['connectionId', 'c1'], ['url', 'ws://x']])))
    await videoSendNode.executor!(context(
      'send',
      new Map<string, unknown>([['texture', new THREE.CanvasTexture(document.createElement('canvas'))]]),
      new Map<string, unknown>([['connectionId', 'c1'], ['autoStart', true], ['quality', quality]]),
    ))
    const { codec, width, height } = configs[0]
    expect(Math.ceil(width / 16) * Math.ceil(height / 16)).toBeLessThanOrEqual(LEVEL_BLOCKS[codec.slice(-2)])
  })
})
