/**
 * The OpenCV nodes' worker ops, for the native kernels to match (native/crates/latch-cv). The
 * app's own worker runs here unchanged, on the opencv.js 4.9.0 build it serves
 * (tests/helpers/opencvWorker.ts), and gets the messages the facade sends it. Each
 * process message's frame, op and params, and the worker's reply (the RGBA frame and the op's
 * outputs, or its error), are written in order to `<LATCH_VECTORS>/_opencv/worker.json`, so
 * the stateful ops (optical flow's previous frame, MOG2's model) replay as sequences. Only runs
 * with LATCH_VECTORS=<dir>.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { openCvWorker } from '../../helpers/opencvWorker'

const dir = process.env.LATCH_VECTORS

type Msg = Record<string, unknown>

/** A seeded generator (the recorders' LCG), so every run draws the same frames. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0
    return s >>> 8
  }
}

type Kind = 'noise' | 'shapes' | 'gradient' | 'waves' | 'alpha' | 'flat' | 'blobs'

/** An RGBA frame of `kind`, `w`×`h`, shifted by `dx`,`dy` (a sequence's motion). */
function frame(kind: Kind, w: number, h: number, seed = 1, dx = 0, dy = 0): Uint8ClampedArray {
  const r = rng(seed)
  const out = new Uint8ClampedArray(w * h * 4)
  // Shapes: rectangles and discs of their own colours on a dark ground, drawn back to front.
  const shapes = Array.from({ length: 5 }, () => ({
    disc: r() % 2 === 0,
    x: (r() % Math.max(1, w)) - w / 8,
    y: (r() % Math.max(1, h)) - h / 8,
    s: 2 + (r() % Math.max(2, Math.floor(Math.min(w, h) / 2))),
    c: [r() % 256, r() % 256, r() % 256],
  }))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const X = x - dx
      const Y = y - dy
      let c: number[]
      switch (kind) {
        case 'noise':
          c = [r() % 256, r() % 256, r() % 256, 255]
          break
        case 'gradient':
          c = [Math.floor((255 * X) / Math.max(1, w - 1)), Math.floor((255 * Y) / Math.max(1, h - 1)), (X + Y) & 255, 255]
          break
        case 'waves': {
          const v = 128 + 60 * Math.sin(X / 3.1) + 50 * Math.cos(Y / 2.3) + (r() % 21) - 10
          c = [v, 255 - v, (v * 0.5 + 40) | 0, 255]
          break
        }
        case 'alpha':
          c = [r() % 256, r() % 256, r() % 256, r() % 256]
          break
        case 'flat':
          c = [90, 90, 90, 255]
          break
        case 'blobs': {
          // Cells of 4×4 lit or not, rings and specks: many borders, some nested.
          const cell = (Math.imul((X >> 2) + 1, 73856093) ^ Math.imul((Y >> 2) + 1, 19349663)) >>> 0
          const ring = ((X - w / 2) ** 2 + (Y - h / 2) ** 2) ** 0.5
          const lit = (cell % 3 === 0) !== (Math.floor(ring / 6) % 2 === 1) || r() % 97 === 0
          c = lit ? [230, 220, 210, 255] : [15, 15, 15, 255]
          break
        }
        default: {
          c = [20, 24, 30, 255]
          for (const s of shapes) {
            const inside = s.disc ? (X - s.x - s.s / 2) ** 2 + (Y - s.y - s.s / 2) ** 2 <= (s.s / 2) ** 2 : X >= s.x && X < s.x + s.s && Y >= s.y && Y < s.y + s.s
            if (inside) c = [...s.c, 255]
          }
          const n = (r() % 7) - 3
          c = [c[0] + n, c[1] + n, c[2] + n, 255]
        }
      }
      out.set(c.map((v) => Math.max(0, Math.min(255, Math.round(v)))), i)
    }
  }
  return out
}

const b64 = (b: Uint8Array | Uint8ClampedArray) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64')

