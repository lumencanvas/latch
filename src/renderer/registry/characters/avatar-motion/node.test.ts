import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as THREE from 'three'
import spec, { __clearMotionCacheForTest } from '@latch/engine-ts/nodes/characters/avatar-motion'
import { findMotion, frameAt, pickMotion, step } from '@latch/engine-ts/nodes/characters/avatar-motion/sample'
import { loadMotions } from './motions'
import clipPlayer from '@latch/engine-ts/nodes/3d/clip-player'
import { buildWaveBvh } from '../../../../../scripts/motion-bvh.mjs'
import { buildBoxy } from '../../../../../scripts/avatar-glb.mjs'
import { registerAvatar, unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import { makeSkeletonAvatar } from '../../../../../tests/helpers/avatarSkeleton'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its Clip Player runs are on avatars (registered here), which no native node makes yet; the
// grid and 3D Model's stories are what the native replay checks Clip Player on.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

/** The real @hackbuild/retarget on the wave LATCH ships and on Boxy's Mixamo-style rig with clips. */
const FILES: Record<string, Uint8Array> = {
  '/m/wave.bvh': new TextEncoder().encode(buildWaveBvh()),
  '/m/boxy.glb': buildBoxy({ variant: 'mixamo', clips: true }),
  '/m/notes.txt': new TextEncoder().encode('just some words'),
}

let handles: AvatarHandle[] = []
beforeEach(() => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
  __clearMotionCacheForTest()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const b = FILES[url]
    return b ? { ok: true, status: 200, arrayBuffer: async () => b.slice().buffer } : { ok: false, status: 404 }
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
})

/** A test avatar, optionally loaded from a file (for its own clips). */
function avatar(source?: string) {
  const a = makeSkeletonAvatar()
  unregisterAvatar(a.handle)
  const handle = registerAvatar(a.handle.avatar, source ? { url: source, name: source.slice(3) } : undefined)
  handles.push(handle)
  return a
}

async function frames(n: number, inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, id = 'motion', dt = 1 / 30) {
  let last = new Map<string, unknown>()
  for (let i = 0; i < n; i++) [last] = await runFrames(spec, [{ inputs, controls, deltaTime: dt }], id)
  return last
}

/** Until the file has loaded and the first frame is posed. */
async function ready(inputs: Record<string, unknown>, controls: Record<string, unknown> = {}, id = 'motion') {
  await vi.waitFor(async () => {
    const out = await frames(1, inputs, controls, id, 0)
    expect(out.get('clipName')).not.toBe('')
  })
}

const at = (a: ReturnType<typeof makeSkeletonAvatar>, bone: string) => {
  a.root.updateMatrixWorld(true)
  return a.bones[bone].getWorldPosition(new THREE.Vector3())
}

describe('motion logic', () => {
  it('finds frames, loops either way or stops at an end, and picks clips', () => {
    const times = [0, 0.5, 1]
    expect(frameAt(times, 0.25)).toEqual({ i0: 0, i1: 1, a: 0.5 })
    expect(frameAt(times, 2)).toEqual({ i0: 2, i1: 2, a: 0 })
    expect(step(0.9, 0.2, 0, 1, true).t).toBeCloseTo(0.1)
    expect(step(0.1, -0.2, 0, 1, true).t).toBeCloseTo(0.9)
    expect(step(0.9, 0.2, 0, 1, false)).toEqual({ t: 1, ended: true })
    expect(step(0.1, -0.2, 0, 1, false)).toEqual({ t: 0, ended: true })
    const ms = [{ name: 'Raise' }, { name: 'Hands down' }]
    expect(pickMotion(ms, 'hands DOWN')?.name).toBe('Hands down')
    expect(pickMotion(ms, 1)?.name).toBe('Hands down')
    expect(pickMotion(ms, '7')?.name).toBe('Hands down')
    expect(pickMotion(ms, '')?.name).toBe('Raise')
    // A gesture is one it has, or none: never the first instead.
    expect(findMotion(ms, 'hands down')?.name).toBe('Hands down')
    expect(findMotion(ms, 1)?.name).toBe('Hands down')
    expect(findMotion(ms, '0')?.name).toBe('Raise')
    expect([findMotion(ms, 'Jump'), findMotion(ms, ''), findMotion(ms, 7), findMotion(ms, '7'), findMotion(ms, null)]).toEqual([null, null, null, null, null])
  })

  it("reads a rig's own clips through retargeting, whatever its bones' frames", async () => {
    const ms = await loadMotions(FILES['/m/boxy.glb'].slice().buffer, 'boxy.glb')
    expect(ms.map((m) => m.name)).toEqual(['Raise', 'Hands down'])
    expect(ms[0].duration).toBeCloseTo(1, 1)
  })
})

