/**
 * LUT FX against a stand-in renderer and effect helpers (the shader is the preset's own; the
 * table maths is in services/visual/lut.test.ts). `.cube` files come from a stubbed fetch.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Uniform = { name: string; value: unknown }
const h = vi.hoisted(() => ({
  renders: [] as Uniform[][],
  compileError: null as string | null,
  urls: new Map<string, string>(),
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    setTime: () => {},
    render: (_m: unknown, uniforms: Uniform[]) => {
      h.renders.push(uniforms)
      return 'graded'
    },
    createDataTexture: (_pixels: Uint8Array, width: number, height: number) => ({ image: { width, height }, dispose() {} }),
  }),
}))
vi.mock('@latch/engine-ts/shared/visual/shared', async (orig) => ({
  ...(await orig<typeof import('@latch/engine-ts/shared/visual/shared')>()),
  resolveEffectSource: (_id: string, _r: unknown, input: unknown) =>
    input === 'frame' ? { tex: 'frame-tex', w: 640, h: 360 } : null,
  compileFxMaterial: () => (h.compileError ? { error: h.compileError } : { material: true }),
}))
vi.mock('@/services/assets/AssetStorage', () => ({
  assetStorageManager: { getAssetUrl: async (id: string) => h.urls.get(id) ?? null },
}))

import spec, { lutStates } from '@latch/engine-ts/nodes/visual/image-fx-lut'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import { builtinLut, lutPixels } from '@/services/visual/lut'

// Its renderer, effect helpers and library are stand-ins of its own, not the recorders' fakes: the
// stories in node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const CUBE = `TITLE "two"\nLUT_3D_SIZE 2\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n${[
  '0 0 0',
  '1 0 0',
  '0 1 0',
  '1 1 0',
  '0 0 1',
  '1 0 1',
  '0 1 1',
  '1 1 1',
].join('\n')}\n`
let pending: Array<() => void> = []
let files: Record<string, string | number> = {}
const flush = () => new Promise((r) => setTimeout(r, 0))
const frame = (
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = { source: 'frame' }
) => runNode(spec, { nodeId: 'lut', controls, inputs })
const uniform = (name: string, i = -1) => h.renders.at(i)!.find((u) => u.name === name)?.value
type Tex = { image: { width: number; height: number }; dispose: () => void }

beforeEach(() => {
  resetNodeState()
  h.renders.length = 0
  h.compileError = null
  h.urls.clear()
  pending = []
  files = {}
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string) =>
        new Promise((done) =>
          pending.push(() => {
            const f = files[url]
            done(
              typeof f === 'string'
                ? { ok: true, status: 200, text: async () => f }
                : { ok: false, status: f ?? 404 }
            )
          })
        )
    )
  )
})
afterEach(() => vi.unstubAllGlobals())
/** The pending downloads arrive. */
const arrive = async () => {
  for (const p of pending.splice(0)) p()
  await flush()
}

