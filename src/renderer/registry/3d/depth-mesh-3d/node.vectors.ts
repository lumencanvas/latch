/**
 * Depth to 3D's stories, on the real wasm core (loaded before the node records, as a running flow
 * has it; the native port links the same Rust crate). The grid wires no depth map, so these are
 * where clouds and reliefs are built:
 *
 * - The cloud: no map, then a 0–255 disc, the same map again (moved by Size, Scatter, the point
 *   size and colour, not rebuilt), every pixel, a wider view, a colour picture, a cut that leaves
 *   nothing, a 0–1 map with the picture, Export (a coloured PLY), a plain array, a map too short
 *   to read, Export (a PLY), a map of strings (compared as strings while its largest is found),
 *   and something that isn't a map. A map with no width, which the core refuses, is a grid
 *   sequence (`refused`), since a story ends at a frame that throws.
 * - The relief: Export before the node has run, a coarse relief (made within its frame, its count
 *   the frame after), Export (an STL), wider and smoothed and inverted, a flat map (all cut), a
 *   colour picture, to the cloud and back, a map the relief can't take, Export again, and Stop.
 *
 * Maps are new objects only where the story means a new depth result: the node rebuilds on a new
 * data array, and a replay knows an object given again (`same`), not an array inside a new one.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { depthMeshCore } from '@latch/engine-ts/nodes/3d/depth-mesh-3d/core'

/** Depth Estimation's shape: 0–255, a nearer disc (200) on a far wall (40). */
function disc(w: number, h: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(w * h).fill(40)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if ((x - w / 2) ** 2 + (y - h / 2) ** 2 < (h / 3) ** 2) data[y * w + x] = 200
  return { width: w, height: h, data }
}

const DISC = disc(40, 30)
/** 0 to 1 already: a slope with a step. */
const RAMP = (() => {
  const w = 24
  const h = 16
  const data = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = 0.2 + 0.5 * (x / (w - 1)) + (x > 12 && y > 6 ? 0.25 : 0)
  return { width: w, height: h, data }
})()
/** A plain array, a near block on a ramp. */
const PLAIN = (() => {
  const w = 12
  const h = 10
  const data: number[] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.push(x > 3 && x < 9 && y > 2 && y < 8 ? 230 : 20 + 10 * x)
  return { width: w, height: h, data }
})()
const FLAT = { width: 16, height: 12, data: new Uint8Array(16 * 12).fill(128) }
const SHORT = { width: 10, height: 10, data: [1, 2, 3] }
/** Compared as strings while the largest is found ('9' beats '10', 'x' beats '9'): 'x' isn't above 1, so it's read as 0–1. */
const STRINGS = { width: 3, height: 3, data: ['10', '9', '3', '200', '0', '12', 'x', '9', '100'] }
const NO_WIDTH = { width: Number.NaN, height: 3, data: [1, 2, 3] }

const cam = { $texture: 'cam' }

const cloud: Step[] = [
  { inputs: {}, controls: {} },
  { inputs: { depth: DISC }, controls: {} },
  { inputs: { depth: DISC, size: 3, scatter: 0.5 }, controls: { pointSize: 0.05, colorHex: '#ff8800' } },
  { inputs: { depth: DISC }, controls: { detail: 1, cut: 0 } },
  // Depth's control is read through the wired map (an object, so its default): only the view changes.
  { inputs: { depth: DISC }, controls: { detail: 1, cut: 0, fov: 120, depth: 2.5 } },
  { inputs: { depth: DISC, color: cam }, controls: { detail: 1, cut: 0, fov: 120, scatter: 20 }, net: [{ texture: ['cam', 32, 24] }] },
  { inputs: { depth: DISC, color: cam }, controls: { cut: 0.95 } },
  { inputs: { depth: RAMP, color: cam }, controls: { detail: 3, size: 0.5 } },
  // Export: the 0–1 map's cloud, coloured from the picture as it was (read back at its size).
  { inputs: { depth: PLAIN }, controls: { detail: 1, cut: 0 }, action: 'export' },
  { inputs: { depth: SHORT }, controls: { detail: 1, cut: 0 } },
  // Export: the plain array's cloud, with no picture wired.
  { inputs: { depth: SHORT }, controls: { detail: 1, cut: 0 }, action: 'export' },
  { inputs: { depth: STRINGS }, controls: { detail: 1, cut: 0 } },
  { inputs: { depth: 'A' }, controls: { detail: 1, cut: 0 } },
]

/**
 * A map with no width: the core refuses it (the frame throws), the same map isn't tried again,
 * a new setting tries it again. A grid sequence, which goes on after a frame throws.
 */
const refused: Step[] = [
  { inputs: { depth: DISC }, controls: { detail: 4 } },
  { inputs: { depth: NO_WIDTH }, controls: { detail: 4 } },
  { inputs: { depth: NO_WIDTH }, controls: { detail: 4 } },
  { inputs: { depth: NO_WIDTH }, controls: { detail: 3 } },
  { inputs: { depth: RAMP }, controls: { detail: 3 } },
]

const relief = { mode: 'relief', cells: 8 }
const reliefStory: Step[] = [
  { inputs: { depth: DISC }, controls: relief, action: 'export' },
  { inputs: { depth: DISC }, controls: relief },
  { inputs: { depth: DISC }, controls: relief, action: 'export' },
  { inputs: { depth: DISC, size: 1.5 }, controls: { ...relief, printWidth: 100, smooth: 2, invert: true, cells: 20 } },
  { inputs: { depth: DISC }, controls: { ...relief, printWidth: 100, smooth: 6, cells: 20, reliefHeight: 10, base: 0 } },
  { inputs: { depth: FLAT }, controls: relief },
  { inputs: { depth: FLAT, color: cam }, controls: { ...relief, colorHex: 'tomato' }, net: [{ texture: ['cam', 32, 24] }] },
  { inputs: { depth: RAMP, color: cam }, controls: { cells: 8, detail: 4 } },
  { inputs: { depth: RAMP }, controls: { ...relief, cut: 0.4 } },
  { inputs: { depth: RAMP }, controls: { ...relief, cut: 0.4 }, action: 'export' },
  { inputs: { depth: NO_WIDTH }, controls: relief },
  { inputs: { depth: NO_WIDTH }, controls: relief },
  { inputs: { depth: DISC }, controls: relief, stop: true },
  { inputs: { depth: DISC }, controls: relief },
]

export default defineVectors({
  prepare: async () => {
    // The core from its file (the recorders' fetch answers nothing).
    const { readFileSync } = await import('node:fs')
    const { createRequire } = await import('node:module')
    const wasm = readFileSync(createRequire(import.meta.url).resolve('@hackbuild/depth-mesh/depth-mesh.wasm'))
    const fetch = globalThis.fetch
    const bytes = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength)
    globalThis.fetch = (async () => ({ ok: true, status: 200, arrayBuffer: async () => bytes })) as unknown as typeof fetch
    try {
      await depthMeshCore.load()
    } finally {
      globalThis.fetch = fetch
    }
  },
  sequences: [refused],
  net: [cloud, reliefStory],
})