describe('avatar-motion (Motion)', () => {
  it('plays a BVH on the avatar: the right arm up and waving, the left down, looping', async () => {
    const a = avatar()
    await ready({ object: a.root }, { url: '/m/wave.bvh' })
    let out = await frames(5, { object: a.root }, { url: '/m/wave.bvh' })
    expect(out.get('clips')).toEqual(['wave'])
    expect(out.get('playing')).toBe(true)
    expect(out.get('status')).toMatch(/^wave \(2\.0 s\)/)
    expect(at(a, 'rightLowerArm').y).toBeGreaterThan(at(a, 'rightUpperArm').y + 0.2)
    expect(at(a, 'leftLowerArm').y).toBeLessThan(at(a, 'leftUpperArm').y - 0.2)
    const hand1 = at(a, 'rightHand').x
    out = await frames(8, { object: a.root }, { url: '/m/wave.bvh' })
    expect(Math.abs(at(a, 'rightHand').x - hand1)).toBeGreaterThan(0.02) // the forearm waves
    expect(out.get('time') as number).toBeGreaterThan(0.3)
    out = await frames(60, { object: a.root }, { url: '/m/wave.bvh' })
    expect(out.get('playing')).toBe(true) // looped
    expect(out.get('object')).toBe(a.root)
  })

  it("with no file, plays the avatar's own clips; Clip picks one and changing it crossfades", async () => {
    const a = avatar('/m/boxy.glb')
    await ready({ object: a.root }, { clip: 'Raise', loop: false })
    let out = await frames(40, { object: a.root }, { clip: 'Raise', loop: false })
    expect(out.get('clips')).toEqual(['Raise', 'Hands down'])
    expect(out.get('playing')).toBe(false) // a one-second clip that doesn't loop has ended
    expect(at(a, 'rightLowerArm').y).toBeGreaterThan(at(a, 'rightUpperArm').y + 0.2) // raised
    // Change clip: a tenth into a one-second fade the arm is still mostly up; then it is down.
    const upQ = a.bones.rightUpperArm.quaternion.clone()
    out = await frames(1, { object: a.root }, { clip: 'Hands down', loop: false, fade: 1 }, 'motion', 0.1)
    const moved = a.bones.rightUpperArm.quaternion.angleTo(upQ)
    expect(out.get('clipName')).toBe('Hands down')
    // A tenth into a one-second fade from up (90°) toward Hands down: about a tenth of the way (a cut would turn ~1.7 rad).
    expect(moved).toBeGreaterThan(0.08)
    expect(moved).toBeLessThan(0.35)
    await frames(12, { object: a.root }, { clip: 'Hands down', loop: false, fade: 1 }, 'motion', 0.1)
    expect(at(a, 'rightLowerArm').y - at(a, 'rightUpperArm').y).toBeLessThan(-0.1) // faded into Hands down
  })

  it('stops at the end of a clip that does not loop, firing Done once; plays backwards; Stop holds', async () => {
    const a = avatar('/m/boxy.glb')
    await ready({ object: a.root }, { loop: false })
    let dones = 0
    for (let i = 0; i < 45; i++) {
      const out = await frames(1, { object: a.root }, { loop: false })
      if (out.get('done')) dones++
    }
    expect(dones).toBe(1)
    const out = await frames(1, { object: a.root, play: 1 }, { loop: false, speed: -1 })
    expect(out.get('time')).toBeCloseTo(1, 1) // backwards starts from the end
    await frames(1, { object: a.root, stop: 1 }, { loop: false, speed: -1 })
    const held = a.bones.rightUpperArm.quaternion.clone()
    const stopped = await frames(5, { object: a.root }, { loop: false, speed: -1 })
    expect(stopped.get('playing')).toBe(false)
    expect(a.bones.rightUpperArm.quaternion.angleTo(held)).toBeCloseTo(0, 6)
  })

  it('keeps the hips on their spot unless Travel is on; letting go puts the avatar back at rest', async () => {
    const a = avatar()
    const rest = a.bones.hips.position.clone()
    await ready({ object: a.root }, { url: '/m/wave.bvh' })
    let drift = 0
    for (let i = 0; i < 30; i++) {
      await frames(1, { object: a.root }, { url: '/m/wave.bvh' })
      drift = Math.max(drift, Math.abs(a.bones.hips.position.x - rest.x), Math.abs(a.bones.hips.position.z - rest.z))
    }
    expect(drift).toBe(0)
    for (let i = 0; i < 30; i++) {
      await frames(1, { object: a.root }, { url: '/m/wave.bvh', travel: true })
      drift = Math.max(drift, Math.abs(a.bones.hips.position.x - rest.x))
    }
    expect(drift).toBeGreaterThan(0.005) // the file sways the hips 2 cm
    resetNodeState()
    expect(a.bones.rightUpperArm.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6)
    expect(a.bones.hips.position.distanceTo(rest)).toBeCloseTo(0, 6)
  })

  it('says what is wrong: no avatar, not a motion file, a file that is missing', async () => {
    const plain = await frames(1, { object: new THREE.Group() }, {}, 'm2')
    expect(String(plain.get('_error'))).toMatch(/Avatar/)
    const a = avatar()
    const none = await frames(1, { object: a.root }, {}, 'm3')
    expect(none.get('status')).toBe('Choose a motion file or give a URL')
    await vi.waitFor(async () => {
      const out = await frames(1, { object: a.root }, { url: '/m/notes.txt' }, 'm4')
      expect(out.get('status')).toMatch(/not a motion file/)
    })
    await vi.waitFor(async () => {
      const out = await frames(1, { object: a.root }, { url: '/m/gone.bvh' }, 'm5')
      expect(out.get('status')).toMatch(/404/)
    })
  })

  it('Clip Player sends avatars to Motion', async () => {
    const a = avatar()
    const [out] = await runFrames(clipPlayer, [{ inputs: { object: a.root } }], 'cp')
    expect(out.get('object')).toBe(a.root)
    expect(String(out.get('_error'))).toMatch(/Motion/)
  })

  it('with Play on start off, a new clip waits for Play', async () => {
    const a = avatar('/m/boxy.glb')
    await ready({ object: a.root }, { autoPlay: false })
    let out = await frames(1, { object: a.root, play: 1 }, { autoPlay: false })
    expect(out.get('playing')).toBe(true)
    out = await frames(3, { object: a.root }, { autoPlay: false, clip: 'Hands down' })
    expect(out.get('clipName')).toBe('Hands down')
    expect(out.get('playing')).toBe(false)
  })

  describe('gestures', () => {
    const angle = (a: ReturnType<typeof makeSkeletonAvatar>, bone: string, to: THREE.Quaternion) => a.bones[bone].quaternion.angleTo(to)

    it('a gesture plays once over the clip, then blends back to it exactly', async () => {
      const a = avatar('/m/boxy.glb')
      const c = { clip: 'Hands down', loop: false, fade: 0.1 }
      await ready({ object: a.root }, c)
      await frames(40, { object: a.root }, c) // Hands down has ended: the arms are held down
      const down = a.bones.rightUpperArm.quaternion.clone()
      let out = await frames(1, { object: a.root, gesture: 'Raise', playGesture: 1 }, c)
      expect(out.get('gesturing')).toBe(true)
      out = await frames(15, { object: a.root, gesture: 'Raise' }, c)
      // Half a second into Raise the arm is 45° up: 120° from down (a held clip alone wouldn't move).
      expect(angle(a, 'rightUpperArm', down)).toBeGreaterThan(1.8)
      expect(out.get('clipName')).toBe('Hands down')
      out = await frames(20, { object: a.root, gesture: 'Raise' }, c)
      expect(out.get('gesturing')).toBe(false)
      expect(angle(a, 'rightUpperArm', down)).toBeLessThan(1e-3)
    })

    it('blends in over Crossfade, from the pose it started at', async () => {
      const a = avatar('/m/boxy.glb')
      const c = { clip: 'Hands down', loop: false, fade: 0.3 }
      await ready({ object: a.root }, c)
      await frames(40, { object: a.root }, c)
      const down = a.bones.rightUpperArm.quaternion.clone()
      await frames(1, { object: a.root, gesture: 'Raise', playGesture: 1 }, c, 'motion', 0.05)
      expect(angle(a, 'rightUpperArm', down)).toBeLessThan(1e-3) // its first frame is where it started
      await frames(1, { object: a.root, gesture: 'Raise' }, c, 'motion', 0.05)
      // A sixth of the way (0.05 of 0.3 s) from down toward Raise's first frames (about 80° away).
      const moved = angle(a, 'rightUpperArm', down)
      expect(moved).toBeGreaterThan(0.1)
      expect(moved).toBeLessThan(0.5)
    })

    it('blends back out over Crossfade before its end', async () => {
      const a = avatar('/m/boxy.glb')
      const c = { clip: 'Hands down', loop: false, fade: 0.3 }
      await ready({ object: a.root }, c)
      await frames(40, { object: a.root }, c)
      const down = a.bones.rightUpperArm.quaternion.clone()
      await frames(1, { object: a.root, gesture: 'Raise', playGesture: 1 }, c, 'motion', 0.05)
      await frames(17, { object: a.root, gesture: 'Raise' }, c, 'motion', 0.05)
      // 0.85 s in, 0.15 s from its end: half way back from Raise (151° from down) to the clip.
      const moved = angle(a, 'rightUpperArm', down)
      expect(moved).toBeGreaterThan(1.1)
      expect(moved).toBeLessThan(1.55)
    })

    it('a gesture over a gesture starts where the first one had the arm', async () => {
      const a = avatar('/m/boxy.glb')
      const c = { clip: 'Hands down', loop: false, fade: 0.2 }
      await ready({ object: a.root }, c)
      await frames(40, { object: a.root }, c)
      await frames(1, { object: a.root, gesture: 'Raise', playGesture: 1 }, c)
      await frames(15, { object: a.root, gesture: 'Raise' }, c)
      const up = a.bones.rightUpperArm.quaternion.clone() // half raised, over the held Hands down
      const out = await frames(1, { object: a.root, gesture: 'Hands down', playGesture: 1 }, c)
      expect(out.get('gesturing')).toBe(true)
      expect(angle(a, 'rightUpperArm', up)).toBeLessThan(1e-3)
    })

    it('the clip keeps playing under it', async () => {
      const a = avatar('/m/boxy.glb')
      const c = { clip: 'Hands down', loop: true, fade: 0.1 }
      await ready({ object: a.root }, c)
      const t0 = (await frames(1, { object: a.root, gesture: 'Raise', playGesture: 1 }, c)).get('time') as number
      const out = await frames(9, { object: a.root, gesture: 'Raise' }, c)
      expect(out.get('gesturing')).toBe(true)
      expect((out.get('time') as number) - t0).toBeCloseTo(0.3, 1)
    })

    it('every bone it moved goes back to the clip, through the blend', async () => {
      const a = avatar('/m/boxy.glb')
      const c = { clip: 'Raise', loop: false, fade: 0.1 } // Raise leaves the left arm at rest
      await ready({ object: a.root }, c)
      await frames(40, { object: a.root }, c)
      const rest = new THREE.Quaternion()
      // Steps of 0.07 s: frames land at 0.91 and 0.98 into the one-second gesture, then past its end.
      await frames(1, { object: a.root, gesture: 'Hands down', playGesture: 1 }, c, 'motion', 0.07)
      await frames(13, { object: a.root, gesture: 'Hands down' }, c, 'motion', 0.07)
      expect(angle(a, 'leftUpperArm', rest)).toBeGreaterThan(0.9) // the left arm came down with it (61°)
      await frames(1, { object: a.root, gesture: 'Hands down' }, c, 'motion', 0.07)
      const back = angle(a, 'leftUpperArm', rest) // a fifth of 73° on the way back to rest
      expect(back).toBeGreaterThan(0.15)
      expect(back).toBeLessThan(0.4)
      const out = await frames(1, { object: a.root, gesture: 'Hands down' }, c, 'motion', 0.07)
      expect(out.get('gesturing')).toBe(false)
      expect(angle(a, 'leftUpperArm', rest)).toBeLessThan(1e-3)
    })

    it("a clip it doesn't have does nothing; the typed Gesture plays when none is wired", async () => {
      const a = avatar('/m/boxy.glb')
      const c = { clip: 'Hands down', loop: true }
      await ready({ object: a.root }, c)
      expect((await frames(1, { object: a.root, gesture: 'Jump', playGesture: 1 }, c)).get('gesturing')).toBe(false)
      await frames(1, { object: a.root, gesture: '' }, c) // Play Gesture lets go
      expect((await frames(1, { object: a.root, gesture: '', playGesture: 1 }, { ...c, gesture: 'raise' })).get('gesturing')).toBe(true)
    })
  })
})
