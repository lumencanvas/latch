/**
 * The recorders' 2D canvas (tests/helpers/fakeCanvas.ts) and fakeGfx's uploads of it: what the
 * native replay of the overlay nodes is checked against, so its rules are pinned here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type * as THREE from 'three'
import { fakeTextWidth, fontPx, installFakeCanvas, takeOps } from '../../helpers/fakeCanvas'
import { FakeGfx } from '../../helpers/fakeGfx'
import type { NetCall } from '../../helpers/vectorFormat'

let undo: () => void
beforeAll(() => {
  undo = installFakeCanvas()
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
    expect(() => (g as unknown as { setLineDash(a: number[]): void }).setLineDash([1])).toThrow(TypeError)
    expect(() => {
      ;(g as unknown as Record<string, unknown>).lineCap = 'round'
    }).toThrow(TypeError)
    expect(() => g.getImageData(0, 0, 4, 4).data).toThrow(/pixels/)
    expect(() => g.drawImage(document.createElement('canvas'), 0, 0)).toThrow(/drawImage/)
    expect(() => g.putImageData({ width: 1, height: 1 } as ImageData, 0, 0)).toThrow(/putImageData/)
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
    expect(() => r.createTexture(canvas().c)).toThrow(/named/)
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
  })
})
