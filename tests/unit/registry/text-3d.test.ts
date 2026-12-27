/** Text 3D (parity plan 5.6): the built-in font converted glyph by glyph, and solid letters from it. */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { parse } from 'opentype.js'
import { makeContext } from '../_helpers/executionContext'

const WOFF = resolve('node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff')
const bytes = () => { const b = readFileSync(WOFF); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }

vi.mock('@/services/visual/ThreeRenderer', async () => {
  const T = await import('three')
  return { THREE: T, getThreeRenderer: () => ({ createMaterial: () => new T.MeshStandardMaterial() }), peekThreeRenderer: () => null }
})
// The font file comes from disk here (no dev server to fetch it from).
const loads = vi.hoisted(() => ({ urls: [] as string[] }))
vi.mock('@latch/engine-ts/services/visual/fonts', async (orig) => {
  const real = await orig<typeof import('@latch/engine-ts/services/visual/fonts')>()
  return { ...real, loadFont: async (url: string) => { loads.urls.push(url); if (url) throw new Error('Font not found (404)'); return real.typefaceFor(parse(bytes())) } }
})

import { typefaceFor } from '@latch/engine-ts/services/visual/fonts'
import text3d, { text3DReady } from '@latch/engine-ts/nodes/3d/text-3d'
import { resetNodeState } from '../../helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const run = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  text3d.executor(makeContext(inputs, controls, { nodeId: 't3' })) as Map<string, unknown>
const box = (o: unknown) => new THREE.Box3().setFromObject(o as THREE.Object3D)

beforeAll(() => text3DReady())
beforeEach(() => resetNodeState())

describe('the built-in font', () => {
  it('becomes typeface glyphs only for the characters asked for', () => {
    const f = typefaceFor(parse(bytes()))
    expect(f.data.familyName).toMatch(/JetBrains Mono/)
    expect(Object.keys(f.data.glyphs)).toEqual([])
    f.ensure('AbA\n')
    expect(Object.keys(f.data.glyphs).sort()).toEqual(['A', 'b'])
    expect(f.data.glyphs.A.o).toMatch(/^m /) // an outline starting with a move
    f.ensure('€✓') // ✓ isn't in the Latin subset: the font's placeholder, never a missing glyph
    expect(f.data.glyphs['✓'].ha).toBeGreaterThan(0)
  })
})

describe('Text 3D', () => {
  it('builds solid letters, centred, as thick as Depth', () => {
    const o = run({ text: 'LATCH', size: 1, depth: 0.2 })
    const b = box(o.get('object'))
    expect(b.max.x - b.min.x).toBeGreaterThan(2) // five letters about 0.6 wide each
    expect(b.min.x).toBeCloseTo(-b.max.x, 5) // centred
    expect(b.max.z - b.min.z).toBeCloseTo(0.2, 5)
    expect(b.min.z).toBeCloseTo(-0.1, 5)
    expect(b.min.y).toBeGreaterThan(-0.05) // on the baseline (round letters dip a little below it)
  })

  it('aligns left and right; wired text wins; longer text is wider', () => {
    expect(box(run({ text: 'Hi', align: 'left' }).get('object')).min.x).toBeCloseTo(0, 5)
    expect(box(run({ text: 'Hi', align: 'right' }).get('object')).max.x).toBeCloseTo(0, 5)
    const short = box(run({ text: 'a' }).get('object'))
    const long = box(run({ text: 'a' }, { text: 'aaaa' }).get('object'))
    expect(long.max.x - long.min.x).toBeGreaterThan((short.max.x - short.min.x) * 3)
  })

  it("says so when a font URL won't load, keeps an empty mesh, and tries again later", async () => {
    const url = 'https://example.invalid/x.ttf'
    const t0 = Date.now()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(t0)
    run({ font: url })
    expect(loads.urls).not.toContain(url) // not fetched while it may still be being typed
    vi.setSystemTime(t0 + 700)
    run({ font: url })
    await text3DReady(url)
    const o = run({ font: url })
    expect(String(o.get('_error'))).toMatch(/Font: Font not found/)
    expect(((o.get('object') as THREE.Mesh).geometry.attributes.position?.count ?? 0)).toBe(0)
    const tries = loads.urls.filter((u) => u === url).length
    vi.setSystemTime(t0 + 12_000) // a failure isn't for ever
    run({ font: url })
    await text3DReady(url)
    expect(loads.urls.filter((u) => u === url).length).toBe(tries + 1)
    vi.useRealTimers()
  })

  it('only fetches a whole address, never each prefix as it is typed', () => {
    const before = loads.urls.length
    for (const u of ['h', 'ht', 'https://exa']) expect(String(run({ font: u }).get('_error') ?? '')).not.toMatch(/not found/)
    expect(String(run({ font: 'fonts/x.ttf' }).get('_error'))).toMatch(/full address/)
    expect(loads.urls.length).toBe(before)
  })
})
