/**
 * A 2D canvas for the recorders (tests/unit/vectors/: the grid, the stories, the flows), since
 * happy-dom has none (docs/agents/plans/CANVAS2D_2026-12-16.md, layer 1). Each canvas logs what is
 * done to it: every call on its context, every property set, every size set, as made
 * (`['fillRect', 0, 0, 640, 480]`, `['set', 'font', 'bold 36px serif']`, `['width', 640]`).
 * What a browser makes of a value (an invalid colour ignored, a size clearing the picture) is the
 * native raster's business, not the node's. fakeGfx takes a canvas's log when the canvas is
 * uploaded (`gfxCanvas`), and the native replay checks a node made the same calls.
 *
 * `measureText` can't measure here. It answers UTF-16 length × px × 0.6, with px from the last font
 * set that has a size (`fontPx`), and the replay answers the same. So a node's layout logic is
 * checked exactly, and real widths are checked against Chrome's elsewhere.
 *
 * A texture read back into a canvas (fakeGfx's `renderToCanvas`, then `getImageData` and
 * `putImageData`) travels as a tag: drawing a canvas that holds a texture logs
 * `['drawImage', texture, …]`, which is what a native node draws, with no canvases in between.
 * The tagged `ImageData` is a handle naming its texture and which of the canvas's tags it is
 * (`image-data-<k>-of#texture#<name>`, k from 1: each is a new object, as each of Chrome's is),
 * with Chrome's refusals of the arguments. `toDataURL('image/png')` of such a canvas (Texture to Data)
 * reads it as the texture drawn over it (`['drawImage', texture, 0, 0, w, h]`), as a drawn canvas
 * is read, and names the read (`data:image/png;base64,canvas-read-<n>`): the pixels are the
 * contract, not the PNG's bytes.
 *
 * Reading a drawn canvas back (`getImageData` on a canvas that doesn't hold a texture: the Thermal
 * Printer's picture) goes to the recorder's reader (`installFakeCanvas(read)`, fakeGfx's
 * `canvasRead`), which logs what was done to the canvas since it was last taken and answers with
 * pixels the native replay makes the same way. The arguments are taken as Chrome takes them
 * (`[EnforceRange] long`, a zero side refused, a negative one reading the other way). The
 * `ImageData` is a handle naming the read (`image-data#<n>`), since its pixels are noise; what
 * they become (a print's bytes) is checked where it lands. Both are shaped as Chrome 150's
 * (measured): an own, enumerable, read-only `data`, and the size on the prototype, so
 * `Object.keys` lists only `data` and an Object Get of `width` finds nothing.
 *
 * A tagged `ImageData`'s pixels, read (Segment Anything cuts its picture out of them), are noise
 * seeded by its texture and size (`texture#<name>@<w>x<h>`), the same at each read of the same
 * texture at that size, as the native replay's `Gfx::texture_pixels` makes them. One of a texture
 * with no handle can't be read.
 *
 * Any call this context doesn't have throws, as does reading a drawn canvas with no reader, so a
 * node that needs more fails here first instead of recording something wrong.
 *
 * Node code (the Function node) gets `OffscreenCanvas` on the same context, which also has what
 * its scripts call: `translate`, `rotate`, curves, `ellipse`, `roundRect`, `strokeText`,
 * gradients and `lineCap`/`lineJoin`. A script's canvas is the handle `offscreen#<k>` (k counting
 * the case's) and is sized as WebIDL's `[EnforceRange] unsigned long long` takes a size (messages
 * as Chrome words its range errors). A three.js texture of one (`new seed.constructor(canvas)`)
 * is uploaded when it's flagged (`needsUpdate = true`): the recorder's `upload` names it
 * `texture#offscreen<k>/canvas1` and logs the canvas's calls since the last (`gfxCanvas`), and
 * until then it is three's unnamed `Texture`. Drawing one into another canvas logs it as itself,
 * after the recorder's `drawn` has taken what was done to it (`gfxCanvasDrawn`). A gradient is
 * `gradient#<n>` (n counting the case's), made and given stops in the log of the canvas that made
 * it. Neither checks what Chrome refuses there (a non-finite coordinate, a colour stop it can't
 * read): no script passes one.
 *
 * `Path2D` is Blink's from `moveTo`, `lineTo` and `closePath` (Mouth Voice outlines the open
 * mouth with one), and `isPointInPath` of one is Skia's `SkPath::contains` on its float points,
 * which Chrome 150 answered the same on 673 200 points (`pathContains`, tests/unit/native/
 * fakeCanvas.test.ts). It changes nothing, so it isn't logged.
 */

import * as THREE from 'three'
import { isFakeVideo } from './fakeCamera'
import { bytesHash, readNoise } from './hashes'
import { isFakeImage } from './fakeImage'

export type CanvasOp = [string, ...unknown[]]

/** What a canvas holds and has had done to it since it was last uploaded. */
interface Record {
  ops: CanvasOp[]
  /** The texture its whole picture is, after a readback or a `putImageData` of one; else null. */
  holds: unknown
  ctx: Context2D | null
  /** How many tagged `ImageData`s it has given. */
  tags: number
}

