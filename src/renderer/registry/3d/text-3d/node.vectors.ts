/**
 * This node's own scenarios for the vector recorders (see tests/helpers/vectorScenarios.ts): Text
 * 3D's letters are its geometry's vertices, described by their attributes (threeDescribe.ts). The
 * built-in font is loaded before anything runs, as a running flow has it once the first Text 3D
 * asked for it and as the native port has it compiled in. Fonts by URL come from the scripted
 * network: the built-in WOFF, the same font unpacked to a TTF, and files that aren't fonts, after
 * the settle wait and the retry. The app keeps fonts by URL for the page, so each story's are its
 * own.
 */
import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js'
import builtin from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff?inline'
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { text3DReady } from '@latch/engine-ts/nodes/3d/text-3d'

/** The built-in font's file, as the app fetches it. */
const woff = Uint8Array.from(atob(builtin.slice(builtin.indexOf(',') + 1)), (c) => c.charCodeAt(0))

/** The WOFF's tables, inflated, as an sfnt: the same font as a TTF (no search fields: unread). */
function ttfOf(file: Uint8Array): Uint8Array {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const n = v.getUint16(12)
  const tables = Array.from({ length: n }, (_, i) => {
    const p = 44 + i * 20
    const [offset, comp, orig] = [v.getUint32(p + 4), v.getUint32(p + 8), v.getUint32(p + 12)]
    const raw = file.subarray(offset, offset + comp)
    return { tag: file.subarray(p, p + 4), sum: v.getUint32(p + 16), data: comp < orig ? unzlibSync(raw) : raw }
  })
  let at = 12 + n * 16
  const out = new Uint8Array(tables.reduce((s, t) => s + ((t.data.length + 3) & ~3), at))
  const o = new DataView(out.buffer)
  o.setUint32(0, v.getUint32(4))
  o.setUint16(4, n)
  tables.forEach((t, i) => {
    const r = 12 + i * 16
    out.set(t.tag, r)
    o.setUint32(r + 4, t.sum)
    o.setUint32(r + 8, at)
    o.setUint32(r + 12, t.data.length)
    out.set(t.data, at)
    at += (t.data.length + 3) & ~3
  })
  return out
}
const ttf = ttfOf(woff)

/** A copy of `file` with `edit` applied to its bytes. */
function edited(file: Uint8Array, edit: (bytes: Uint8Array, view: DataView) => void): number[] {
  const b = file.slice()
  edit(b, new DataView(b.buffer))
  return [...b]
}

/** Where table `tag`'s directory entry is (a TTF's 16 bytes a table, a WOFF's 20). */
function entry(file: Uint8Array, tag: string, woffFile: boolean): number {
  const n = new DataView(file.buffer, file.byteOffset).getUint16(woffFile ? 12 : 4)
  for (let i = 0; i < n; i++) {
    const p = woffFile ? 44 + i * 20 : 12 + i * 16
    if (String.fromCharCode(...file.subarray(p, p + 4)) === tag) return p
  }
  throw new Error(`no ${tag} table`)
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

/** Big-endian bytes of `n` in `size` bytes. */
const be = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> ((size - 1 - i) * 8)) & 0xff)

/** The TTF with its cmap replaced by one subtable (`platform`, `encoding`, then its bytes). */
function withCmap(platform: number, encoding: number, sub: number[]): number[] {
  const cmap = [...be(0, 2), ...be(1, 2), ...be(platform, 2), ...be(encoding, 2), ...be(12, 4), ...sub]
  const out = new Uint8Array(ttf.length + cmap.length)
  out.set(ttf)
  out.set(cmap, ttf.length)
  const v = new DataView(out.buffer)
  const p = entry(out, 'cmap', false)
  v.setUint32(p + 8, ttf.length)
  v.setUint32(p + 12, cmap.length)
  return [...out]
}

/** Format 12 (`step` 1) or 13 (`step` 0): groups of codes from a glyph on. */
const groups = (format: number, gs: Array<[number, number, number]>) => [
  ...be(format, 2), ...be(0, 2), ...be(16 + gs.length * 12, 4), ...be(0, 4), ...be(gs.length, 4),
  ...gs.flatMap(([start, end, glyph]) => [...be(start, 4), ...be(end, 4), ...be(glyph, 4)]),
]

