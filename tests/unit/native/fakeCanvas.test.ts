/**
 * The recorders' 2D canvas (tests/helpers/fakeCanvas.ts) and fakeGfx's uploads of it: what the
 * native replay of the overlay nodes is checked against, so its rules are pinned here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type * as THREE from 'three'
import { type CanvasReader, fakeTextWidth, fontPx, installFakeCanvas, takeOps } from '../../helpers/fakeCanvas'
import { FakeGfx, readNoise } from '../../helpers/fakeGfx'
import type { NetCall } from '../../helpers/vectorFormat'

let undo: () => void
/** Where reads of drawn canvases go: a test's renderer, or none. */
let reader: CanvasReader | null = null
beforeAll(() => {
  undo = installFakeCanvas((ops, rect) => {
    if (!reader) throw new Error('no reader here')
    return reader(ops, rect)
  })
})
afterAll(() => undo())

const canvas = (w = 64, h = 32) => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return { c, g: c.getContext('2d')! }
}
const HANDLE = Symbol.for('latch.handle')
const nameOf = (t: unknown) => (t as Record<symbol, string>)[HANDLE]

describe('fakeCanvas', () => {
  it('logs calls, property sets and size sets as made, until taken', () => {
    const { c, g } = canvas()
    g.fillStyle = 'nope'
    g.fillRect(0, 0, NaN, '3' as unknown as number)
    g.arc(1, 2, 3, 0, Math.PI * 2)
    c.width = 64
    expect(takeOps(c)).toEqual([
      ['width', 64], ['height', 32],
      ['set', 'fillStyle', 'nope'], ['fillRect', 0, 0, NaN, '3'], ['arc', 1, 2, 3, 0, Math.PI * 2],
      ['width', 64],
    ])
    expect(takeOps(c)).toEqual([])
    expect(c.getContext('2d')).toBe(g)
  })

  it("sizes a canvas as a browser does (WebIDL's unsigned long, then HTML's reflection), logging the number", () => {
    const { c } = canvas()
    takeOps(c)
    const sets: [unknown, number, number][] = [
      [-20, 300, -20], [true, 1, 1], ['x', 0, NaN], [null, 0, 0], ['64', 64, 64], [2.9, 2, 2.9],
      [2147483647, 2147483647, 2147483647], [2147483648, 300, 2147483648], [2 ** 32 + 5, 5, 2 ** 32 + 5], [Infinity, 0, Infinity],
    ]
    for (const [v, size, logged] of sets) {
      c.width = v as number
      expect(c.width, String(v)).toBe(size)
      expect(takeOps(c)).toEqual([['width', logged]])
    }
    c.height = -1
    expect(c.height).toBe(150)
  })

  it('reads a font size the way measuring uses it', () => {
    expect(fontPx('bold 36px ui-monospace, Menlo')).toBe(36)
    expect(fontPx('23.333333333333332px serif')).toBe(23.333333333333332)
    expect(fontPx('bold 1e-7px serif')).toBe(1e-7)
    expect(fontPx('0px x')).toBe(0)
    expect(fontPx('12px 13px')).toBe(12)
    for (const bad of ['bold Infinitypx serif', '-5px serif', 'px serif', 'bold serif', 'NaNpx', 'abcpx 12px', '']) expect(fontPx(bad)).toBeNull()
  })

  it('measures from the last font with a size, kept by save and restore, reset by a size set', () => {
    const { c, g } = canvas()
    expect(g.measureText('abcd').width).toBe(fakeTextWidth('abcd', 10))
    g.font = 'bold 20px serif'
    g.save()
    g.font = 'bold Infinitypx serif'
    expect(g.measureText('😀').width).toBe(2 * 20 * 0.6)
    g.font = '30px serif'
    expect(g.measureText('ab').width).toBe(2 * 30 * 0.6)
    g.restore()
    expect(g.measureText('ab').width).toBe(2 * 20 * 0.6)
    g.restore()
    expect(g.measureText('ab').width).toBe(2 * 20 * 0.6)
    c.height = 32
    expect(g.measureText('ab').width).toBe(2 * 10 * 0.6)
  })

  it('throws on what it does not record', () => {
    const { g } = canvas()
    expect(() => g.font).toThrow(/reading font back/)
    expect(() => (g as unknown as { getLineDash(): number[] }).getLineDash()).toThrow(TypeError)
    expect(() => {
      ;(g as unknown as Record<string, unknown>).miterLimit = 4
    }).toThrow(TypeError)
    expect(() => g.getImageData(0, 0, 4, 4).data).toThrow(/no reader/)
    expect(() => g.drawImage(document.createElement('canvas'), 0, 0)).toThrow(/drawImage/)
    expect(() => g.putImageData({ width: 1, height: 1 } as ImageData, 0, 0)).toThrow(/putImageData/)
  })

  // (Seconds of arithmetic: a busy machine takes longer than the usual limit.)
  it("tests a point in a Path2D as Chrome 150 did, on its table", { timeout: 60_000 }, () => {
    // The page's generator (xorshift32 over 2^32) and its tally of the answers (FNV-1a).
    let seed = 12345
    const rnd = () => {
      seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0
      return seed / 4294967296
    }
    const { g } = canvas()
    const tallies: Record<string, { hash: string; points: number; inside: number }> = {}
    const tally = (group: string, polys: number[][][], pts: number[][], rule?: CanvasFillRule) => {
      const p = new Path2D()
      for (const poly of polys) {
        poly.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)))
        p.closePath()
      }
      const t = (tallies[group] ??= { hash: '', points: 0, inside: 0 })
      let h = t.points ? parseInt(t.hash, 16) : 0x811c9dc5
      for (const [x, y] of pts) {
        const inside = rule ? g.isPointInPath(p, x, y, rule) : g.isPointInPath(p, x, y)
        h = Math.imul(h ^ (inside ? 1 : 0), 0x01000193) >>> 0
        t.points++
        if (inside) t.inside++
      }
      t.hash = h.toString(16).padStart(8, '0')
    }
    const centers = Array.from({ length: 960 }, (_, i) => [(i % 40) + 0.5, Math.floor(i / 40) + 0.5])
    const grid = Array.from({ length: 441 }, (_, i) => [(i % 21) / 2 - 1, Math.floor(i / 21) / 2 - 1])
    for (let k = 0; k < 150; k++) {
      const n = 3 + Math.floor(rnd() * 20)
      tally('float', [Array.from({ length: n }, () => [rnd() * 40, rnd() * 24])], centers)
    }
    for (let k = 0; k < 400; k++) {
      const n = 3 + Math.floor(rnd() * 8)
      const poly = Array.from({ length: n }, () => [Math.floor(rnd() * 9), Math.floor(rnd() * 9)])
      tally('int', [poly], grid)
      tally('int-evenodd', [poly], grid, 'evenodd')
    }
    for (let k = 0; k < 200; k++) {
      const polys = Array.from({ length: 2 + Math.floor(rnd() * 2) }, () => {
        const n = 3 + Math.floor(rnd() * 5)
        const pts = Array.from({ length: n }, () => [Math.floor(rnd() * 5) * 2, Math.floor(rnd() * 5) * 2])
        if (rnd() < 0.5) pts.push(pts[pts.length - 1], [pts[0][0], pts[0][1]])
        return pts
      })
      tally('multi', polys, grid)
      tally('multi-evenodd', polys, grid, 'evenodd')
    }
    expect(tallies).toEqual({
      float: { hash: '10e8b852', points: 144000, inside: 33131 },
      int: { hash: 'f201d912', points: 176400, inside: 23537 },
      'int-evenodd': { hash: '2690d4ce', points: 176400, inside: 22887 },
      multi: { hash: 'bc54b696', points: 88200, inside: 22363 },
      'multi-evenodd': { hash: '8aad901d', points: 88200, inside: 20640 },
    })
  })

  it("takes a Path2D's arguments as Blink does, and refuses what it doesn't record", () => {
    const { c, g } = canvas()
    const p = new Path2D()
    p.moveTo(0, 0)
    p.lineTo(NaN, 4)
    p.lineTo(1e39, 0)
    p.lineTo('4' as unknown as number, 4)
    p.lineTo(4, 0)
    expect((p as unknown as { contours: unknown }).contours).toEqual([[[0, 0], [4, 4], [4, 0]]])
    expect(g.isPointInPath(p, 3, 1)).toBe(true)
    expect(g.isPointInPath(p, '3' as unknown as number, 1)).toBe(true)
    expect([g.isPointInPath(p, NaN, 1), g.isPointInPath(p, Infinity, 1)]).toEqual([false, false])
    // A line with no point moves there first; one after closePath starts again at the moveTo.
    const q = new Path2D()
    q.lineTo(1, 1)
    q.lineTo(6, 1)
    q.closePath()
    q.lineTo(6, 6)
    expect((q as unknown as { contours: unknown }).contours).toEqual([[[1, 1], [1, 1], [6, 1]], [[1, 1], [6, 6]]])
    expect(() => g.isPointInPath(p, 3, 1, 'bogus' as CanvasFillRule)).toThrow(
      "Failed to execute 'isPointInPath' on 'CanvasRenderingContext2D': The provided value 'bogus' is not a valid enum value of type CanvasFillRule.",
    )
    expect(() => g.isPointInPath(3, 1)).toThrow(/current path/)
    expect(() => new Path2D('M0 0')).toThrow(/SVG/)
    expect(() => p.lineTo(3.4e38, 0)).toThrow(/float range/)
    expect(takeOps(c)).toEqual([['width', 64], ['height', 32]])
    g.translate(1, 0)
    expect(() => g.isPointInPath(p, 3, 1)).toThrow(/moved/)
    c.width = 64
    expect(g.isPointInPath(p, 3, 1)).toBe(true)
  })
})

