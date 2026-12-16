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
 * Pixels aren't recorded. Reading them throws, as does any call this context doesn't have, so a
 * node that needs more fails here first instead of recording something wrong.
 */

export type CanvasOp = [string, ...unknown[]]

/** What a canvas holds and has had done to it since it was last uploaded. */
interface Record {
  ops: CanvasOp[]
  /** The texture its whole picture is, after a readback or a `putImageData` of one; else null. */
  holds: unknown
  ctx: Context2D | null
}

const records = new WeakMap<object, Record>()
const HOLDS = Symbol('fakeCanvas.holds')
const DEFAULT_FONT = '10px sans-serif'

const recordOf = (canvas: object): Record => {
  let r = records.get(canvas)
  if (!r) records.set(canvas, (r = { ops: [], holds: null, ctx: null }))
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

/** Whether `v` is a canvas with a fake context or a size set (one this module logs). */
export const isFakeCanvas = (v: unknown): v is HTMLCanvasElement => typeof v === 'object' && v !== null && records.has(v)

/** A canvas's log since it was last taken, which empties it. */
export function takeOps(canvas: HTMLCanvasElement): CanvasOp[] {
  const r = recordOf(canvas)
  const ops = r.ops
  r.ops = []
  return ops
}

/** Mark `canvas` as holding `texture`'s picture (a readback into it). */
export function holdTexture(canvas: HTMLCanvasElement, texture: unknown): void {
  recordOf(canvas).holds = texture
}

const unrecorded = (what: string): never => {
  throw new Error(`fakeCanvas: ${what} isn't recorded`)
}

/** The 2D context: the calls the overlay nodes make (the plan's census), each logged as made. */
class Context2D {
  /** The fonts measuring uses: the current one, and those `save` kept. */
  #font = DEFAULT_FONT
  #saved: string[] = []

  constructor(
    private readonly record: Record,
    readonly canvas: HTMLCanvasElement,
  ) {
    Object.preventExtensions(this)
  }

  private op(...op: CanvasOp): void {
    this.record.ops.push(op)
  }

  /** A size set clears the canvas and resets the context (the HTML standard's "reset"). */
  reset(): void {
    this.#font = DEFAULT_FONT
    this.#saved = []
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
    const holds = isFakeCanvas(src) ? recordOf(src).holds : null
    if (holds === null) unrecorded('drawImage of anything but a texture read back into a canvas')
    this.op('drawImage', holds, ...a)
  }

  /** Pixels as an `ImageData` would carry them: the size, and the texture the canvas holds. */
  getImageData(_sx: number, _sy: number, sw: number, sh: number): ImageData {
    const image = { width: sw, height: sh, [HOLDS]: this.record.holds }
    Object.defineProperty(image, 'data', { get: () => unrecorded("an ImageData's pixels") })
    return image as unknown as ImageData
  }

  /** The canvas holds the texture an `ImageData` carries when it covers the canvas from 0, 0. */
  putImageData(image: ImageData, ...a: unknown[]): void {
    const holds = (image as unknown as { [HOLDS]?: unknown })[HOLDS]
    if (holds === undefined) unrecorded('putImageData of pixels from outside a readback')
    const [dx, dy] = a
    const covers = dx === 0 && dy === 0 && a.length === 2 && image.width === this.canvas.width && image.height === this.canvas.height
    this.record.holds = covers ? holds : null
    this.op('putImageData', holds, ...a)
  }

  set fillStyle(v: unknown) { this.op('set', 'fillStyle', v) }
  set strokeStyle(v: unknown) { this.op('set', 'strokeStyle', v) }
  set lineWidth(v: unknown) { this.op('set', 'lineWidth', v) }
  set textAlign(v: unknown) { this.op('set', 'textAlign', v) }
  set textBaseline(v: unknown) { this.op('set', 'textBaseline', v) }
  set shadowColor(v: unknown) { this.op('set', 'shadowColor', v) }
  set shadowBlur(v: unknown) { this.op('set', 'shadowBlur', v) }
  set globalAlpha(v: unknown) { this.op('set', 'globalAlpha', v) }
  set globalCompositeOperation(v: unknown) { this.op('set', 'globalCompositeOperation', v) }
  set font(v: unknown) {
    if (fontPx(String(v)) !== null) this.#font = String(v)
    this.op('set', 'font', v)
  }
}

// Reading a property back isn't recorded: no overlay node does, and a browser's answer is the
// value as it understood it, which only the raster knows.
for (const p of ['fillStyle', 'strokeStyle', 'lineWidth', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'globalAlpha', 'globalCompositeOperation', 'font']) {
  const d = Object.getOwnPropertyDescriptor(Context2D.prototype, p)!
  Object.defineProperty(Context2D.prototype, p, { ...d, get: () => unrecorded(`reading ${p} back`) })
}

/**
 * Give happy-dom's canvases the fake 2D context, and log their size sets. Returns the undo. Other
 * context types are left as they were (`null`: happy-dom has no WebGL either).
 */
export function installFakeCanvas(): () => void {
  const proto = HTMLCanvasElement.prototype
  const getContext = Object.getOwnPropertyDescriptor(proto, 'getContext')!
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
        d.set!.call(this, v)
        const r = recordOf(this)
        r.ops.push([p, v])
        r.holds = null
        r.ctx?.reset()
      },
    })
  }
  return () => {
    Object.defineProperty(proto, 'getContext', getContext)
    for (const [p, d] of sizes) Object.defineProperty(proto, p, d)
  }
}