/** A simple TrueType glyph of straight edges: each contour's points, all on the curve. */
function glyph(contours: Array<Array<[number, number]>>): number[] {
  const pts = contours.flat()
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])]
  let end = -1
  const out = [
    ...be(contours.length, 2),
    ...[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].flatMap((n) => be(n, 2)),
    ...contours.flatMap((c) => be((end += c.length), 2)),
    ...be(0, 2),
    ...pts.map(() => 1),
  ]
  let [x, y] = [0, 0]
  for (const [px] of pts) {
    out.push(...be(px - x, 2))
    x = px
  }
  for (const [, py] of pts) {
    out.push(...be(py - y, 2))
    y = py
  }
  return out.length % 2 ? [...out, 0] : out
}

/** `file` with glyphs replaced (index, then its bytes), in a new glyf and a long loca after it. */
function withGlyphs(file: number[], glyphs: Map<number, number[]>): number[] {
  const src = Uint8Array.from(file)
  const v = new DataView(src.buffer)
  const at = (tag: string) => v.getUint32(entry(src, tag, false) + 8)
  const [glyf, loca, head] = [at('glyf'), at('loca'), at('head')]
  const n = v.getUint16(at('maxp') + 4)
  const short = v.getInt16(head + 50) === 0
  const offset = (i: number) => (short ? v.getUint16(loca + i * 2) * 2 : v.getUint32(loca + i * 4))
  const body: number[] = []
  const starts: number[] = []
  for (let i = 0; i < n; i++) {
    starts.push(body.length)
    body.push(...(glyphs.get(i) ?? src.subarray(glyf + offset(i), glyf + offset(i + 1))))
  }
  starts.push(body.length)
  const longLoca = starts.flatMap((o) => be(o, 4))
  const out = new Uint8Array(src.length + body.length + longLoca.length)
  out.set(src)
  out.set(body, src.length)
  out.set(longLoca, src.length + body.length)
  const o = new DataView(out.buffer)
  o.setInt16(head + 50, 1)
  const point = (tag: string, start: number, length: number) => {
    const e = entry(out, tag, false)
    o.setUint32(e + 8, start)
    o.setUint32(e + 12, length)
  }
  point('glyf', src.length, body.length)
  point('loca', src.length + body.length, longLoca.length)
  return [...out]
}

type Pts = Array<[number, number]>
const square = (x0: number, y0: number, x1: number, y1: number, hole = false): Pts =>
  hole ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] : [[x0, y0], [x0, y1], [x1, y1], [x1, y0]]

/**
 * Outlines no glyph of the built-in font has, on A to F: a straight edge through a point, upright
 * and level both ways (three's collinear bevel case), edges that double back on themselves (its
 * spike), squares nested two of one turning then two of the other (the second and third are
 * left out, inside as their containers are; the fourth is a hole of the first), and a contour whose box's middle is outside it (its interior point is found along
 * the row), the middle in a U's notch while its stroke is in the U's arm.
 */
const shapes = withGlyphs(
  withCmap(3, 10, groups(12, [[0x20, 0x20, 3], [0x41, 0x46, 36]])),
  new Map([
    [36, glyph([[[100, 0], [100, 350], [100, 700], [500, 700], [500, 0]]])],
    [37, glyph([[[100, 0], [100, 900], [100, 700], [500, 700], [500, 0]]])],
    [38, glyph([[[100, 0], [100, 700], [300, 700], [500, 700], [500, 0], [300, 0]]])],
    [39, glyph([[[100, 0], [100, 700], [0, 700], [500, 700], [500, 0], [600, 0]]])],
    [40, glyph([square(0, 0, 1000, 1000), square(100, 100, 900, 900), square(200, 200, 800, 800, true), square(300, 300, 700, 700, true)])],
    [41, glyph([
      [[0, 0], [0, 1000], [250, 1000], [250, 300], [700, 300], [700, 1000], [1000, 1000], [1000, 0]],
      [[100, 400], [100, 900], [500, 900], [500, 800], [200, 800], [200, 500], [500, 500], [500, 400]],
    ])],
  ]),
)