describe("fakeGfx's canvases", () => {
  const calls: NetCall[] = []
  const gfx = new FakeGfx((call) => calls.push(call))
  const r = gfx.renderer as unknown as {
    createTexture(c: unknown, name?: string): THREE.Texture
    updateTexture(t: THREE.Texture, c: unknown): void
    renderToCanvas(t: THREE.Texture, c: HTMLCanvasElement): void
  }

  it('names a texture by its owner, counting its canvases, and logs each upload', () => {
    calls.length = 0
    const a = canvas(8, 4)
    a.g.fillRect(0, 0, 8, 4)
    const t = r.createTexture(a.c, 'n1')
    expect(nameOf(t)).toBe('texture#n1/canvas1')
    a.c.width = 16
    a.g.fill()
    r.updateTexture(t, a.c)
    expect(t.image).toEqual({ width: 16, height: 4 })
    expect(nameOf(r.createTexture(canvas().c, 'n1'))).toBe('texture#n1/canvas2')
    expect(calls).toEqual([
      ['gfxCanvas', t, { w: 8, h: 4, ops: [['width', 8], ['height', 4], ['fillRect', 0, 0, 8, 4]] }],
      ['gfxCanvas', t, { w: 16, h: 4, ops: [['width', 16], ['fill']] }],
      expect.anything(),
    ])
    // An unnamed one (Depth Estimation's, an effect's camera canvas) is the renderer's default name, ''.
    expect(nameOf(r.createTexture(canvas().c))).toBe('texture#/canvas1')
    expect(() => r.createTexture({ width: 1, height: 1 }, 'n2')).toThrow(/overlay canvas/)
  })

  it('passes a texture read back into a canvas on to whatever draws it', () => {
    const tex = r.createTexture(canvas(4, 2).c, 'src')
    // As threeTextureToImageData and drawableOf go: a scratch at the texture's size, its pixels into
    // the overlay's own scratch, drawn scaled onto the overlay.
    const scratch = canvas(4, 2)
    r.renderToCanvas(tex, scratch.c)
    const data = scratch.g.getImageData(0, 0, 4, 2)
    const mine = canvas(4, 2)
    mine.g.putImageData(data, 0, 0)
    const out = canvas(40, 20)
    takeOps(out.c)
    out.g.drawImage(mine.c, 0, 0, 40, 20)
    expect(takeOps(out.c)).toEqual([['drawImage', tex, 0, 0, 40, 20]])
    // A readback at another size holds the texture scaled; pixels put anywhere but 0, 0, or a size
    // set after, leave no texture held.
    const other = canvas(5, 2)
    r.renderToCanvas(tex, other.c)
    out.g.drawImage(other.c, 0, 0)
    expect(takeOps(out.c)).toEqual([['drawImage', tex, 0, 0]])
    mine.g.putImageData(data, 1, 0)
    expect(() => out.g.drawImage(mine.c, 0, 0)).toThrow(/drawImage/)
    mine.g.putImageData(data, 0, 0)
    mine.c.width = 4
    expect(() => out.g.drawImage(mine.c, 0, 0)).toThrow(/drawImage/)
    // Drawn over (a detector's boxes on its picture), it's a drawn canvas, uploaded as one; a path
    // or a style set alone leaves the picture as it was.
    mine.g.putImageData(data, 0, 0)
    mine.g.beginPath()
    mine.g.setLineDash([])
    mine.g.strokeStyle = '#0f0'
    out.g.drawImage(mine.c, 0, 0)
    expect(takeOps(out.c)).toEqual([['drawImage', tex, 0, 0]])
    mine.g.stroke()
    expect(() => out.g.drawImage(mine.c, 0, 0)).toThrow(/drawImage/)
    expect(nameOf(r.createTexture(mine.c))).toMatch(/^texture#\/canvas\d+$/)
  })
})

describe('reading a drawn canvas back', () => {
  const calls: NetCall[] = []
  const gfx = new FakeGfx((call) => calls.push(call))
  const r = gfx.renderer as unknown as {
    createTexture(c: unknown, name?: string): THREE.Texture
    updateTexture(t: THREE.Texture, c: unknown): void
    renderToCanvas(t: unknown, c: unknown): void
  }
  beforeAll(() => {
    reader = (ops, rect) => gfx.canvasRead(ops, rect)
  })
  afterAll(() => {
    reader = null
  })

  it('logs what was done since the last take with the rectangle, and holds noise named by the read', () => {
    calls.length = 0
    gfx.reset()
    const { c, g } = canvas(8, 4)
    g.imageSmoothingEnabled = true
    g.imageSmoothingQuality = 'high'
    g.fillRect(0, 0, 8, 4)
    const a = g.getImageData(0, 0, 8, 4)
    expect([a.width, a.height, a.data.length]).toEqual([8, 4, 128])
    expect([...a.data]).toEqual([...readNoise('canvas#1', 128)])
    expect(nameOf(a)).toBe('image-data#1')
    // A negative side reads the other way; nothing done since: no calls with it.
    const b = g.getImageData(5, 3, -2, -1)
    expect([b.width, b.height, nameOf(b)]).toEqual([2, 1, 'image-data#2'])
    expect(calls).toEqual([
      ['gfxCanvasRead', 1, [['width', 8], ['height', 4], ['set', 'imageSmoothingEnabled', true], ['set', 'imageSmoothingQuality', 'high'], ['fillRect', 0, 0, 8, 4]], [0, 0, 8, 4]],
      ['gfxCanvasRead', 2, [], [3, 2, 2, 1]],
    ])
    expect(takeOps(c)).toEqual([])
  })

  it("refuses what Chrome refuses, with its messages, the calls before taken all the same", () => {
    calls.length = 0
    gfx.reset()
    const { g } = canvas(8, 4)
    const at = "Failed to execute 'getImageData' on 'CanvasRenderingContext2D': "
    const refused: Array<[unknown[], string]> = [
      [[0, 0, NaN, 1], "Value is not of type 'long'."],
      [[0, 0, 'x', 1], "Value is not of type 'long'."],
      [[0, 0, -Infinity, 1], "Value is infinite and not of type 'long'."],
      [[0, 0, 3e9, 1], "Value is outside the 'long' value range."],
      [[0, 0, -0.5, 1], 'The source width is 0.'],
      [[0, 0, 1, null], 'The source height is 0.'],
      [[0, 0, 20000, 16000], 'Out of memory at ImageData creation.'],
    ]
    for (const [args, why] of refused) expect(() => (g.getImageData as (...a: unknown[]) => unknown)(...args)).toThrow(at + why)
    expect(calls[0]).toEqual(['gfxCanvasRead', 1, [['width', 8], ['height', 4]], at + "Value is not of type 'long'."])
    expect(calls.map((c) => c[1])).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(calls.slice(1).every((c) => (c[2] as unknown[]).length === 0)).toBe(true)
    // '3' is a number to Number(): the read goes on.
    expect((g.getImageData as (...a: unknown[]) => ImageData)(0, 0, '3', 1.9).width).toBe(3)
  })

  it("reads a held texture as a tag naming it, and encodes it as the texture drawn, a read it names", () => {
    gfx.script({ texture: ['held', 6, 3] })
    const tex = gfx.texture('held')
    calls.length = 0
    gfx.reset()
    const { c, g } = canvas(6, 3)
    r.renderToCanvas(tex, c)
    // A tag, a new one each time, refused as Chrome refuses the arguments. Shaped as Chrome 150's
    // ImageData (measured): an own `data` only, the size on the prototype. Its pixels are noise
    // seeded by the texture and the size: one array at each read, the same for every tag of it.
    const tag = g.getImageData(0, 0, 6, -3)
    expect(nameOf(tag)).toBe('image-data-1-of#texture#held')
    expect([tag.width, tag.height, Object.keys(tag), Object.hasOwn(tag, 'width')]).toEqual([6, 3, ['data'], false])
    expect(tag.data).toBe(tag.data)
    expect([...tag.data]).toEqual([...readNoise('texture#held@6x3', 72)])
    const again = g.getImageData(0, 0, 6, 3)
    expect(nameOf(again)).toBe('image-data-2-of#texture#held')
    expect([...again.data]).toEqual([...tag.data])
    expect(() => g.getImageData(0, 0, 0, 3)).toThrow('The source width is 0.')
    expect(() => g.getImageData(0, 0, 20000, 16000)).toThrow('Out of memory at ImageData creation.')
    expect(calls).toEqual([])
    expect(c.toDataURL('image/png')).toBe('data:image/png;base64,canvas-read-1')
    expect(c.toDataURL()).toBe('data:image/png;base64,canvas-read-2')
    expect(calls).toEqual([
      ['gfxCanvasRead', 1, [['width', 6], ['height', 3], ['drawImage', tex, 0, 0, 6, 3]], [0, 0, 6, 3]],
      ['gfxCanvasRead', 2, [], [0, 0, 6, 3]],
    ])
    c.width = 0
    expect(c.toDataURL()).toBe('data:,')
    expect(() => c.toDataURL('image/webp')).toThrow(/toDataURL as image\/webp/)
    // A picture sent to an AI Endpoint: a JPEG at imageDataUrl's quality only.
    expect(() => c.toDataURL('image/jpeg')).toThrow(/a JPEG at quality undefined/)
    c.width = 6
    expect(c.toDataURL('image/jpeg', 0.85)).toBe('data:image/jpeg;base64,canvas-read-3')
  })

  it('a canvas texture counts its uploads; a render target never moves', () => {
    const { c } = canvas(4, 2)
    const t = r.createTexture(c, 'v')
    expect([t.version, (t as { isRenderTargetTexture?: boolean }).isRenderTargetTexture]).toEqual([1, undefined])
    r.updateTexture(t, c)
    r.updateTexture(t, c)
    expect(t.version).toBe(3)
    gfx.script({ texture: ['up', 4, 4] })
    const story = gfx.texture('up')
    expect([story.version, (story as { isRenderTargetTexture?: boolean }).isRenderTargetTexture]).toEqual([0, true])
    // An image's (a Snapshot's): uploaded once, and again at each `textureUpload`.
    gfx.script({ texture: ['snap', 4, 4, 'image'] })
    gfx.script({ textureUpload: 'snap' })
    const snap = gfx.texture('snap')
    expect([snap.version, (snap as { isRenderTargetTexture?: boolean }).isRenderTargetTexture]).toEqual([2, undefined])
  })
})
