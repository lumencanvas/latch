/**
 * This node's own scenarios for the vector recorders (see tests/helpers/vectorScenarios.ts).
 * Natively the splat readers are compiled in, there from the first frame; the recorders load
 * Spark first and run its worker in their own thread (tests/helpers/fakeWorker.ts), so a load
 * lands between two frames, as a native one does. Small files written into `data:` URLs load for
 * real (the page answers its own data at once); a library file's fetch waits on a network that
 * answers nothing here. The Galaxy sample loads in the flows (splat-galaxy and native/flows'
 * splats.latch), where the site answers its files.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { prepareSpark } from '../../../../../tests/helpers/fakeWorker'

const at = (controls: Record<string, unknown>, inputs: Record<string, unknown> = {}): Step => ({ inputs, controls })
const dataUrl = (bytes: Uint8Array) => `data:application/octet-stream;base64,${btoa(String.fromCharCode(...bytes))}`

/** Antimatter15's .splat: per splat, its centre and scales (f32), RGBA and a packed quaternion. */
function splatFile(n: number): Uint8Array {
  const out = new Uint8Array(n * 32)
  const v = new DataView(out.buffer)
  for (let i = 0; i < n; i++) {
    const o = i * 32
    ;[i * 0.1, -i * 0.2, 0.5, 0.05, 0.04, 0.03].forEach((x, k) => v.setFloat32(o + k * 4, x, true))
    out.set([200, 100 + i, 50, 255, 128, 128, 128, 255], o + 24)
  }
  return out
}

/** A binary PLY as 3DGS training writes it: centre, colour, opacity, scales and rotation. */
function plyFile(n: number): Uint8Array {
  const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3']
  const head = `ply\nformat binary_little_endian 1.0\nelement vertex ${n}\n${props.map((p) => `property float ${p}\n`).join('')}end_header\n`
  const h = new TextEncoder().encode(head)
  const out = new Uint8Array(h.length + n * props.length * 4)
  out.set(h)
  const v = new DataView(out.buffer)
  for (let i = 0; i < n; i++) {
    const row = [i, i * 2, -1, 0.5, 0.2, -0.3, 2, -3, -3.5, -4, 1, 0, 0, 0]
    row.forEach((x, k) => v.setFloat32(h.length + (i * props.length + k) * 4, x, true))
  }
  return out
}

/** Niantic's SPZ (version 2), gzipped: five splats, made by a script for these vectors. */
const SPZ5 = 'data:application/octet-stream;base64,H4sIAAAAAAAA//NzDw5gYmBgYAViBh4g/vAfxPrxH4RYwAwg4AAzOMAqgAwBBhD68f/ElgU9FSnTTiCjiqYeZNSACgAtzEmCbwAAAA=='
const SPLAT3 = dataUrl(splatFile(3))
const PLY4 = dataUrl(plyFile(4))
const JUNK = dataUrl(new TextEncoder().encode('not a splat file at all'))

export default defineVectors({
  prepare: () => prepareSpark(),
  sequences: [
    // A .splat (its format chosen: a data: URL has no name), then its look changing, then cleared.
    [
      at({ format: 'splat' }, { url: SPLAT3 }),
      at({ format: 'splat' }, { url: SPLAT3 }),
      at({ format: 'splat', flip: false, scale: 2.5, opacity: 0.4, tint: '#ff8000' }, { url: SPLAT3 }),
      at({ format: 'splat', scale: -3, opacity: 7, tint: 'nonsense' }, { url: SPLAT3 }),
      at({ format: 'splat' }, { url: '' }),
      at({ format: 'splat' }, {}),
    ],
    // PLY and SPZ read from their first bytes; a file that is neither; one format for another.
    [at({}, { url: PLY4 }), at({}, { url: PLY4 }), at({}, { url: SPZ5 }), at({}, { url: SPZ5 }), at({}, { url: JUNK }), at({}, { url: JUNK })],
    [at({ format: 'ply' }, { url: SPZ5 }), at({ format: 'ply' }, { url: SPZ5 }), at({ format: 'spz' }, { url: SPZ5 }), at({ format: 'spz' }, { url: SPZ5 })],
    // A format change reloads; an unknown one is Auto's; the old splats stay up while it loads.
    [at({ format: 'spz' }, { url: SPZ5 }), at({ format: 'auto' }, { url: SPZ5 }), at({ format: 'weird' }, { url: SPZ5 }), at({ format: 'weird' }, { url: SPZ5 })],
    // A library file: the sample's fetch waits; one the library doesn't have; a URL overrides it.
    [at({ file: 'sample:galaxy' }), at({ file: 'sample:galaxy' }), at({ file: 'asset_missing' }), at({ file: 'asset_missing' }), at({ file: 'sample:galaxy' }, { url: SPZ5 }), at({ file: 'sample:galaxy' }, { url: SPZ5 })],
    // A URL whose fetch never answers, then a load replacing it before it ends.
    [at({}, { url: 'https://example.com/scan.spz' }), at({}, { url: 'https://example.com/scan.spz' }), at({}, { url: SPZ5 }), at({}, { url: SPZ5 })],
  ],
})