/** A format 0 subtable of `length` (with its header, as old Mac fonts count it). */
const format0 = (length: number) => [...be(0, 2), ...be(length, 2), ...be(0, 2), ...Array.from({ length: length - 6 }, (_, c) => (c * 7) % 390)]

/**
 * Cmaps of the other formats opentype.js reads: 12 (codes past the BMP too), 13 (one glyph for a
 * range) and an old Mac font's 0, its upper half in Mac Roman (é is 0x8E there, and its length
 * counts its header, so opentype.js reads 6 bytes past its glyphs); then ones it refuses: a glyph
 * past the font's, a Mac table too short for its upper half, and one longer than the file.
 */
const cmaps: Array<[string, number[]]> = [
  ['format 12', withCmap(3, 10, groups(12, [[0x41, 0x5a, 36], [0x61, 0x7a, 70], [0x1f600, 0x1f602, 388], [0x20, 0x20, 3]]))],
  ['format 13', withCmap(0, 6, groups(13, [[0x41, 0x5a, 50], [0x20, 0x20, 3], [0x61, 0x63, 60]]))],
  ['format 0', withCmap(1, 0, [...format0(262), 0, 0, 0, 0, 0, 0])],
  ['glyph past the font', withCmap(0, 6, groups(13, [[0x61, 0x63, 394]]))],
  ['format 0 short', withCmap(1, 0, [...format0(200), 0, 0, 0, 0, 0, 0])],
  ['format 0 past the file', withCmap(1, 0, format0(262))],
]

/** Files that aren't fonts Text 3D can use, and what opentype.js says of each. */
const broken: Array<[string, number[]]> = [
  ['text', ascii('not a font at all')],
  ['short', [0, 1]],
  ['woff2', [...ascii('wOF2'), ...new Array(60).fill(0)]],
  ['flavor', edited(woff, (b) => b.set(ascii('abcd'), 4))],
  ['magic', edited(ttf, (b, v) => v.setUint32(v.getUint32(entry(b, 'head', false) + 8) + 12, 0))],
  ['no name', edited(ttf, (b) => b.set(ascii('nam_'), entry(b, 'name', false)))],
  ['no outlines', edited(ttf, (b) => b.set(ascii('glyX'), entry(b, 'glyf', false)))],
  ['bad deflate', edited(woff, (b, v) => { b[v.getUint32(entry(b, 'glyf', true) + 4) + 2] = 0xff })],
  ['past the end', edited(woff, (b, v) => v.setUint32(entry(b, 'cmap', true) + 4, b.length - 10))],
  ['no head', edited(ttf, (b) => b.set(ascii('hea_'), entry(b, 'head', false)))],
]

const url = (name: string) => `https://fonts.test/${encodeURIComponent(name)}`

/** Frames at `t` on (seconds): `font` typed, settled 0.7 s later (fetch `n` out), then answered. */
function load(t: number, font: string, n: number, bytes: number[], controls: Record<string, unknown> = {}): Step[] {
  const c = { text: 'Hey', ...controls, font }
  return [
    { inputs: {}, t, controls: c },
    { inputs: {}, t: t + 0.7, controls: c },
    { inputs: {}, t: t + 0.8, controls: c, net: [{ respond: n, status: 200, bytes }] },
  ]
}