interface Case {
  node: string
  op: string
  params: Msg
  kind: Kind
  w: number
  h: number
  seed?: number
  dx?: number
  dy?: number
}

const SIZES: Array<[number, number]> = [
  [1, 1],
  [2, 3],
  [7, 5],
  [33, 17],
  [64, 48],
]
const KINDS: Kind[] = ['shapes', 'noise', 'gradient', 'waves', 'alpha', 'flat']

/** Every op over frames of each kind and size, on parameters across the executors' ranges. */
function stateless(): Case[] {
  const out: Case[] = []
  let n = 0
  const each = (op: string, params: Msg[], sizes = SIZES, kinds = KINDS) => {
    for (const p of params) for (const [w, h] of sizes) for (const kind of kinds) out.push({ node: `n${n++ % 7}`, op, params: p, kind, w, h, seed: n })
  }
  const big = SIZES.slice(2)
  each('grayscale', [{}])
  each('canny', [
    { lowThreshold: 50, highThreshold: 150 },
    { lowThreshold: 0, highThreshold: 0 },
    { lowThreshold: 120, highThreshold: 40 },
    { lowThreshold: 20.5, highThreshold: 60.7 },
    { lowThreshold: 300, highThreshold: 900 },
  ])
  each(
    'threshold',
    [
      ...[0, 127, 127.5, 255, -5, 300].flatMap((threshold) => [false, true].map((invert) => ({ mode: 'binary', threshold, invert, blockSize: 11, c: 2 }))),
      ...[false, true].map((invert) => ({ mode: 'otsu', threshold: 127, invert, blockSize: 11, c: 2 })),
      ...[3, 11, 31].flatMap((blockSize) => [2, -3, 0.5].map((c) => ({ mode: 'adaptive', threshold: 127, invert: false, blockSize, c }))),
      { mode: 'adaptive', threshold: 127, invert: true, blockSize: 5, c: 4 },
      { mode: 'something', threshold: 99, invert: false, blockSize: 11, c: 2 },
    ],
    big,
  )
  each('blur', [1, 3, 5, 7, 11, 15, 31, 51].map((kernel) => ({ mode: 'gaussian', kernel })).concat([3, 5, 7, 9].map((kernel) => ({ mode: 'median', kernel }))), big)
  each(
    'morphology',
    ['erode', 'dilate', 'open', 'close', 'gradient', 'other'].flatMap((operation) => [1, 3, 5].flatMap((kernel) => [1, 2, 3].map((iterations) => ({ operation, kernel, iterations })))),
    big,
    ['shapes', 'noise', 'alpha'],
  )
  each(
    'contours',
    [
      { threshold: 127, minArea: 100, lineWidth: 2, color: '#00ff00' },
      { threshold: 60, minArea: 0, lineWidth: 1, color: '#FF8800' },
      { threshold: 200, minArea: 5, lineWidth: 3, color: 'not a colour' },
      { threshold: 0, minArea: 1, lineWidth: 5, color: '#123456' },
      { threshold: 127.5, minArea: 2.5, lineWidth: 4, color: '' },
    ],
    SIZES,
    ['shapes', 'noise', 'gradient', 'flat', 'blobs'],
  )
  // Larger frames full of borders: the contours' order and every drawing path.
  each(
    'contours',
    [
      { threshold: 127, minArea: 0, lineWidth: 1, color: '#00ff00' },
      { threshold: 127, minArea: 3, lineWidth: 2, color: '#ff00ff' },
      { threshold: 100, minArea: 0, lineWidth: 6, color: '#0000ff' },
    ],
    [[160, 120]],
    ['blobs', 'shapes'],
  )
  each('canny', [{ lowThreshold: 30, highThreshold: 90 }], [[160, 120]], ['blobs', 'waves'])
  each(
    'corners',
    [
      { maxCorners: 100, quality: 0.01, minDistance: 10, radius: 4, color: '#ff3030' },
      { maxCorners: 1, quality: 0.001, minDistance: 1, radius: 1, color: '#00ff00' },
      { maxCorners: 5, quality: 0.3, minDistance: 3.5, radius: 9, color: '#ffffff' },
      { maxCorners: 40, quality: 1, minDistance: 2, radius: 2, color: 'x' },
    ],
    SIZES,
    ['shapes', 'noise', 'gradient', 'waves', 'flat'],
  )
  // Larger frames with many corners: the grid's spacing, ties, and the anti-aliased circles at
  // every step EllipseEx takes (radius under 3, 10, 15 and above), some across the edges.
  each(
    'corners',
    [
      { maxCorners: 100, quality: 0.01, minDistance: 10, radius: 4, color: '#ff3030' },
      { maxCorners: 500, quality: 0.001, minDistance: 1, radius: 2, color: '#30a0ff' },
      { maxCorners: 30, quality: 0.05, minDistance: 25, radius: 12, color: '#ffffff' },
      { maxCorners: 12, quality: 0.1, minDistance: 5.5, radius: 20, color: '#00ff00' },
      { maxCorners: 60, quality: 0.02, minDistance: 3, radius: 7, color: '#000000' },
    ],
    [[160, 120]],
    ['blobs', 'shapes', 'noise', 'waves'],
  )
  return out
}

