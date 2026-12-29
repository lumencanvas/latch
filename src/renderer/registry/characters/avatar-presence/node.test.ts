import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import spec, { loadPresence } from '@latch/engine-ts/nodes/characters/avatar-presence'
import { registerAvatar, unregisterAvatar, type AvatarHandle } from '@/services/visual/avatars'
import type { Avatar } from '@hackbuild/avatar/three'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { collectedLifecycles } from '@/engine/nodeState'

/** The real @hackbuild/presence on a small skeleton in the normalized space (identity rest, facing +Z). */
function rig() {
  const bone = (name: string, parent: THREE.Object3D | null, y: number, x = 0) => {
    const b = new THREE.Bone()
    b.name = name
    b.position.set(x, y, 0)
    parent?.add(b)
    return b
  }
  const root = new THREE.Group()
  const hips = bone('hips', root, 0.92)
  const spine = bone('spine', hips, 0.1)
  const chest = bone('chest', spine, 0.15)
  const neck = bone('neck', chest, 0.21)
  const head = bone('head', neck, 0.08)
  const leftUpperArm = bone('leftUpperArm', chest, 0.19, 0.2)
  const leftLowerArm = bone('leftLowerArm', leftUpperArm, 0, 0.26)
  const rightUpperArm = bone('rightUpperArm', chest, 0.19, -0.2)
  const rightLowerArm = bone('rightLowerArm', rightUpperArm, 0, -0.26)
  root.updateMatrixWorld(true)
  const exprs = new Map<string, number>()
  const avatar = {
    root,
    bones: { hips, spine, chest, neck, head, leftUpperArm, leftLowerArm, rightUpperArm, rightLowerArm },
    expressions: { setValue: (n: string, w: number) => void exprs.set(n, w) },
    update() {},
    dispose() {},
  } as unknown as Avatar
  return { root, head, neck, chest, leftUpperArm, exprs, handle: registerAvatar(avatar) }
}

const angle = (q: THREE.Quaternion) => 2 * Math.acos(Math.min(1, Math.abs(q.w)))
const yawOf = (q: THREE.Quaternion) => new THREE.Euler().setFromQuaternion(q, 'YXZ').y

let handles: AvatarHandle[] = []
beforeEach(async () => {
  resetNodeState()
  for (const h of handles) unregisterAvatar(h)
  handles = []
  await loadPresence()
})

async function frames(object: unknown, n: number, controls: Record<string, unknown> = {}, id = 'alive', before?: () => void) {
  let last = new Map<string, unknown>()
  for (let i = 0; i < n; i++) {
    before?.()
    for (const l of collectedLifecycles()) l.beginFrame?.() // as the engine starts each frame
    ;[last] = await runFrames(spec, [{ inputs: { object }, controls, deltaTime: 1 / 60 }], id)
  }
  return last
}