const records = new WeakMap<object, Record>()
const HOLDS = Symbol('fakeCanvas.holds')
/** The calls that change a canvas's pixels (a putImageData says itself what the canvas holds). */
/** Other fakes' canvases (an emulator's), drawn as their handles. */
export const drawnAsThemselves = new WeakSet<object>()

/**
 * A fake texture's `image` (tests/helpers/fakeGfx.ts) as `drawImage` takes it (CLASP Video Send
 * draws `texture.image`): a canvas's texture holds its canvas, drawn as the texture; any other's
 * (`null`: a render's `{ width, height }`) is no picture, refused as Chrome refuses it.
 */
export const textureImages = new WeakMap<object, unknown>()

const PAINTS = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText', 'drawImage'])
const HANDLE = Symbol.for('latch.handle')
const DEFAULT_FONT = '10px sans-serif'

/**
 * The recorder's answer to a read of a drawn canvas: what was done to it since it was last taken,
 * and the rectangle read (`[x, y, w, h]`, sides positive) or, for a read the browser refuses, the
 * message it throws. Answers the read's number and pixels (RGBA, unpremultiplied, top row first,
 * `w × h × 4` bytes; none for a refused read).
 */
export type CanvasReader = (ops: CanvasOp[], rect: [number, number, number, number] | string) => { n: number; data: Uint8ClampedArray }

let reader: CanvasReader | null = null

/** The recorder's side of the scripts' canvases (see the top). */
export interface ScriptCanvasHooks {
  /** A script canvas is drawn into another: take what was done to it (`takeOps`). */
  drawn: (canvas: object) => void
  /** A texture of a script canvas is flagged for upload. */
  upload: (canvas: object, texture: THREE.Texture) => void
}

let scripts: ScriptCanvasHooks | null = null
let offscreens = 0
let gradients = 0

/** A new case: the scripts' canvases and gradients count from 1 again. */
export function resetFakeCanvas(): void {
  offscreens = 0
  gradients = 0
}

const imageDataSizes = new WeakMap<object, [number, number]>()

/**
 * An `ImageData` as Chrome 150's is (measured): its pixels an own, enumerable, read-only `data`;
 * its size, colour space and format getters on the prototype. A tag's pixels are read lazily.
 */
class FakeImageData {
  constructor(width: number, height: number, data: Uint8ClampedArray | (() => Uint8ClampedArray), handle: string | undefined) {
    imageDataSizes.set(this, [width, height])
    if (typeof data === 'function') Object.defineProperty(this, 'data', { get: data, enumerable: true })
    else Object.defineProperty(this, 'data', { value: data, enumerable: true })
    if (handle !== undefined) (this as unknown as { [k: symbol]: string })[HANDLE] = handle
  }
  get width(): number {
    return imageDataSizes.get(this)![0]
  }
  get height(): number {
    return imageDataSizes.get(this)![1]
  }
  get colorSpace(): string {
    return 'srgb'
  }
  get pixelFormat(): string {
    return 'rgba-unorm8'
  }
}

/**
 * The largest read made (bytes): a bound of ours, not Chrome's. Chrome 150 read 16384 × 16384
 * (1 GiB) here, and refuses only when its allocator can't make the `ImageData` ("Out of memory at
 * ImageData creation", a `RangeError`). Past the largest read measured to work the fake refuses
 * with that message, as native does (`latch_core::canvas::MAX_READ`).
 */
const MAX_READ = 1 << 30

/**
 * A `getImageData` argument as WebIDL's `[EnforceRange] long` takes it: a finite number in range,
 * truncated; anything else a `TypeError`, with Chrome's message (measured in Chrome 150).
 */
function enforceLong(v: unknown): number {
  const n = Number(v)
  const fail = (why: string) => new TypeError(`Failed to execute 'getImageData' on 'CanvasRenderingContext2D': ${why}`)
  if (Number.isNaN(n)) throw fail("Value is not of type 'long'.")
  if (!Number.isFinite(n)) throw fail("Value is infinite and not of type 'long'.")
  const t = Math.trunc(n)
  if (t < -2147483648 || t > 2147483647) throw fail("Value is outside the 'long' value range.")
  return t === 0 ? 0 : t
}

const recordOf = (canvas: object): Record => {
  let r = records.get(canvas)
  if (!r) records.set(canvas, (r = { ops: [], holds: null, ctx: null, tags: 0 }))
  return r
}

/**
 * A font's size as the fake measures it: the first word ending in `px` decides, and it counts if
 * what's before `px` is a number (JavaScript's `Number`), finite and not negative. Otherwise `null`:
 * the font is ignored, as a browser ignores a font it can't read, and measuring keeps the last one.
 */
export function fontPx(font: string): number | null {
  for (const word of font.split(' ')) {
    if (!word.endsWith('px')) continue
    const n = Number(word.slice(0, -2))
    return word.length > 2 && Number.isFinite(n) && n >= 0 ? n : null
  }
  return null
}

/** `measureText(text).width` as the fake answers it. */
export const fakeTextWidth = (text: string, px: number): number => text.length * px * 0.6

/** The texture each canvas was made into (fakeGfx's `createTexture`), which uploads follow. */
const uploads = new WeakMap<object, unknown>()

/** `canvas` was made into `texture` (`createTexture(canvas)`). */
export function markUploaded(canvas: object, texture: unknown): void {
  uploads.set(canvas, texture)
}

