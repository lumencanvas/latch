import { describe, it, expect } from 'vitest'
import { LOOKS, builtinLut, lutPixels, parseCube, sampleLaidOut } from '@/services/visual/lut'

/** A small .cube: size 2, each corner mapped to its colour with red and blue swapped. */
const SWAP = `# a test LUT
TITLE "Swap"
LUT_3D_SIZE 2
DOMAIN_MIN 0 0 0
DOMAIN_MAX 1 1 1
0 0 0
0 0 1
0 1 0
0 1 1
1 0 0
1 0 1
1 1 0
1 1 1
`

describe('LUTs', () => {
  it('reads a .cube: title, size, domain, red fastest', () => {
    const lut = parseCube(SWAP)
    expect([lut.title, lut.size, lut.domainMin, lut.domainMax]).toEqual(['Swap', 2, [0, 0, 0], [1, 1, 1]])
    expect(Array.from(lut.data.slice(3, 6))).toEqual([0, 0, 1]) // index 1 = red 1, green 0, blue 0 → swapped to blue
  })

  it('refuses what it cannot use, saying why', () => {
    expect(() => parseCube('LUT_1D_SIZE 4\n0 0 0')).toThrow(/1D/)
    expect(() => parseCube('hello')).toThrow(/LUT_3D_SIZE/)
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1')).toThrow(/expected 8 colours, found 2/)
    expect(() => parseCube('LUT_3D_SIZE 99\n')).toThrow(/larger than 65/)
  })

  it('lays the table out as the shader reads it: a colour looks up its own entry', () => {
    const lut = parseCube(SWAP)
    const px = lutPixels(lut)
    expect([px.width, px.height]).toEqual([4, 2])
    expect(sampleLaidOut(px, 2, [1, 0, 0])).toEqual([0, 0, 1]) // red becomes blue
    expect(sampleLaidOut(px, 2, [0, 0, 1])).toEqual([1, 0, 0])
    expect(sampleLaidOut(px, 2, [1, 1, 0])).toEqual([0, 1, 1])
    // In between, trilinear: half red is a half blue.
    const mid = sampleLaidOut(px, 2, [0.5, 0, 0])
    expect(mid[2]).toBeCloseTo(0.5, 2)
    expect(mid[0]).toBeCloseTo(0, 2)
  })

  it('built-in looks: identity changes nothing, mono greys, sepia warms', () => {
    const id = lutPixels(builtinLut('identity', 17))
    for (const c of [[0.2, 0.6, 0.9], [1, 0.5, 0], [0.33, 0.33, 0.8]] as Array<[number, number, number]>) {
      const out = sampleLaidOut(id, 17, c)
      for (let i = 0; i < 3; i++) expect(out[i]).toBeCloseTo(c[i], 2)
    }
    const mono = sampleLaidOut(lutPixels(builtinLut('mono')), 17, [1, 0, 0])
    expect(mono[0]).toBeCloseTo(mono[1], 2)
    expect(mono[1]).toBeCloseTo(mono[2], 2)
    const sepia = sampleLaidOut(lutPixels(builtinLut('sepia')), 17, [0.5, 0.5, 0.5])
    expect(sepia[0]).toBeGreaterThan(sepia[2])
    expect(Object.keys(LOOKS)).toContain('teal-orange')
  })
})
