import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ scene: null as unknown }))
vi.mock('@/services/visual/ThreeRenderer', async () => {
  const THREE = await import('three')
  h.scene = new THREE.Scene()
  const r = { getOrCreateScene: () => ({ scene: h.scene, objects: new Map() }) }
  return { THREE, getThreeRenderer: () => r, peekThreeRenderer: () => null }
})

import * as THREE from 'three'
import spec from '@latch/engine-ts/nodes/3d/scene-3d'
import { ENV_BACKGROUND, ENV_LIGHT } from '@latch/engine-ts/services/visual/environment'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const scene = () => h.scene as THREE.Scene
const fallbackVisible = () => scene().children.filter((c) => c instanceof THREE.Light).map((l) => l.visible)

beforeEach(() => {
  resetNodeState()
  scene().clear()
  scene().background = null
  scene().userData = {}
})

describe('scene-3d with an Environment downstream', () => {
  it('sets its colour and shows fallback lights on its own', async () => {
    await runFrames(spec, [{ controls: { backgroundColor: '#ff0000' } }], 's1')
    expect((scene().background as THREE.Color).getHexString()).toBe('ff0000')
    expect(fallbackVisible()).toEqual([true, true])
  })

  it('leaves the background to the Environment and hides its fallback lights while flagged', async () => {
    const env = new THREE.Texture()
    scene().background = env
    scene().userData[ENV_BACKGROUND] = true
    scene().userData[ENV_LIGHT] = true
    await runFrames(spec, [{ controls: { backgroundColor: '#ff0000' } }], 's1')
    expect(scene().background).toBe(env)
    expect(fallbackVisible()).toEqual([false, false])
  })
})