describe('avatar-presence (Alive)', () => {
  it('passes the avatar on, and asks for an Avatar when given a plain object', async () => {
    const r = rig()
    handles.push(r.handle)
    const out = await frames(r.root, 1)
    expect(out.get('object')).toBe(r.root)
    expect(out.get('_error')).toBeUndefined()
    const plain = new THREE.Group()
    const bad = await frames(plain, 1, {}, 'alive-2')
    expect(bad.get('object')).toBe(plain)
    expect(String(bad.get('_error'))).toMatch(/Avatar/)
    const none = await frames(undefined, 1, {}, 'alive-3')
    expect(none.get('object')).toBeNull()
  })

  it('brings the arms down from the T pose, and back up when turned off', async () => {
    const r = rig()
    handles.push(r.handle)
    await frames(r.root, 2)
    expect(angle(r.leftUpperArm.quaternion)).toBeCloseTo(1.18, 2) // presence's relaxed stance
    await frames(r.root, 1, { armsDown: false })
    expect(angle(r.leftUpperArm.quaternion)).toBeCloseTo(0, 5)
  })

  it('turns the head toward the point without piling up frame after frame', async () => {
    const r = rig()
    handles.push(r.handle)
    const yaws: number[] = []
    for (let i = 0; i < 6; i++) {
      await frames(r.root, 60, { lookX: 2, lookY: 1.5, lookZ: 1.2, breathe: false })
      yaws.push(yawOf(r.head.quaternion) + yawOf(r.neck.quaternion))
    }
    // A target to its left (+X) turns it left; glances away come and go, but the turn stays bounded.
    expect(yaws.filter((y) => y > 0.1).length).toBeGreaterThanOrEqual(4)
    for (const y of yaws) expect(Math.abs(y)).toBeLessThan(1.6)
  })

  it('adds to a pose another node writes each frame instead of replacing it', async () => {
    const r = rig()
    handles.push(r.handle)
    // A Clip Player before Alive: a nod that moves every frame.
    let t = 0
    const nod = new THREE.Quaternion()
    const pose = () => r.head.quaternion.copy(nod.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.2 + 0.3 * Math.sin((t += 0.1))))
    await frames(r.root, 30, { look: false, breathe: false, lookX: 2, lookZ: 1 }, 'alive', pose) // off: the pose as given
    expect(r.head.quaternion.angleTo(nod)).toBeCloseTo(0, 5)
    await frames(r.root, 30, { lookX: 2, lookZ: 1 }, 'alive', pose)
    const off = r.head.quaternion.angleTo(nod)
    expect(off).toBeGreaterThan(0.01)
    expect(off).toBeLessThan(1)
  })

  it('breathes in the chest and blinks, and the blink can be turned off', async () => {
    const r = rig()
    handles.push(r.handle)
    let maxBlink = 0
    let maxChest = 0
    for (let i = 0; i < 600; i++) {
      const out = await frames(r.root, 1, { look: false })
      maxBlink = Math.max(maxBlink, r.exprs.get('blink') ?? 0)
      expect(out.get('blink')).toBeGreaterThanOrEqual(0)
      maxChest = Math.max(maxChest, angle(r.chest.quaternion))
    }
    expect(maxBlink).toBeGreaterThan(0.5) // ten seconds holds several blinks
    expect(maxChest).toBeGreaterThan(0.005)
    expect(maxChest).toBeLessThan(0.05)
    for (let i = 0; i < 300; i++) await frames(r.root, 1, { look: false, blink: false })
    expect(r.exprs.get('blink')).toBe(0)
  })

  it('eases into a mood and back to a slight smile; leaving puts everything back', async () => {
    const r = rig()
    handles.push(r.handle)
    await frames(r.root, 180, { mood: 'happy', amount: 0.8, look: false })
    expect(r.exprs.get('happy')).toBeCloseTo(0.8, 1)
    await frames(r.root, 240, { mood: 'neutral', look: false })
    expect(r.exprs.get('happy')).toBeCloseTo(0.25, 1) // presence's resting face
    resetNodeState() // the node is deleted or the flow stops
    expect(angle(r.leftUpperArm.quaternion)).toBeCloseTo(0, 5)
    expect(angle(r.chest.quaternion)).toBeCloseTo(0, 5)
    expect(r.exprs.get('happy')).toBe(0)
  })

  it('brings the arms down whichever way the avatar is turned', async () => {
    const r = rig()
    handles.push(r.handle)
    r.root.rotation.y = Math.PI / 2
    r.root.updateMatrixWorld(true)
    await frames(r.root, 2)
    const shoulder = r.leftUpperArm.getWorldPosition(new THREE.Vector3())
    r.root.updateMatrixWorld(true)
    const elbow = r.leftUpperArm.children[0].getWorldPosition(new THREE.Vector3())
    expect(elbow.y).toBeLessThan(shoulder.y - 0.15) // down, not twisted in the T pose
  })
})