export default defineVectors({
  prepare: async () => {
    // The built-in font, from its bundled file (the recorders' fetch answers nothing yet).
    const fetch = globalThis.fetch
    globalThis.fetch = (async () => ({ ok: true, status: 200, arrayBuffer: async () => woff.slice().buffer })) as unknown as typeof fetch
    try {
      await text3DReady('')
    } finally {
      globalThis.fetch = fetch
    }
  },
  net: [
    // A WOFF by URL: nothing until the URL has stayed 0.6 s, then fetched; the letters once it
    // arrives; new words, rows, a bevel, the other alignments; a wired number and a wired list;
    // the built-in font again at once, then the URL's, waited for again but not fetched again.
    [
      { inputs: {}, t: 1, controls: { text: 'Hi', font: url('a.woff') } },
      { inputs: {}, t: 1.3, controls: { text: 'Hi', font: url('a.woff') } },
      { inputs: {}, t: 1.65, controls: { text: 'Hi', font: url('a.woff') } },
      { inputs: {}, t: 1.7, controls: { text: 'Hi', font: url('a.woff') }, net: [{ respond: 0, status: 200, bytes: [...woff] }] },
      { inputs: {}, t: 1.8, controls: { text: 'Hi\nthere', font: url('a.woff'), bevel: true, align: 'left' } },
      { inputs: {}, t: 1.9, controls: { text: 'Hi\nthere', font: url('a.woff'), bevel: true, align: 'right', depth: 0 } },
      { t: 2, inputs: { text: 42 }, controls: { font: ` ${url('a.woff')} `, curveSegments: 2.6 } },
      { t: 2.1, inputs: { text: ['a', null, 'b'] }, controls: { font: url('a.woff'), size: 0 } },
      { inputs: {}, t: 2.2, controls: { text: 'é ñ © ·‘’', font: '' } },
      { inputs: {}, t: 2.3, controls: { text: 'é ñ © ·‘’', font: url('a.woff') } },
      { inputs: {}, t: 3, controls: { text: 'é ñ © ·‘’', font: url('a.woff') } },
      { inputs: {}, t: 3.1, controls: { text: '   ', font: url('a.woff') } },
      { inputs: {}, t: 3.2, controls: { text: 'x', font: url('a.woff') }, stop: true },
      { inputs: {}, t: 3.3, controls: { text: 'x', font: url('a.woff') } },
      { inputs: {}, t: 4, controls: { text: 'x', font: url('a.woff') } },
    ],
    // The same font as a TTF; a 404, kept for 10 s and then tried again (a failed fetch then);
    // typing a URL (never still long enough); one that isn't a whole address, at once.
    [
      ...load(1, url('b.ttf'), 0, [...ttf], { text: 'TTF 0123', bevel: true }),
      { inputs: {}, t: 2, controls: { text: 'Hey', font: url('missing.ttf') } },
      { inputs: {}, t: 2.7, controls: { text: 'Hey', font: url('missing.ttf') } },
      { inputs: {}, t: 2.8, controls: { text: 'Hey', font: url('missing.ttf') }, net: [{ respond: 1, status: 404, body: '' }] },
      { inputs: {}, t: 3, controls: { text: 'Hey', font: url('missing.ttf') } },
      { inputs: {}, t: 8, controls: { text: 'Hey', font: url('missing.ttf') } },
      { inputs: {}, t: 12.9, controls: { text: 'Hey', font: url('missing.ttf') } },
      { inputs: {}, t: 12.95, controls: { text: 'Hey', font: url('missing.ttf') }, net: [{ fail: 2, error: 'Failed to fetch' }] },
      { inputs: {}, t: 13, controls: { text: 'Hey', font: 'h' } },
      { inputs: {}, t: 13.2, controls: { text: 'Hey', font: 'https://fo' } },
      { inputs: {}, t: 13.5, controls: { text: 'Hey', font: 'https://fonts.test/c' } },
      { inputs: {}, t: 13.9, controls: { text: 'Hey', font: 'https://fonts.test/c.ttf' } },
      { inputs: {}, t: 14, controls: { text: 'Hey', font: 'fonts/c.ttf' } },
      { inputs: {}, t: 14.1, controls: { text: 'Hey', font: 'HTTPS://fonts.test/missing.ttf' } },
    ],
    // Files that aren't fonts it can use, each with what opentype.js said of it.
    broken.flatMap(([name, bytes], i) => load(1 + i, url(name), i, bytes)),
    // The TTF with cmaps of other formats: past the BMP, one glyph for many, Mac Roman; a glyph
    // index past the font's is its missing glyph.
    cmaps.flatMap(([name, bytes], i) => load(1 + i, url(name), i, bytes, { text: 'Hey AZ az\n😀😂 é€ abc', bevel: true })),
    // Outlines the built-in font doesn't have, bevelled, then flat.
    [
      ...load(1, url('shapes'), 0, shapes, { text: 'AB CD\nEF', bevel: true }),
      { inputs: {}, t: 2, controls: { text: 'AB CD\nEF', font: url('shapes'), bevel: true, curveSegments: 1, depth: 0.3 } },
      { inputs: {}, t: 2.1, controls: { text: 'AB CD\nEF', font: url('shapes') } },
    ],
  ],
})