/** Optical flow and MOG2: frames in sequence per node, a size change, new params, a dispose. */
function sequences(): Array<Case | { dispose: string } | { disposeAll: true }> {
  const out: Array<Case | { dispose: string } | { disposeAll: true }> = []
  const run = (node: string, op: string, params: Msg, kind: Kind, w: number, h: number, steps: Array<[number, number]>, seed = 7) => {
    for (const [dx, dy] of steps) out.push({ node, op, params, kind, w, h, seed, dx, dy })
  }
  const moves: Array<[number, number]> = [
    [0, 0],
    [1, 0],
    [2, 1],
    [4, 1],
    [4, 3],
    [3, 3],
  ]
  run('flow-a', 'optical-flow', { winSize: 15, levels: 3 }, 'shapes', 64, 48, moves)
  run('flow-b', 'optical-flow', { winSize: 3, levels: 1 }, 'waves', 33, 17, moves)
  // Pyramids: one level at an exact half (the area average) and at an odd size (bilinear), two
  // and three levels (a quarter and an eighth, bilinear), an even window.
  run('flow-c', 'optical-flow', { winSize: 15, levels: 3 }, 'blobs', 160, 128, moves.slice(0, 4))
  run('flow-d', 'optical-flow', { winSize: 4, levels: 2 }, 'shapes', 129, 97, moves.slice(0, 3))
  run('flow-e', 'optical-flow', { winSize: 9, levels: 5 }, 'waves', 264, 264, moves.slice(0, 3))
  run('flow-a', 'optical-flow', { winSize: 15, levels: 3 }, 'shapes', 33, 17, moves.slice(0, 3))
  run('flow-c', 'optical-flow', { winSize: 9, levels: 5 }, 'gradient', 7, 5, moves.slice(0, 3))
  run('flow-d', 'optical-flow', { winSize: 21, levels: 2 }, 'flat', 2, 3, moves.slice(0, 2))
  out.push({ dispose: 'flow-b' })
  run('flow-b', 'optical-flow', { winSize: 5, levels: 2 }, 'waves', 33, 17, moves.slice(0, 3))
  run('bg-a', 'background-subtraction', { history: 500, varThreshold: 16, detectShadows: true }, 'shapes', 64, 48, moves.concat(moves))
  run('bg-b', 'background-subtraction', { history: 3, varThreshold: 4.5, detectShadows: false }, 'waves', 33, 17, moves)
  run('bg-a', 'background-subtraction', { history: 500, varThreshold: 30, detectShadows: true }, 'shapes', 64, 48, moves.slice(0, 3))
  run('bg-c', 'background-subtraction', { history: 1, varThreshold: 0, detectShadows: true }, 'noise', 7, 5, moves.slice(0, 4))
  out.push({ disposeAll: true })
  run('bg-a', 'background-subtraction', { history: 10, varThreshold: 16, detectShadows: true }, 'alpha', 7, 5, moves.slice(0, 3))
  // Long enough for the weakest modes to fall under the complexity prior and be pruned, all five
  // Gaussians to fill (the weakest replaced), and shadows to show: a scene that keeps changing.
  const walk: Array<[number, number]> = Array.from({ length: 90 }, (_, i) => [(i * 7) % 23, (i * 3) % 11])
  run('bg-d', 'background-subtraction', { history: 20, varThreshold: 16, detectShadows: true }, 'shapes', 24, 18, walk)
  run('bg-e', 'background-subtraction', { history: 8, varThreshold: 9, detectShadows: true }, 'blobs', 20, 16, walk.slice(0, 60))
  run('bg-f', 'background-subtraction', { history: 6, varThreshold: 16, detectShadows: false }, 'noise', 16, 12, walk.concat(walk))
  run('flow-a', 'optical-flow', { winSize: 15, levels: 3 }, 'shapes', 64, 48, moves.slice(0, 2))
  out.push({ node: 'x', op: 'no-such-op', params: {}, kind: 'flat', w: 2, h: 2 })
  return out
}