/**
 * The texture `canvas` was made into, if it was: a node that shows its own canvas (Text to
 * Image's preview) and uploads it after each draw shows what that texture holds, and natively
 * the canvas and its texture are one surface.
 */
export function uploadedAs(canvas: object): unknown {
  return uploads.get(canvas)
}

/** Whether `v` is a canvas with a fake context or a size set (one this module logs). */
export const isFakeCanvas = (v: unknown): v is HTMLCanvasElement => typeof v === 'object' && v !== null && records.has(v)

/**
 * The texture a canvas is a copy of, or null: one read back into it and not drawn over since
 * (Material 3D's map from a texture), or, as the last two things done to it, a whole clear and a
 * texture read back into another canvas drawn at its corner at that canvas's size, which is its
 * own (Render 3D's copy of the shared 3D canvas). A native node uses that texture itself.
 */
export function copyOf(canvas: object): unknown {
  const r = records.get(canvas)
  if (!r) return null
  if (r.holds !== null) return typeof r.holds === 'object' ? r.holds : null
  if (r.ops.length < 2) return null
  const { width, height } = canvas as HTMLCanvasElement
  const [clear, draw] = r.ops.slice(-2)
  const cleared = clear[0] === 'clearRect' && clear.length === 5 && clear[1] === 0 && clear[2] === 0 && clear[3] === width && clear[4] === height
  const drawn = draw[0] === 'drawImage' && draw.length === 4 && draw[2] === 0 && draw[3] === 0 && copySizes.get(draw[1] as object)?.join() === `${width},${height}`
  return cleared && drawn ? draw[1] : null
}

/**
 * An `ImageData` holding `holds` (a handle), as a readback's does: putting it on a canvas logs the
 * handle, and the canvas then holds it. Its pixels can't be read (fakeCv's worker results).
 */
export function heldImageData(width: number, height: number, holds: unknown): ImageData {
  const image = new FakeImageData(width, height, () => unrecorded("an ImageData's pixels"), undefined)
  ;(image as unknown as { [HOLDS]: unknown })[HOLDS] = holds
  return image as unknown as ImageData
}

/** The size of the canvas each texture drawn from one was read back into. */
const copySizes = new WeakMap<object, [number, number]>()

/** A canvas's log since it was last taken, left as it is (a texture's picture, described). */
export function peekOps(canvas: HTMLCanvasElement): CanvasOp[] {
  return [...recordOf(canvas).ops]
}

/** A canvas's log since it was last taken, which empties it. */
export function takeOps(canvas: HTMLCanvasElement): CanvasOp[] {
  const r = recordOf(canvas)
  const ops = r.ops
  r.ops = []
  return ops
}

/**
 * `texture` drawn over the whole of `canvas` at its size (the renderer's `blitToCanvas`), logged
 * as a native node draws it: `['drawImage', texture, 0, 0, w, h]`.
 */
export function drawTexture(canvas: HTMLCanvasElement, texture: unknown): void {
  const r = recordOf(canvas)
  r.ops.push(['drawImage', texture, 0, 0, canvas.width, canvas.height])
  r.holds = null
}

/**
 * Where `toBlob`'s callbacks go (the encoder's task): the recorder's queue, which runs them as a
 * later frame begins (fakeRecorder.ts). Without one, `toBlob` isn't recorded.
 */
let encoder: ((deliver: () => void) => void) | null = null
export function setCanvasEncoder(queue: ((deliver: () => void) => void) | null): void {
  encoder = queue
}

/**
 * `toBlob(callback, 'image/png')` (Record Video's PNG sequence): read as `toDataURL` reads the
 * canvas, now, and named as it names the read; the PNG's bytes are `canvas-read-<n>`. The callback
 * runs as the encoder's task lands. A canvas with a side of 0 gives null, as in a browser.
 */
function toBlob(this: HTMLCanvasElement, callback: (b: Blob | null) => void, type?: unknown): void {
  if (type !== 'image/png') unrecorded(`toBlob as ${String(type)}`)
  if (!encoder) return unrecorded('toBlob (no encoder installed)')
  let blob: Blob | null = null
  if (this.width !== 0 && this.height !== 0) {
    if (!reader) return unrecorded("a drawn canvas's pixels (no reader installed)")
    const r = recordOf(this)
    drawHeld(r, this)
    const ops = r.ops
    r.ops = []
    blob = new Blob([`canvas-read-${reader(ops, [0, 0, this.width, this.height]).n}`], { type: 'image/png' })
  }
  encoder(() => callback(blob))
}

/** Mark `canvas` as holding `texture`'s picture (a readback into it). */
export function holdTexture(canvas: HTMLCanvasElement, texture: unknown): void {
  recordOf(canvas).holds = texture
}

/** `getImageData`'s rectangle as Chrome takes its arguments (sides positive), or its refusal. */
function readRect(sx: unknown, sy: unknown, sw: unknown, sh: unknown): [number, number, number, number] {
  const [x, y, w, h] = [sx, sy, sw, sh].map(enforceLong)
  const zero = (side: string) => new DOMException(`Failed to execute 'getImageData' on 'CanvasRenderingContext2D': The source ${side} is 0.`, 'IndexSizeError')
  if (w === 0) throw zero('width')
  if (h === 0) throw zero('height')
  const rect: [number, number, number, number] = [w < 0 ? x + w : x, h < 0 ? y + h : y, Math.abs(w), Math.abs(h)]
  if (rect[2] * rect[3] * 4 > MAX_READ) throw new RangeError("Failed to execute 'getImageData' on 'CanvasRenderingContext2D': Out of memory at ImageData creation.")
  return rect
}