describe('image-fx-lut (LUT FX)', () => {
  it('without a source outputs nothing, and says when the source is the wrong kind', async () => {
    expect([...(await frame({}, {})).entries()]).toEqual([
      ['texture', null],
      ['_error', null],
    ])
    expect((await frame({}, { source: 42 })).get('_error')).toContain('Unsupported source')
  })

  it('grades through a built-in look: the table as a texture, its size and domain as uniforms', async () => {
    const out = await frame({ look: 'sepia' })
    expect(out.get('texture')).toBe('graded')
    const px = lutPixels(builtinLut('sepia'))
    const tex = uniform('iChannel1') as Tex
    expect([tex.image.width, tex.image.height]).toEqual([px.width, px.height])
    expect(uniform('iChannel0')).toBe('frame-tex')
    expect([uniform('u_size'), uniform('u_dmin'), uniform('u_dmax'), uniform('u_mix')]).toEqual([
      17,
      [0, 0, 0],
      [1, 1, 1],
      1,
    ])
  })

  it('makes the table once, and frees it for another look', async () => {
    await frame({ look: 'sepia' })
    await frame({ look: 'sepia' })
    const first = uniform('iChannel1', 0) as Tex
    expect(uniform('iChannel1', 1)).toBe(first)
    const dispose = vi.spyOn(first, 'dispose')
    await frame({ look: 'cool' })
    expect(dispose).toHaveBeenCalled()
    expect(uniform('iChannel1')).not.toBe(first)
  })

  it('a wired Mix reaches the shader', async () => {
    await frame({ look: 'warm', u_mix: 1 }, { source: 'frame', u_mix: 0.25 })
    expect(uniform('u_mix')).toBe(0.25)
  })

  it('asks for a file, and passes the picture through until one has loaded', async () => {
    let out = await frame({ look: 'file' })
    expect([out.get('texture'), out.get('_error')]).toEqual([
      'frame-tex',
      'Choose a .cube file or give a URL',
    ])
    files['https://x.test/two.cube'] = CUBE
    out = await frame({ look: 'file', url: ' https://x.test/two.cube ' })
    expect([out.get('texture'), out.get('_error')]).toEqual(['frame-tex', null]) // loading: ungraded
    await arrive()
    out = await frame({ look: 'file', url: ' https://x.test/two.cube ' })
    expect(out.get('texture')).toBe('graded')
    expect(uniform('u_size')).toBe(2)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('reads a file from the library, and a URL wins over it', async () => {
    h.urls.set('asset_9', 'blob:lib/9')
    files['blob:lib/9'] = CUBE
    files['https://x.test/b.cube'] = CUBE
    await frame({ look: 'file', file: 'asset_9' })
    await flush()
    await arrive()
    expect((await frame({ look: 'file', file: 'asset_9' })).get('texture')).toBe('graded')
    await frame(
      { look: 'file', file: 'asset_9' },
      { source: 'frame', url: 'https://x.test/b.cube' }
    )
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toEqual([
      'blob:lib/9',
      'https://x.test/b.cube',
    ])
  })

  it('says why a file could not be used', async () => {
    files['https://x.test/gone.cube'] = 404
    await frame({ look: 'file', url: 'https://x.test/gone.cube' })
    await arrive()
    expect((await frame({ look: 'file', url: 'https://x.test/gone.cube' })).get('_error')).toBe(
      "Couldn't use the LUT: the file didn't load (404)"
    )
    await frame({ look: 'file', file: 'missing' })
    await flush()
    expect((await frame({ look: 'file', file: 'missing' })).get('_error')).toBe(
      "Couldn't use the LUT: the file isn't in this browser's library"
    )
    files['https://x.test/bad.cube'] = 'not a lut'
    await frame({ look: 'file', url: 'https://x.test/bad.cube' })
    await arrive()
    expect((await frame({ look: 'file', url: 'https://x.test/bad.cube' })).get('_error')).toMatch(
      /^Couldn't use the LUT: /
    )
  })

  it('a file that arrives after another choice is dropped', async () => {
    files['https://x.test/two.cube'] = CUBE
    await frame({ look: 'file', url: 'https://x.test/two.cube' })
    await frame({ look: 'sepia' })
    await arrive()
    await frame({ look: 'sepia' })
    expect(uniform('u_size')).toBe(17)
  })

  it('a file that arrives after Stop makes no texture', async () => {
    files['https://x.test/two.cube'] = CUBE
    await frame({ look: 'file', url: 'https://x.test/two.cube' })
    const st = lutStates.get('lut')!
    resetNodeState()
    await arrive()
    expect(st.texture).toBe(null) // nothing left for no one to free
  })

  it('shows a shader that will not compile', async () => {
    h.compileError = 'ERROR: 0:12'
    const out = await frame({ look: 'warm' })
    expect([out.get('texture'), out.get('_error')]).toEqual([null, 'ERROR: 0:12'])
  })

  it('on Stop frees the table', async () => {
    await frame({ look: 'sepia' })
    const dispose = vi.spyOn(uniform('iChannel1') as Tex, 'dispose')
    resetNodeState()
    expect(dispose).toHaveBeenCalled()
  })
})
