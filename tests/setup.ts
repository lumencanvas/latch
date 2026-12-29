/**
 * Vitest setup file
 * Mocks browser APIs that don't exist in happy-dom
 */

import { beforeAll, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { installCoreNodes } from './helpers/coreNode'
import type { CoreHook } from './helpers/testNode'
import { installVectorRecorder } from './helpers/vectorRecorder'

// N0 of the Rust rework: with LATCH_VECTORS=<dir>, runNode/runFrames record replay vectors for
// the nodes in native/ported.json (tests/helpers/vectorRecorder.ts). Off otherwise.
if (process.env.LATCH_VECTORS) installVectorRecorder(process.env.LATCH_VECTORS)

// With LATCH_ENGINE=core, runNode/runFrames run the Rust nodes behind the page's host
// (tests/helpers/coreNode.ts), for comparing with what the TypeScript ones recorded.
if (process.env.LATCH_ENGINE === 'core') {
  installCoreNodes()
  beforeAll(() => (globalThis as { __latchCore?: CoreHook }).__latchCore?.load())
}

// EEG Classify loads the biosignal wasm core from a URL, which under Node would be a fetch to a
// server that isn't there: read the package's file instead, the same bytes.
vi.mock('@hackbuild/biosignal', async (orig) => {
  const m = await orig<typeof import('@hackbuild/biosignal')>()
  return { ...m, loadBiosignal: () => m.loadBiosignal({ bytes: readFileSync('node_modules/@hackbuild/biosignal/wasm/biosignal.wasm') }) }
})

// Mock Web Worker
class MockWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null

  constructor(_url: string | URL) {
    // Workers in test environment are no-ops
  }

  postMessage(_message: unknown): void {
    // No-op in tests
  }

  terminate(): void {
    // No-op in tests
  }

  addEventListener(_type: string, _listener: EventListener): void {
    // No-op in tests
  }

  removeEventListener(_type: string, _listener: EventListener): void {
    // No-op in tests
  }
}

// Only set if not already defined
if (typeof Worker === 'undefined') {
  (globalThis as unknown as { Worker: typeof MockWorker }).Worker = MockWorker
}

// Mock ImageData — happy-dom does not provide the browser global, but the AI image
// executors' `convertToImageData` guards on `input instanceof ImageData` (and may
// construct one). Without this, any code path touching that guard throws
// ReferenceError in headless tests. Real-browser behavior is unaffected.
if (typeof globalThis.ImageData === 'undefined') {
  class MockImageData {
    data: Uint8ClampedArray
    width: number
    height: number
    constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight: number, height?: number) {
      if (typeof dataOrWidth === 'number') {
        this.width = dataOrWidth
        this.height = widthOrHeight
        this.data = new Uint8ClampedArray(this.width * this.height * 4)
      } else {
        this.data = dataOrWidth
        this.width = widthOrHeight
        this.height = height ?? 0
      }
    }
  }
  (globalThis as unknown as { ImageData: typeof ImageData }).ImageData =
    MockImageData as unknown as typeof ImageData
}

// Mock HTMLCanvasElement.getContext — happy-dom has no 2D canvas (before 21 the method was
// undefined; from 21 it returns null without a canvas adapter). The engine's still-hand-wired gcVisualState
// and the canvas-backed visual seeding paths call getContext('2d'); without this they
// crash in headless tests. Returns a no-op 2D context (any method access yields a
// no-op fn; getImageData/createImageData return a correctly-shaped buffer); WebGL
// contexts stay null so guarded WebGL branches take their fallback. No existing test
// reaches a real getContext call (it currently throws), so this only unblocks new
// headless coverage and cannot change current behavior.
if (
  typeof HTMLCanvasElement !== 'undefined' &&
  (typeof HTMLCanvasElement.prototype.getContext !== 'function' ||
    document.createElement('canvas').getContext('2d') === null)
) {
  const imageData = (w: number, h: number) => {
    const width = Math.max(0, Math.floor(w) || 0)
    const height = Math.max(0, Math.floor(h) || 0)
    return { data: new Uint8ClampedArray(width * height * 4), width, height }
  }
  const context2d = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'getImageData') return (_x: number, _y: number, w: number, h: number) => imageData(w, h)
        if (prop === 'createImageData') return (w: number, h: number) => imageData(w, h)
        if (prop === 'measureText') return () => ({ width: 0 })
        // Any other 2D-context member is read as a no-op function (covers drawImage,
        // save/restore/scale, fillRect, putImageData, etc.). Property writes
        // (e.g. ctx.fillStyle = ...) fall through to the Proxy's default set trap.
        return () => {}
      },
    },
  )
  ;(HTMLCanvasElement.prototype as unknown as {
    getContext: (contextId: string) => unknown
  }).getContext = function (contextId: string) {
    return contextId === '2d' ? context2d : null
  }
}

// Mock matchMedia if not present
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })
}
