/**
 * Nodes that add to a pose (Alive's gaze and breath, Look At, Reach) must take last frame's additions
 * off before adding this frame's, or they pile up. But only where no one has posed the bone since: a
 * Clip Player, or Alive's arms, before them rewrite the bone every frame, and that fresh pose is the
 * one to add to. The two cases differ in whether the bone still holds what was left on it last frame.
 *
 * Several nodes can add to one bone (Alive breathes the chest that Look At turns), so the record is
 * per bone and shared: the first of them to touch a bone in a frame takes all of last frame's
 * additions off and keeps the pose underneath; the others add on top of what the first left. A
 * record per node instead mistakes the other node's addition for a fresh pose, and both pile up.
 */
import { Quaternion, type Object3D } from 'three'
import { defineLifecycle } from '@/engine/nodeState'

interface BoneRecord {
  /** The frame this bone was last taken back to its pose. */
  frame: number
  /** The pose under this frame's additions. */
  under: Quaternion
  /** What the additions left on it, last time one finished. */
  left: Quaternion | null
}

let frame = 0
defineLifecycle({ label: 'pose-layers', beginFrame: () => void frame++ })

const records = new WeakMap<Object3D, BoneRecord>()

/** Before adding: the first adder this frame takes last frame's additions off (where the bone still holds them). */
export function beginAdding(bones: readonly Object3D[]): void {
  for (const b of bones) {
    const r = records.get(b)
    if (!r) {
      records.set(b, { frame, under: b.quaternion.clone(), left: null })
      continue
    }
    if (r.frame === frame) continue
    if (r.left && b.quaternion.equals(r.left)) b.quaternion.copy(r.under)
    r.under.copy(b.quaternion)
    r.frame = frame
  }
}

const finite = (q: Quaternion) => Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w)

/**
 * After adding: remember what was left on the bones. An addition that left a bone not finite (NaN
 * from bad tracking) is dropped, back to the pose under it: NaN never equals itself, so it would
 * otherwise never be taken off, and the bone and all it carries would stay gone.
 */
export function endAdding(bones: readonly Object3D[]): void {
  for (const b of bones) {
    const r = records.get(b)
    if (!r) continue
    if (!finite(b.quaternion) && finite(r.under)) b.quaternion.copy(r.under)
    r.left = (r.left ?? new Quaternion()).copy(b.quaternion)
  }
}

/** An adder goes: put the bones back to the pose under the additions (others add theirs again next frame). */
export function releaseAdding(bones: Iterable<Object3D>): void {
  for (const b of bones) {
    const r = records.get(b)
    if (r?.left && b.quaternion.equals(r.left)) b.quaternion.copy(r.under)
    records.delete(b)
  }
}

/** One node's use of the shared record: the bones it touched, for its release. */
export class PoseLayer {
  private readonly touched = new Set<Object3D>()

  begin(bones: readonly Object3D[]): void {
    beginAdding(bones)
    for (const b of bones) this.touched.add(b)
  }

  end(bones: readonly Object3D[]): void {
    endAdding(bones)
  }

  release(): void {
    releaseAdding(this.touched)
    this.touched.clear()
  }
}