/**
 * A canvas holding a texture, encoded (Texture to Data's `toDataURL`): the texture drawn over the
 * canvas, as `renderToCanvas` scales it, which is what a native node draws. It's a drawn canvas
 * from then on.
 */
function drawHeld(r: Record, canvas: HTMLCanvasElement): void {
  if (r.holds === null) return
  r.ops.push(['drawImage', r.holds, 0, 0, canvas.width, canvas.height])
  r.holds = null
}

/**
 * `toDataURL('image/png')` or `toDataURL('image/jpeg', quality)` (a picture sent to an AI
 * Endpoint), read back as `getImageData` reads the whole canvas. The pixels are the contract, not
 * the encoder's bytes (Chrome's can't be matched), so the URL names the read
 * (`data:image/png;base64,canvas-read-<n>`, `data:image/jpeg;base64,canvas-read-<n>`) and the
 * native replay answers the same; a live native host encodes the pixels. A canvas with a side of 0
 * is `data:,`, as in a browser.
 */
function toDataURL(this: HTMLCanvasElement, type?: unknown, quality?: unknown): string {
  if (type !== undefined && type !== 'image/png' && type !== 'image/jpeg') unrecorded(`toDataURL as ${String(type)}`)
  if (type === 'image/jpeg' && quality !== 0.85) unrecorded(`a JPEG at quality ${String(quality)}`)
  const r = recordOf(this)
  if (this.width === 0 || this.height === 0) return 'data:,'
  if (!reader) return unrecorded("a drawn canvas's pixels (no reader installed)")
  drawHeld(r, this)
  const ops = r.ops
  r.ops = []
  const mime = type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
  return `data:${mime};base64,canvas-read-${reader(ops, [0, 0, this.width, this.height]).n}`
}

const unrecorded = (what: string): never => {
  throw new Error(`fakeCanvas: ${what} isn't recorded`)
}

/** The float range's end (about 3.4e38): a path point there is where Chrome was measured to differ. */
const FAR = 1e38
/** `SkScalarNearlyZero`'s tolerance. */
const NEARLY_ZERO = 1 / 4096
const fr = Math.fround

/** A path point as Blink takes it: rounded to a float, null (the call dropped) where that isn't finite. */
function pathPoint(x: unknown, y: unknown): [number, number] | null {
  const p: [number, number] = [fr(Number(x)), fr(Number(y))]
  if (!p.every(Number.isFinite)) return null
  if (p.some((v) => Math.abs(v) > FAR)) unrecorded("a Path2D point at the float range's end")
  return p
}

/**
 * `Path2D` from `moveTo`, `lineTo` and `closePath` (Mouth Voice's outline of the open mouth), as
 * Blink builds one: each coordinate rounded to a float, a call whose float isn't finite dropped,
 * a `lineTo` with no point yet moving there first, one after `closePath` starting a new contour at
 * the last `moveTo`'s point. A `Path2D` made from another or from SVG, and its other methods,
 * aren't here.
 */
export class FakePath2D {
  readonly contours: [number, number][][] = []
  #start: [number, number] | null = null
  #closed = false

  constructor(...a: unknown[]) {
    if (a.length) unrecorded('a Path2D made from a path or SVG')
  }

  moveTo(x: unknown, y: unknown): void {
    const p = pathPoint(x, y)
    if (!p) return
    this.#start = p
    this.contours.push([p])
    this.#closed = false
  }

