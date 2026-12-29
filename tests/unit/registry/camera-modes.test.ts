/** Camera 3D modes (parity plan 5.3): fixed, orbit, follow, first person, and shake. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as THREE from 'three'
import { makeContext } from '../_helpers/executionContext'

vi.mock('@/services/visual/ThreeRenderer', async () => {
  const T = await import('three')
  const cams = new Map<string, THREE.PerspectiveCamera>()
  return {
    THREE: T,
    peekThreeRenderer: () => null,
    getThreeRenderer: () => ({
      getOrCreateCamera: (id: string, _t: string, o: { position: [number, number, number]; target: [number, number, number] }) => {
        let c = cams.get(id)
        if (!c) cams.set(id, (c = new T.PerspectiveCamera()))
        c.position.set(...o.position)
        c.lookAt(...o.target)
        c.userData.target = o.target
        return c
      },
    }),
  }
})
vi.mock('@latch/engine-ts/services/audio/listener', () => ({ resetListener: () => {}, setListenerPose: () => {} }))

import camera from '@latch/engine-ts/nodes/3d/camera-3d'
import { TRIGGER } from '@/engine/trigger'
import { resetNodeState } from '../../helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const run = (controls: Record<string, unknown>, inputs: Record<string, unknown> = {}, dt = 1 / 60) =>
  camera.executor(makeContext(inputs, controls, { nodeId: 'cam', deltaTime: dt })).get('camera') as THREE.PerspectiveCamera
const at = (c: THREE.Camera) => c.position.toArray().map((v) => Math.round(v * 100) / 100 || 0)

beforeEach(() => resetNodeState())

describe('Camera 3D modes', () => {
  it('Fixed (and every saved flow without a Mode) sits at Position', () => {
    expect(at(run({}))).toEqual([0, 2, 5])
    expect(at(run({ mode: 'fixed', posX: 1, posY: 1, posZ: 1 }))).toEqual([1, 1, 1])
  })

  it('Orbit circles Target: yaw 0 from the front, at the distance; auto-rotate turns it', () => {
    expect(at(run({ mode: 'orbit', yaw: 0, pitch: 0, distance: 6 }))).toEqual([0, 0, 6])
    const side = run({ mode: 'orbit', yaw: 90, pitch: 0, distance: 6, targetX: 1 })
    expect(Math.abs(side.position.x - 1)).toBeCloseTo(6)
    expect(side.position.z).toBeCloseTo(0)
    resetNodeState()
    for (let i = 0; i < 10; i++) run({ mode: 'orbit', yaw: 0, pitch: 0, distance: 6, autoRotate: 90 }, {}, 0.1)
    const turned = run({ mode: 'orbit', yaw: 0, pitch: 0, distance: 6, autoRotate: 90 }, {}, 0)
    expect(Math.abs(turned.position.x)).toBeCloseTo(6, 1) // a quarter turn in a second
  })

  it('Follow trails behind the object, turning with it', () => {
    const obj = new THREE.Object3D()
    obj.position.set(10, 0, 0)
    obj.updateMatrixWorld()
    const behind = run({ mode: 'follow', distance: 4 }, { follow: obj })
    expect(behind.position.z).toBeLessThan(0) // facing +Z, so behind is −Z
    expect(Math.round(behind.position.x)).toBe(10)
    obj.rotation.y = Math.PI / 2 // now facing +X
    obj.updateMatrixWorld()
    let c = behind
    for (let i = 0; i < 300; i++) c = run({ mode: 'follow', distance: 4 }, { follow: obj }, 1 / 30)
    expect(c.position.x).toBeLessThan(10) // swung round behind it
  })

  it('First person looks out from Position by yaw and pitch', () => {
    const c = run({ mode: 'first-person', posX: 0, posY: 1, posZ: 0, yaw: 0, pitch: 0 })
    expect(at(c)).toEqual([0, 1, 0])
    const [tx, ty, tz] = c.userData.target as number[]
    expect([Math.round(tx), Math.round(ty)]).toEqual([0, 1])
    expect(tz).toBeLessThan(0) // yaw 0 looks toward −Z, at the scene from the front
  })

  it('Shake jolts the eye and dies away', () => {
    const still = at(run({ mode: 'fixed' }))
    const jolted = at(run({ mode: 'fixed', shakeAmount: 1 }, { shake: TRIGGER }, 1 / 60))
    let c: THREE.PerspectiveCamera | undefined
    for (let i = 0; i < 300; i++) c = run({ mode: 'fixed', shakeAmount: 1 }, { shake: 0 }, 1 / 30)
    expect(jolted).not.toEqual(still)
    expect(at(c!)).toEqual(still)
  })

  it('a bigger Shake amount jolts harder (not capped at 1)', () => {
    const still = at(run({ mode: 'fixed' }))
    const away = (amount: number) => {
      resetNodeState()
      const p = at(run({ mode: 'fixed', shakeAmount: amount }, { shake: TRIGGER }, 1 / 60))
      return Math.hypot(...p.map((v, i) => v - still[i]))
    }
    expect(away(4)).toBeGreaterThan(away(1) * 2)
  })
})