describe.skipIf(!dir)('OpenCV worker ops', () => {
  it('records each op on opencv.js 4.9.0', async () => {
    const { send } = await openCvWorker()
    const steps = [...stateless(), ...sequences()]
    const cases: Msg[] = []
    let id = 10
    for (const s of steps) {
      if ('dispose' in s) {
        send({ type: 'dispose', nodeId: s.dispose })
        cases.push({ dispose: s.dispose })
        continue
      }
      if ('disposeAll' in s) {
        send({ type: 'disposeAll' })
        cases.push({ disposeAll: true })
        continue
      }
      const data = frame(s.kind, s.w, s.h, s.seed, s.dx, s.dy)
      const [reply] = send({ type: 'process', id: id++, nodeId: s.node, op: s.op, params: s.params, width: s.w, height: s.h, data: data.slice() })
      const r = reply as { ok: boolean; width?: number; height?: number; data?: Uint8ClampedArray; extra?: Msg; error?: string }
      cases.push({
        node: s.node,
        op: s.op,
        params: s.params,
        width: s.w,
        height: s.h,
        input: b64(data),
        ...(r.ok ? { output: { width: r.width, height: r.height, data: b64(r.data!), extra: r.extra ?? {} } } : { error: r.error }),
      })
    }
    const out = path.join(dir!, '_opencv')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'worker.json'), JSON.stringify({ opencv: '4.9.0', cases }))
    expect(cases.length).toBeGreaterThan(100)
  }, 600_000)

  // cornerMinEigenVal (block 3, aperture 3), the score Corners ranks by, bit for bit: the corners
  // themselves are whole pixels, which most last-bit differences never move.
  it('records the minimum-eigenvalue score', async () => {
    const { evaluate } = await openCvWorker()
    const eig = `(cv, w, h, bytes) => {
      const src = cv.matFromArray(h, w, cv.CV_8UC1, Array.from(bytes))
      const d = new cv.Mat(); cv.cornerMinEigenVal(src, d, 3, 3)
      const out = new Uint8Array(new Float32Array(d.data32F).buffer)
      src.delete(); d.delete()
      return out
    }`
    const cases: Msg[] = []
    for (const [w, h] of [[1, 1], [2, 3], [7, 5], [33, 17], [64, 48], [9, 1], [1, 9], [160, 120]]) {
      for (const kind of ['noise', 'waves', 'shapes', 'blobs', 'gradient'] as const) {
        const rgba = frame(kind, w, h, w + h)
        const gray = new Uint8Array(w * h)
        for (let i = 0; i < w * h; i++) gray[i] = rgba[i * 4]
        cases.push({ width: w, height: h, input: b64(gray), output: b64(evaluate(eig, w, h, gray) as Uint8Array) })
      }
    }
    const out = path.join(dir!, '_opencv')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'eigen32.json'), JSON.stringify({ opencv: '4.9.0', cases }))
    expect(cases.length).toBe(40)
  }, 600_000)

  // calcOpticalFlowFarneback's field, bit for bit: the picture rounds it to bytes.
  it('records the Farneback flow', async () => {
    const { evaluate } = await openCvWorker()
    const farneback = `(cv, w, h, levels, win, a, b) => {
      const p = cv.matFromArray(h, w, cv.CV_8UC1, Array.from(a))
      const n = cv.matFromArray(h, w, cv.CV_8UC1, Array.from(b))
      const f = new cv.Mat(); cv.calcOpticalFlowFarneback(p, n, f, 0.5, levels, win, 3, 5, 1.2, 0)
      const out = new Uint8Array(new Float32Array(f.data32F).buffer)
      p.delete(); n.delete(); f.delete()
      return out
    }`
    const gray = (rgba: Uint8ClampedArray, n: number) => {
      const g = new Uint8Array(n)
      for (let i = 0; i < n; i++) g[i] = rgba[i * 4]
      return g
    }
    const cases: Msg[] = []
    const shapes: Array<[number, number, number, number, Kind]> = [
      [33, 17, 1, 3, 'waves'],
      [64, 48, 3, 15, 'shapes'],
      [160, 128, 3, 15, 'blobs'],
      [129, 97, 2, 4, 'shapes'],
      [264, 264, 5, 9, 'waves'],
      [70, 40, 2, 1, 'noise'],
    ]
    for (const [w, h, levels, win, kind] of shapes) {
      const a = gray(frame(kind, w, h, 7, 0, 0), w * h)
      const b = gray(frame(kind, w, h, 7, 3, 2), w * h)
      cases.push({ width: w, height: h, levels, win, prev: b64(a), next: b64(b), output: b64(evaluate(farneback, w, h, levels, win, a, b) as Uint8Array) })
    }
    const out = path.join(dir!, '_opencv')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'farneback.json'), JSON.stringify({ opencv: '4.9.0', cases }))
    expect(cases.length).toBe(6)
  }, 600_000)

  // The float32 GaussianBlur the adaptive threshold takes its mean with, its output bit for bit:
  // the thresholded picture rounds a last-bit difference away almost always.
  it('records the float Gaussian blur', async () => {
    const { evaluate } = await openCvWorker()
    const blur = `(cv, w, h, k, bytes) => {
      const src = cv.matFromArray(h, w, cv.CV_8UC1, Array.from(bytes))
      const f = new cv.Mat(); src.convertTo(f, cv.CV_32F)
      const d = new cv.Mat(); cv.GaussianBlur(f, d, new cv.Size(k, k), 0, 0, cv.BORDER_REPLICATE)
      const out = new Uint8Array(new Float32Array(d.data32F).buffer)
      src.delete(); f.delete(); d.delete()
      return out
    }`
    const cases: Msg[] = []
    for (const [w, h] of [[1, 1], [2, 3], [7, 5], [33, 17], [64, 48], [9, 1], [1, 9]]) {
      for (const k of [3, 5, 7, 9, 11, 13, 21, 31, 51]) {
        for (const kind of ['noise', 'waves', 'shapes'] as const) {
          const rgba = frame(kind, w, h, k)
          const gray = new Uint8Array(w * h)
          for (let i = 0; i < w * h; i++) gray[i] = rgba[i * 4]
          const out = evaluate(blur, w, h, k, gray) as Uint8Array
          cases.push({ width: w, height: h, kernel: k, input: b64(gray), output: b64(out) })
        }
      }
    }
    const out = path.join(dir!, '_opencv')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'blur32.json'), JSON.stringify({ opencv: '4.9.0', cases }))
    expect(cases.length).toBe(189)
  }, 600_000)
})