  lineTo(x: unknown, y: unknown): void {
    const p = pathPoint(x, y)
    if (!p) return
    if (!this.#start) this.moveTo(x, y)
    else if (this.#closed) {
      this.contours.push([this.#start])
      this.#closed = false
    }
    this.contours[this.contours.length - 1].push(p)
  }

  closePath(): void {
    if (this.contours.length) this.#closed = true
  }
}

type Pt = [number, number]
const between = (a: number, b: number, c: number) => fr(fr(a - b) * fr(c - b)) <= 0
const signOf = (v: number) => (v < 0 ? -1 : v > 0 ? 1 : 0)

/** Each contour's lines, closed back to its start (Skia's iterator closes them). */
function* pathLines(contours: Pt[][]): Generator<[Pt, Pt]> {
  for (const c of contours) {
    for (let i = 1; i < c.length; i++) yield [c[i - 1], c[i]]
    const [a, b] = [c[c.length - 1], c[0]]
    if (c.length > 1 && (a[0] !== b[0] || a[1] !== b[1])) yield [a, b]
  }
}

/** `winding_line`: the line's crossing of the ray left of the point, counting the point on it. */
function windingLine([x0, py0]: Pt, [x1, py1]: Pt, x: number, y: number, on: { n: number }): number {
  let [y0, y1] = [py0, py1]
  const dy = fr(y1 - y0)
  let dir = 1
  if (y0 > y1) {
    ;[y0, y1] = [y1, y0]
    dir = -1
  }
  if (y < y0 || y > y1) return 0
  // `checkOnCurve`.
  if (py0 === py1 ? between(x0, x, x1) && x !== x1 : x === x0 && y === py0) {
    on.n++
    return 0
  }
  if (y === y1) return 0
  const cross = fr(fr(fr(x1 - x0) * fr(y - py0)) - fr(dy * fr(x - x0)))
  if (!cross) {
    if (x !== x1 || y !== py1) on.n++
    return 0
  }
  return signOf(cross) === dir ? 0 : dir
}

/** `tangent_line`: the line's direction when the point is on it. */
function tangentLine([x0, y0]: Pt, [x1, y1]: Pt, x: number, y: number): Pt | null {
  if (!between(y0, y, y1) || !between(x0, x, x1)) return null
  const dx = fr(x1 - x0), dy = fr(y1 - y0)
  return Math.abs(fr(fr(fr(x - x0) * dy) - fr(dx * fr(y - y0)))) <= NEARLY_ZERO ? [dx, dy] : null
}

/**
 * `isPointInPath(path, x, y, rule)` with no transform: Skia's `SkPath::contains` on the float
 * point (winding, its rules for a point on an edge, the tangent test for one two edges pass
 * through). Chrome 150 answered the same on 673 200 points (tests/unit/native/fakeCanvas.test.ts).
 */
export function pathContains(contours: Pt[][], x: number, y: number, evenOdd: boolean): boolean {
  if (!contours.length) return false
  const pts = contours.flat()
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1])
  if (!(x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys))) return false
  let w = 0
  const on = { n: 0 }
  for (const [a, b] of pathLines(contours)) w += windingLine(a, b, x, y, on)
  if (evenOdd) w &= 1
  if (w) return true
  if (on.n <= 1) return on.n === 1
  if (on.n & 1 || evenOdd) return (on.n & 1) === 1
  // On an even number of edges with the winding rule: inside unless they cancel, edges through
  // the point with opposite tangents cancelling in pairs (the last taking the cancelled one's place).
  const tangents: Pt[] = []
  for (const [a, b] of pathLines(contours)) {
    const v = tangentLine(a, b, x, y)
    if (!v || fr(fr(v[0] * v[0]) + fr(v[1] * v[1])) <= NEARLY_ZERO) continue
    const i = tangents.findIndex((u) => Math.abs(fr(fr(u[0] * v[1]) - fr(u[1] * v[0]))) <= NEARLY_ZERO && signOf(fr(v[0] * u[0])) <= 0 && signOf(fr(v[1] * u[1])) <= 0)
    if (i < 0) tangents.push(v)
    else {
      tangents[i] = tangents[tangents.length - 1]
      tangents.pop()
    }
  }
  return tangents.length > 0
}

/** A gradient (`createLinearGradient`, `createRadialGradient`): its stops logged on its canvas. */
class FakeGradient {
  constructor(private readonly record: Record) {
    ;(this as unknown as { [k: symbol]: string })[HANDLE] = `gradient#${++gradients}`
  }

  addColorStop(...a: unknown[]): void {
    this.record.ops.push(['addColorStop', this, ...a])
  }
}

/** WebIDL's `[EnforceRange] unsigned long long`, as Chrome words what it refuses. */
function enforceSize(v: unknown, where: string): number {
  const n = Number(v)
  const fail = (why: string) => new TypeError(`${where}: ${why}`)
  if (Number.isNaN(n)) throw fail("Value is not of type 'unsigned long long'.")
  if (!Number.isFinite(n)) throw fail("Value is infinite and not of type 'unsigned long long'.")
  const t = Math.trunc(n)
  if (t < 0 || t > Number.MAX_SAFE_INTEGER) throw fail("Value is outside the 'unsigned long long' value range.")
  return t === 0 ? 0 : t
}

/** A script's `OffscreenCanvas` (see the top). */
export class FakeOffscreenCanvas {
  #width: number
  #height: number

  constructor(width: unknown, height: unknown) {
    const where = "Failed to construct 'OffscreenCanvas'"
    if (arguments.length < 2) throw new TypeError(`${where}: 2 arguments required, but only ${arguments.length} present.`)
    this.#width = enforceSize(width, where)
    this.#height = enforceSize(height, where)
    ;(this as unknown as { [k: symbol]: string })[HANDLE] = `offscreen#${++offscreens}`
    recordOf(this)
  }

  get width(): number {
    return this.#width
  }
  set width(v: unknown) {
    this.#width = enforceSize(v, "Failed to set the 'width' property on 'OffscreenCanvas'")
    this.sized('width', v)
  }
  get height(): number {
    return this.#height
  }
  set height(v: unknown) {
    this.#height = enforceSize(v, "Failed to set the 'height' property on 'OffscreenCanvas'")
    this.sized('height', v)
  }

  private sized(p: 'width' | 'height', v: unknown): void {
    const r = recordOf(this)
    r.ops.push([p, Number(v)])
    r.holds = null
    r.ctx?.reset()
  }

  getContext(type: unknown): Context2D | null {
    if (type !== '2d') return null
    const r = recordOf(this)
    return (r.ctx ??= new Context2D(r, this as unknown as HTMLCanvasElement))
  }
}

