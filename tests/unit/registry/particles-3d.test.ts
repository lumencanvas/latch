/** Particles 3D (parity plan 5.8), three.quarks simulated for real (no GPU needed to step it). */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import * as THREE from 'three'
import { makeContext } from '../_helpers/executionContext'

vi.mock('@/services/visual/ThreeRenderer', async () => ({ THREE: await import('three'), getThreeRenderer: () => ({}), peekThreeRenderer: () => null }))

import particles, { particleRigs } from '@latch/engine-ts/nodes/3d/particles-3d'
import { quarks } from '@/services/visual/quarks'
import { TRIGGER } from '@/engine/trigger'
import { resetNodeState } from '../../helpers/testNode'

// It mocks the 3D renderer, so its runs aren't the app's: the vector grid's are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

// Scene 3D's part: put the node's object into a scene (it steps only there).
let scene = new THREE.Scene()
const step = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}, dt = 0.05) => {
  const out = particles.executor(makeContext(inputs, controls, { nodeId: 'px', deltaTime: dt })) as Map<string, unknown>
  const obj = out.get('object') as THREE.Object3D
  if (obj.parent !== scene) scene.add(obj)
  return out
}
const run = (seconds: number, controls: Record<string, unknown> = {}) => {
  let out = step(controls, {}, 0)
  for (let t = 0; t < seconds; t += 0.05) out = step(controls)
  return out
}

beforeAll(() => quarks.load())
beforeEach(() => { resetNodeState(); scene = new THREE.Scene() })

describe('Particles 3D', () => {
  it('emits at the rate and keeps about rate × lifetime alive', () => {
    const out = run(3, { rate: 50, lifetime: 1 })
    const alive = out.get('count') as number
    expect(alive).toBeGreaterThan(25) // lives are 0.6–1 s: about 40 alive
    expect(alive).toBeLessThan(60)
    expect(out.get('object')).toBeInstanceOf(THREE.Group)
  })

  it('rate 0 makes none; Burst throws out Burst count at once', () => {
    expect(run(1, { rate: 0 }).get('count')).toBe(0)
    step({ rate: 0, burstCount: 120 }, { burst: TRIGGER })
    const out = step({ rate: 0, burstCount: 120 }, { burst: 0 })
    expect(out.get('count')).toBe(120)
  })

  it('a change to how particles are born rebuilds the system and frees the old one; Rate changes live', () => {
    run(0.5, { rate: 20 })
    const first = particleRigs.get('px')!.system!
    const freed = vi.spyOn(first, 'dispose')
    step({ rate: 200 })
    expect(particleRigs.get('px')!.system).toBe(first) // rate alone: same system
    step({ rate: 200, speed: 5 })
    expect(particleRigs.get('px')!.system).not.toBe(first)
    expect(freed).toHaveBeenCalled()
  })

  it('Glow adds light; off, it blends normally (smoke, snow)', () => {
    step({ glow: true })
    expect(particleRigs.get('px')!.material.blending).toBe(THREE.AdditiveBlending)
    step({ glow: false })
    expect(particleRigs.get('px')!.material.blending).toBe(THREE.NormalBlending)
  })

  it('Stop or delete frees the system and its material', () => {
    run(0.2)
    const rig = particleRigs.get('px')!
    const sysFreed = vi.spyOn(rig.system!, 'dispose')
    const matFreed = vi.spyOn(rig.material, 'dispose')
    expect(rig.batch.batches.length).toBeGreaterThan(0)
    const batchFreed = rig.batch.batches.map((b) => vi.spyOn(b, 'dispose'))
    resetNodeState()
    for (const f of batchFreed) expect(f).toHaveBeenCalled()
    expect(sysFreed).toHaveBeenCalled()
    expect(matFreed).toHaveBeenCalled()
  })

  it('waits for a scene: the first frame, before Scene 3D adds it, must not kill the system', () => {
    const out = particles.executor(makeContext({}, { rate: 100 }, { nodeId: 'early', deltaTime: 0.05 })) as Map<string, unknown>
    const sys = particleRigs.get('early')!.system!
    const disposed = vi.spyOn(sys, 'dispose')
    particles.executor(makeContext({}, { rate: 100 }, { nodeId: 'early', deltaTime: 0.05 }))
    expect(disposed).not.toHaveBeenCalled()
    scene.add(out.get('object') as THREE.Object3D)
    for (let i = 0; i < 10; i++) particles.executor(makeContext({}, { rate: 100 }, { nodeId: 'early', deltaTime: 0.05 }))
    expect(particleRigs.get('early')!.system!.particleNum).toBeGreaterThan(0)
  })

  it('Gravity pulls down in the world, even with the emitter turned', () => {
    const fallen = (turn: number) => {
      resetNodeState()
      scene = new THREE.Scene()
      const c = { rate: 60, speed: 0.5, gravity: 10, lifetime: 2 }
      const group = step(c, {}, 0).get('object') as THREE.Group
      group.rotation.z = turn // as a Transform 3D would
      for (let t = 0; t < 1.5; t += 0.05) step(c)
      const sys = particleRigs.get('px')!.system!
      const p = new THREE.Vector3()
      let y = 0
      for (let i = 0; i < sys.particleNum; i++) {
        const q = sys.particles[i].position
        y += sys.emitter.localToWorld(p.set(q.x, q.y, q.z)).y
      }
      return y / sys.particleNum
    }
    expect(fallen(0)).toBeLessThan(-0.5)
    expect(fallen(Math.PI / 2)).toBeLessThan(-0.5)
  })
})

