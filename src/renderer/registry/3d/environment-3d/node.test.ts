import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ built: [] as string[], disposed: 0, loads: [] as Array<{ url: string; resolve: (t: unknown) => void; reject: (e: unknown) => void }> }))

vi.mock('three', async (orig) => {
  const real = await orig<typeof import('three')>()
  class PMREMGenerator {
    fromScene() { h.built.push('scene'); return { texture: new real.Texture(), dispose: () => { h.disposed++ } } }
    fromEquirectangular() { h.built.push('equirect'); return { texture: new real.Texture(), dispose: () => { h.disposed++ } } }
    dispose() {}
  }
  return { ...real, PMREMGenerator }
})
vi.mock('three/examples/jsm/loaders/HDRLoader.js', async () => {
  const { DataTexture } = await import('three')
  return {
    HDRLoader: class {
      loadAsync(url: string) {
        return new Promise((resolve, reject) => h.loads.push({ url, resolve: () => resolve(new DataTexture()), reject }))
      }
    },
  }
})
vi.mock('@/services/visual/ThreeRenderer', async () => ({
  THREE: await import('three'),
  getThreeRenderer: () => ({ getRenderer: () => ({}) }),
}))

import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/3d/environment-3d'
import { readEnv, envKey, sunDirection, ENV_BACKGROUND, ENV_LIGHT } from '@latch/engine-ts/services/visual/environment'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

let scene: THREE.Scene
beforeEach(() => {
  resetNodeState()
  h.built = []
  h.disposed = 0
  h.loads = []
  scene = new THREE.Scene()
})

describe('environment settings', () => {
  it('defaults to the studio light shown as background, replacing the fallback lights', () => {
    const s = readEnv(() => undefined)
    expect(s).toMatchObject({ source: 'room', background: true, onlyLight: true, intensity: 1 })
  })

  it('rounds sky values so a slowly moving sun rebuilds in steps, not every frame', () => {
    const at = (e: number) => envKey(readEnv((id) => ({ source: 'sky', sunElevation: e })[id as 'source']))
    expect(at(20.01)).toBe(at(20.02))
    expect(at(20)).not.toBe(at(21))
  })

  it('points the sun up at 90° and along the horizon at 0°', () => {
    expect(sunDirection(90, 0).y).toBeCloseTo(1)
    expect(sunDirection(0, 0).y).toBeCloseTo(0)
  })

  it('prefers a wired HDRI URL over the typed one', () => {
    expect(readEnv((id) => (id === 'hdriUrl' ? 'typed.hdr' : undefined), 'blob:wired').hdriUrl).toBe('blob:wired')
    expect(readEnv((id) => (id === 'hdriUrl' ? ' typed.hdr ' : undefined)).hdriUrl).toBe('typed.hdr')
  })
})

describe('environment-3d', () => {
  it('lights the scene and shows it behind, flagging Scene 3D to keep out', async () => {
    const out = await runFrames(spec, [{ inputs: { scene } }], 'e1')
    expect(h.built).toEqual(['scene'])
    expect(scene.environment).toBeInstanceOf(THREE.Texture)
    expect(scene.background).toBe(scene.environment)
    expect(scene.userData[ENV_BACKGROUND]).toBe(true)
    expect(scene.userData[ENV_LIGHT]).toBe(true)
    expect(out.at(-1)?.get('scene')).toBe(scene)
    expect(out.at(-1)?.get('status')).toBe('ready')
  })

  it('builds once while nothing changes', async () => {
    await runFrames(spec, [{ inputs: { scene } }, { inputs: { scene } }, { inputs: { scene } }], 'e1')
    expect(h.built).toHaveLength(1)
  })

  it('gives the background back when Show as Background is off', async () => {
    await runFrames(spec, [{ inputs: { scene } }, { inputs: { scene }, controls: { background: false } }], 'e1')
    expect(scene.background).toBeNull()
    expect(scene.userData[ENV_BACKGROUND]).toBe(false)
    expect(scene.environment).toBeInstanceOf(THREE.Texture)
  })

  it('takes everything off the scene and frees it on delete / Stop', async () => {
    await runFrames(spec, [{ inputs: { scene }, controls: { source: 'sky' } }], 'e1')
    expect(scene.children.some((c) => c instanceof THREE.DirectionalLight)).toBe(true)
    resetNodeState()
    expect(scene.environment).toBeNull()
    expect(scene.background).toBeNull()
    expect(scene.userData[ENV_LIGHT]).toBeUndefined()
    expect(scene.children.some((c) => c instanceof THREE.DirectionalLight)).toBe(false)
    expect(h.disposed).toBe(1)
  })

  it('cleans the old scene when rewired to another', async () => {
    const other = new THREE.Scene()
    await runFrames(spec, [{ inputs: { scene } }, { inputs: { scene: other } }], 'e1')
    expect(scene.environment).toBeNull()
    expect(scene.userData[ENV_BACKGROUND]).toBeUndefined()
    expect(other.environment).toBeInstanceOf(THREE.Texture)
  })

  it('asks for a file, loads an HDRI once, and ignores a load that was superseded', async () => {
    let out = await runFrames(spec, [{ inputs: { scene }, controls: { source: 'hdri' } }], 'e1')
    expect(out.at(-1)?.get('status')).toBe('needs a file')
    expect(scene.userData[ENV_LIGHT]).toBe(false)
    await runFrames(spec, [{ inputs: { scene, hdri: 'a.hdr' }, controls: { source: 'hdri' } }, { inputs: { scene, hdri: 'b.hdr' }, controls: { source: 'hdri' } }], 'e1')
    expect(h.loads.map((l) => l.url)).toEqual(['a.hdr', 'b.hdr'])
    h.loads[0].resolve(null) // stale
    h.loads[1].resolve(null)
    await new Promise((r) => setTimeout(r, 0))
    out = await runFrames(spec, [{ inputs: { scene, hdri: 'b.hdr' }, controls: { source: 'hdri' } }], 'e1')
    expect(h.built).toEqual(['equirect'])
    expect(out.at(-1)?.get('status')).toBe('ready')
  })

  it('reports a failed HDRI', async () => {
    await runFrames(spec, [{ inputs: { scene, hdri: 'x.hdr' }, controls: { source: 'hdri' } }], 'e1')
    h.loads[0].reject(new Error('404'))
    await new Promise((r) => setTimeout(r, 0))
    const out = await runFrames(spec, [{ inputs: { scene, hdri: 'x.hdr' }, controls: { source: 'hdri' } }], 'e1')
    expect(out.at(-1)?.get('status')).toBe('failed')
    expect(String(out.at(-1)?.get('error'))).toContain('404')
  })
})