/** The 2D context: the calls the overlay nodes and the scripts make, each logged as made. */
class Context2D {
  /** The fonts measuring uses: the current one, and those `save` kept. */
  #font = DEFAULT_FONT
  #saved: string[] = []
  /** Moved, turned or scaled since the last reset: `isPointInPath` would test through that. */
  #moved = false

  constructor(
    private readonly record: Record,
    readonly canvas: HTMLCanvasElement,
  ) {
    Object.preventExtensions(this)
  }

  private op(...op: CanvasOp): void {
    // Painted over, a canvas that held a texture is a drawn one: what was put on it is in its ops.
    if (PAINTS.has(op[0] as string)) this.record.holds = null
    this.record.ops.push(op)
  }

  /** A size set clears the canvas and resets the context (the HTML standard's "reset"). */
  reset(): void {
    this.#font = DEFAULT_FONT
    this.#saved = []
    this.#moved = false
  }

  save(...a: unknown[]): void {
    this.#saved.push(this.#font)
    this.op('save', ...a)
  }
  restore(...a: unknown[]): void {
    const font = this.#saved.pop()
    if (font !== undefined) this.#font = font
    this.op('restore', ...a)
  }
  /** Snapshot's mirror scales (`scale(-1, 1)` around a `drawImage`), and the scripts. */
  scale(...a: unknown[]): void { this.moved('scale', a) }
  translate(...a: unknown[]): void { this.moved('translate', a) }
  rotate(...a: unknown[]): void { this.moved('rotate', a) }
  private moved(name: string, a: unknown[]): void {
    this.#moved = true
    this.op(name, ...a)
  }

