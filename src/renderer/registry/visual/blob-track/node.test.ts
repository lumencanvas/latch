/**
 * Blob Track on frames painted cell by cell: the node's small analysis canvas reads back whatever
 * `h.luma` says, on an 80 × 40 grid (a 2:1 source). Drawing goes to a stand-in surface.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const GW = 80
const GH = 40
const h = vi.hoisted(() => ({
  luma: (_x: number, _y: number): number => 0,
  disposed: 0,
}))
vi.mock('../overlayCanvas', () => {
  // A 2D context that accepts any drawing call (and any property set).
  const noop = () =>
    new Proxy({} as Record<string | symbol, unknown>, {
      get: (t, p) => (typeof p === 'symbol' ? undefined : p in t ? t[p] : () => ({ width: 8 })),
    })
  return {
    createSurface: () => ({ canvas: { width: 160, height: 80 }, ctx: noop(), texture: 'surface' }),
    disposeSurface: () => void h.disposed++,
    drawableOf: (input: unknown) =>
      input && typeof input === 'object' && 'frame' in input ? input : null,
    fitSurface: () => {},
    publish: () => 'published',
    sizeOf: () => ({ w: 160, h: 80 }),
    techLabel: (n: number) => `#${n}`,
  }
})

import spec from '@latch/engine-ts/nodes/visual/blob-track'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its overlay canvas and analysis read-back are mocks of its own, not the recorders' canvases: the
// stories in node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const source = { frame: true }
const see = (controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'bt', inputs: { source }, controls })
/** Paint rectangles (in grid cells) at `level` over a `bg` background. */
const paint = (rects: Array<[number, number, number, number]>, level = 255, bg = 0) =>
  (h.luma = (x, y) =>
    rects.some(([rx, ry, rw, rh]) => x >= rx && x < rx + rw && y >= ry && y < ry + rh) ? level : bg)
type Blob = { id: number; x: number; y: number; w: number; h: number; size: number }
const blobsOf = (out: Map<string, unknown>) => out.get('blobs') as Blob[]

beforeEach(() => {
  resetNodeState()
  h.disposed = 0
  h.luma = () => 0
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        drawImage: () => {},
        getImageData: (_x: number, _y: number, w: number, hh: number) => {
          const data = new Uint8ClampedArray(w * hh * 4)
          for (let y = 0; y < hh; y++)
            for (let x = 0; x < w; x++) {
              const v = h.luma(x, y)
              data.set([v, v, v, 255], (y * w + x) * 4)
            }
          return { data, width: w, height: hh }
        },
      }) as never // getContext's overloads: this stands in for the 2D one
  )
})
afterEach(() => vi.restoreAllMocks())

describe('blob-track (Blob Track)', () => {
  it('outputs its resting values with no source', async () => {
    const out = await runNode(spec, { nodeId: 'none' })
    expect([
      out.get('count'),
      out.get('activity'),
      out.get('x'),
      out.get('y'),
      out.get('onset'),
    ]).toEqual([0, 0, 0.5, 0.5, 0])
    expect(out.get('blobs')).toEqual([])
  })

  it('boxes a bright patch: where it is, how big, and how much of the frame', async () => {
    paint([[20, 10, 8, 4]])
    const out = await see({ mode: 'bright' })
    const [b] = blobsOf(out)
    expect(out.get('count')).toBe(1)
    expect(b).toMatchObject({ x: 24 / GW, y: 12 / GH, w: 8 / GW, h: 4 / GH, size: 32 })
    expect([out.get('x'), out.get('y')]).toEqual([b.x, b.y])
    expect(out.get('activity')).toBeCloseTo(32 / (GW * GH))
    expect(out.get('texture')).toBe('published')
  })

  it('finds the biggest first, keeps at most Max Blobs, and skips ones under Min Size', async () => {
    paint([
      [2, 2, 3, 3],
      [40, 20, 6, 6],
      [70, 5, 1, 1],
    ])
    expect(blobsOf(await see({ mode: 'bright' })).map((b) => b.size)).toEqual([36, 9]) // the 1-cell one is under 2
    expect(blobsOf(await see({ mode: 'bright', maxBlobs: 1 })).map((b) => b.size)).toEqual([36])
    expect(blobsOf(await see({ mode: 'bright', minSize: 1 }))).toHaveLength(3)
  })

  it('cells touching only at a corner are two blobs', async () => {
    paint([
      [10, 10, 2, 2],
      [12, 12, 2, 2],
    ])
    expect(blobsOf(await see({ mode: 'bright' }))).toHaveLength(2)
  })

  it('keeps a blob’s id as it moves, and fires New Blob only when one appears', async () => {
    paint([[20, 10, 4, 4]])
    const first = await see({ mode: 'bright' })
    expect(first.get('onset')).toBe(1)
    paint([[22, 10, 4, 4]]) // moved two cells
    const moved = await see({ mode: 'bright' })
    expect(blobsOf(moved)[0].id).toBe(blobsOf(first)[0].id)
    expect(moved.get('onset')).toBe(0)
    paint([
      [22, 10, 4, 4],
      [60, 30, 3, 3],
    ])
    const more = await see({ mode: 'bright' })
    expect(more.get('onset')).toBe(1)
    expect(new Set(blobsOf(more).map((b) => b.id)).size).toBe(2)
  })

  it('in Dark mode, boxes what is darker than the rest', async () => {
    paint([[30, 15, 5, 5]], 30, 120) // a dark patch on mid grey (Dark's threshold is 77 here)
    const out = await see({ mode: 'dark' })
    expect(blobsOf(out)).toHaveLength(1)
    expect(blobsOf(out)[0].size).toBe(25)
  })

  it('in Motion mode, boxes what changed, and lets a thing that stops fade into the background', async () => {
    paint([], 0, 100)
    expect((await see({ mode: 'motion' })).get('count')).toBe(0) // the first frame is the background
    paint([[40, 20, 4, 4]], 250, 100)
    expect((await see({ mode: 'motion' })).get('count')).toBe(1)
    let out = new Map<string, unknown>()
    for (let f = 0; f < 40; f++) out = await see({ mode: 'motion' }) // it stays put
    expect(out.get('count')).toBe(0)
  })

  it('Sensitivity sets how big a change counts as motion', async () => {
    paint([], 0, 100)
    await see({ mode: 'motion', sensitivity: 0 })
    paint([[10, 10, 3, 3]], 130, 100) // a change of 30
    expect((await see({ mode: 'motion', sensitivity: 0 })).get('count')).toBe(0) // threshold 60
    resetNodeState()
    paint([], 0, 100)
    await see({ mode: 'motion', sensitivity: 1 })
    paint([[10, 10, 3, 3]], 130, 100)
    expect((await see({ mode: 'motion', sensitivity: 1 })).get('count')).toBe(1) // threshold 8
  })

  it('on Stop frees its surface', async () => {
    await see()
    resetNodeState()
    expect(h.disposed).toBe(1)
  })
})