  /**
   * Whether a point is in a `Path2D` (`pathContains`): not logged, as it changes nothing. The
   * current path's form, and a context moved, turned or scaled, aren't recorded.
   */
  isPointInPath(path: unknown, x: unknown, y: unknown, rule?: unknown): boolean {
    if (!(path instanceof FakePath2D)) return unrecorded('isPointInPath of the current path')
    if (this.#moved) return unrecorded('isPointInPath on a moved, turned or scaled context')
    const fill = rule === undefined ? 'nonzero' : String(rule)
    if (fill !== 'nonzero' && fill !== 'evenodd') {
      throw new TypeError(`Failed to execute 'isPointInPath' on 'CanvasRenderingContext2D': The provided value '${fill}' is not a valid enum value of type CanvasFillRule.`)
    }
    const [px, py] = [Number(x), Number(y)]
    if (!Number.isFinite(px) || !Number.isFinite(py)) return false
    const far = 3.4028234663852886e38
    const at = (v: number) => fr(Math.min(Math.max(v, -far), far))
    return pathContains(path.contours, at(px), at(py), fill === 'evenodd')
  }
  quadraticCurveTo(...a: unknown[]): void { this.op('quadraticCurveTo', ...a) }
  bezierCurveTo(...a: unknown[]): void { this.op('bezierCurveTo', ...a) }
  ellipse(...a: unknown[]): void { this.op('ellipse', ...a) }
  roundRect(...a: unknown[]): void { this.op('roundRect', ...a) }
  setLineDash(...a: unknown[]): void { this.op('setLineDash', ...a) }
  strokeText(...a: unknown[]): void { this.op('strokeText', ...a) }

  createLinearGradient(...a: unknown[]): FakeGradient {
    const g = new FakeGradient(this.record)
    this.op('createLinearGradient', g, ...a)
    return g
  }

  createRadialGradient(...a: unknown[]): FakeGradient {
    const g = new FakeGradient(this.record)
    this.op('createRadialGradient', g, ...a)
    return g
  }
  fillRect(...a: unknown[]): void { this.op('fillRect', ...a) }
  strokeRect(...a: unknown[]): void { this.op('strokeRect', ...a) }
  clearRect(...a: unknown[]): void { this.op('clearRect', ...a) }
  beginPath(...a: unknown[]): void { this.op('beginPath', ...a) }
  closePath(...a: unknown[]): void { this.op('closePath', ...a) }
  moveTo(...a: unknown[]): void { this.op('moveTo', ...a) }
  lineTo(...a: unknown[]): void { this.op('lineTo', ...a) }
  arc(...a: unknown[]): void { this.op('arc', ...a) }
  rect(...a: unknown[]): void { this.op('rect', ...a) }
  fill(...a: unknown[]): void { this.op('fill', ...a) }
  stroke(...a: unknown[]): void { this.op('stroke', ...a) }
  fillText(...a: unknown[]): void { this.op('fillText', ...a) }

  measureText(text: unknown, ...a: unknown[]): { width: number } {
    this.op('measureText', text, ...a)
    return { width: fakeTextWidth(String(text), fontPx(this.#font) ?? 10) }
  }

  drawImage(src: unknown, ...a: unknown[]): void {
    if (typeof src === 'object' && src !== null && textureImages.has(src)) {
      const texture = textureImages.get(src)
      if (texture === null) {
        throw new TypeError(
          "Failed to execute 'drawImage' on 'CanvasRenderingContext2D': The provided value is not of type '(CSSImageValue or HTMLCanvasElement or HTMLImageElement or HTMLVideoElement or ImageBitmap or OffscreenCanvas or SVGImageElement or VideoFrame)'.",
        )
      }
      return this.op('drawImage', texture, ...a)
    }
    // A camera's <video> (Webcam Snapshot), a loaded picture (an overlay given Image Loader's
    // texture draws its `<img>`) or another fake's canvas (an emulator's): logged as itself, the
    // handle `video#<n>`, `image#<n>` or the fake's own.
    if (isFakeVideo(src) || isFakeImage(src) || (typeof src === 'object' && src !== null && drawnAsThemselves.has(src))) {
      return this.op('drawImage', src, ...a)
    }
    // A script's canvas, as it stands: the recorder takes what was done to it first.
    if (src instanceof FakeOffscreenCanvas) {
      if (!scripts) return unrecorded('drawImage of a script canvas (no hooks installed)')
      scripts.drawn(src)
      return this.op('drawImage', src, ...a)
    }
    // A canvas holding a texture, or a copy of one (Render 3D's output, which a native node
    // outputs as the texture itself).
    const holds = isFakeCanvas(src) ? (recordOf(src).holds ?? copyOf(src)) : null
    if (holds === null) unrecorded('drawImage of anything but a texture read back into a canvas')
    if (typeof holds === 'object') copySizes.set(holds as object, [(src as HTMLCanvasElement).width, (src as HTMLCanvasElement).height])
    this.op('drawImage', holds, ...a)
  }

  /**
   * A canvas holding a texture: an `ImageData` tagged with it (its size, and the texture). A drawn
   * one: the reader's pixels, the calls since the last take logged with the read.
   */
  getImageData(sx: unknown, sy: unknown, sw: unknown, sh: unknown): ImageData {
    const holds = this.record.holds
    if (holds !== null) {
      // Refused as Chrome refuses the arguments; else a tag, named for its texture and its number
      // (`image-data-<k>-of#texture#<name>`) where it has a handle, as no pixels are read.
      const rect = readRect(sx, sy, sw, sh)
      const named = (holds as { [HANDLE]?: string })[HANDLE]
      const k = ++this.record.tags
      let pixels: Uint8ClampedArray | null = null
      const data = (): Uint8ClampedArray => {
        if (!named) return unrecorded('the pixels of a texture with no handle')
        pixels ??= new Uint8ClampedArray(readNoise(`${named}@${rect[2]}x${rect[3]}`, rect[2] * rect[3] * 4))
        return pixels
      }
      const image = new FakeImageData(rect[2], rect[3], data, named ? `image-data-${k}-of#${named}` : undefined)
      ;(image as unknown as { [HOLDS]: unknown })[HOLDS] = holds
      return image as unknown as ImageData
    }
    const read = reader
    if (!read) return unrecorded("a drawn canvas's pixels (no reader installed)")
    // Every read, refused or not, takes what was done before it: nothing done to a canvas waits for
    // a later read (this canvas may be a module's, shared by nodes and kept between recordings).
    const ops = this.takeAll()
    let rect: [number, number, number, number]
    try {
      rect = readRect(sx, sy, sw, sh)
    } catch (e) {
      read(ops, (e as Error).message)
      throw e
    }
    const { n, data } = read(ops, rect)
    return new FakeImageData(rect[2], rect[3], data, `image-data#${n}`) as unknown as ImageData
  }

  /** What was done to the canvas since it was last taken (an upload or a read), which empties it. */
  private takeAll(): CanvasOp[] {
    const ops = this.record.ops
    this.record.ops = []
    return ops
  }

  /**
   * The canvas holds the texture an `ImageData` carries when it covers the canvas from 0, 0. One
   * of pixels the node made (`new ImageData(rgba, w, h)`: Depth Estimation's map) is logged as its
   * size and the FNV-1a of its bytes, and the canvas then holds no texture.
   */
  putImageData(image: ImageData, ...a: unknown[]): void {
    const holds = (image as unknown as { [HOLDS]?: unknown })[HOLDS]
    if (holds === undefined) {
      const data = (image as { data?: unknown }).data
      if (!(data instanceof Uint8ClampedArray) || (image as unknown as { [HANDLE]?: string })[HANDLE] !== undefined) {
        return unrecorded('putImageData of pixels from outside a readback')
      }
      this.record.holds = null
      const pixels = bytesHash(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
      this.op('putImageData', { w: image.width, h: image.height, pixels }, ...a)
      return
    }
    const [dx, dy] = a
    const covers = dx === 0 && dy === 0 && a.length === 2 && image.width === this.canvas.width && image.height === this.canvas.height
    this.record.holds = covers ? holds : null
    this.op('putImageData', holds, ...a)
  }

  set fillStyle(v: unknown) { this.op('set', 'fillStyle', v) }
  set strokeStyle(v: unknown) { this.op('set', 'strokeStyle', v) }
  set lineWidth(v: unknown) { this.op('set', 'lineWidth', v) }
  set lineCap(v: unknown) { this.op('set', 'lineCap', v) }
  set lineJoin(v: unknown) { this.op('set', 'lineJoin', v) }
  set textAlign(v: unknown) { this.op('set', 'textAlign', v) }
  set textBaseline(v: unknown) { this.op('set', 'textBaseline', v) }
  set shadowColor(v: unknown) { this.op('set', 'shadowColor', v) }
  set shadowBlur(v: unknown) { this.op('set', 'shadowBlur', v) }
  set globalAlpha(v: unknown) { this.op('set', 'globalAlpha', v) }
  set globalCompositeOperation(v: unknown) { this.op('set', 'globalCompositeOperation', v) }
  set imageSmoothingEnabled(v: unknown) { this.op('set', 'imageSmoothingEnabled', v) }
  set imageSmoothingQuality(v: unknown) { this.op('set', 'imageSmoothingQuality', v) }
  set font(v: unknown) {
    if (fontPx(String(v)) !== null) this.#font = String(v)
    this.op('set', 'font', v)
  }
}

// Reading a property back isn't recorded: no overlay node does, and a browser's answer is the
// value as it understood it, which only the raster knows.
for (const p of ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'globalAlpha', 'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'font']) {
  const d = Object.getOwnPropertyDescriptor(Context2D.prototype, p)!
  Object.defineProperty(Context2D.prototype, p, { ...d, get: () => unrecorded(`reading ${p} back`) })
}

/**
 * Give happy-dom's canvases the fake 2D context, and log their size sets; reads of drawn canvases
 * go to `read` (without one they throw). Returns the undo. Other context types are left as they
 * were (`null`: happy-dom has no WebGL either).
 */
export function installFakeCanvas(read?: CanvasReader, scriptHooks?: ScriptCanvasHooks): () => void {
  reader = read ?? null
  scripts = scriptHooks ?? null
  // Node code's `OffscreenCanvas`, and three's upload flag on a texture of one.
  const offscreen = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas')
  Object.defineProperty(globalThis, 'OffscreenCanvas', { value: FakeOffscreenCanvas, writable: true, configurable: true })
  const path2d = Object.getOwnPropertyDescriptor(globalThis, 'Path2D')
  Object.defineProperty(globalThis, 'Path2D', { value: FakePath2D, writable: true, configurable: true })
  const flag = Object.getOwnPropertyDescriptor(THREE.Texture.prototype, 'needsUpdate')!
  Object.defineProperty(THREE.Texture.prototype, 'needsUpdate', {
    ...flag,
    set(this: THREE.Texture, v: boolean) {
      flag.set!.call(this, v)
      if (v === true && this.image instanceof FakeOffscreenCanvas) {
        if (!scripts) unrecorded('an upload of a script canvas (no hooks installed)')
        scripts!.upload(this.image, this)
      }
    },
  })
  // A read's `ImageData` is an `ImageData` (`instanceof`, as the AI nodes check before sending
  // one on): the global's prototype under the fake's own getters.
  const imageDataBase = Object.getPrototypeOf(FakeImageData.prototype) as object
  if (typeof ImageData !== 'undefined') Object.setPrototypeOf(FakeImageData.prototype, ImageData.prototype)
  const proto = HTMLCanvasElement.prototype
  const getContext = Object.getOwnPropertyDescriptor(proto, 'getContext')!
  const dataURL = Object.getOwnPropertyDescriptor(proto, 'toDataURL')!
  Object.defineProperty(proto, 'toDataURL', { ...dataURL, value: toDataURL })
  const blobOf = Object.getOwnPropertyDescriptor(proto, 'toBlob')!
  Object.defineProperty(proto, 'toBlob', { ...blobOf, value: toBlob })
  const sizes = (['width', 'height'] as const).map((p) => [p, Object.getOwnPropertyDescriptor(proto, p)!] as const)
  Object.defineProperty(proto, 'getContext', {
    ...getContext,
    value(this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type !== '2d') return (getContext.value as (...a: unknown[]) => unknown).call(this, type, ...rest)
      const r = recordOf(this)
      return (r.ctx ??= new Context2D(r, this))
    },
  })
  for (const [p, d] of sizes) {
    Object.defineProperty(proto, p, {
      ...d,
      set(this: HTMLCanvasElement, v: unknown) {
        // As a browser takes it, where happy-dom keeps whatever it's given: WebIDL's unsigned
        // long (ToNumber, NaN and infinities to 0, truncated, modulo 2^32), then HTML's reflection
        // (over 2^31 - 1 is the default). Logged as the number, as the native side logs it.
        const n = Number(v)
        const u = Number.isFinite(n) ? ((Math.trunc(n) % 2 ** 32) + 2 ** 32) % 2 ** 32 : 0
        d.set!.call(this, u > 2 ** 31 - 1 ? (p === 'width' ? 300 : 150) : u)
        const r = recordOf(this)
        r.ops.push([p, n])
        r.holds = null
        r.ctx?.reset()
      },
    })
  }
  return () => {
    reader = null
    scripts = null
    if (offscreen) Object.defineProperty(globalThis, 'OffscreenCanvas', offscreen)
    else delete (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas
    if (path2d) Object.defineProperty(globalThis, 'Path2D', path2d)
    else delete (globalThis as { Path2D?: unknown }).Path2D
    Object.defineProperty(THREE.Texture.prototype, 'needsUpdate', flag)
    Object.defineProperty(proto, 'getContext', getContext)
    Object.defineProperty(proto, 'toDataURL', dataURL)
    Object.defineProperty(proto, 'toBlob', blobOf)
    encoder = null
    for (const [p, d] of sizes) Object.defineProperty(proto, p, d)
    Object.setPrototypeOf(FakeImageData.prototype, imageDataBase)
  }
}
