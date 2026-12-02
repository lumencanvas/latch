/**
 * A node that turns bones on top of a pose (gaze, breath, look at, reach) must take last frame's
 * turn off before adding this frame's, or the turns pile up. But only where no one has posed the
 * bone since: a Clip Player or an Alive before it rewrites the bone every frame, and that fresh
 * pose is the one to add to. PoseLayer keeps, per bone, the pose under this node's write and what
 * it left, and tells the two cases apart by whether the bone still holds what it left.
 */
import type { Object3D, Quaternion } from 'three'

export class PoseLayer {
  private readonly base = new Map<Object3D, Quaternion>()
  private readonly wrote = new Map<Object3D, Quaternion>()

  /** Before writing: take off last frame's write where the bone still holds it, then keep the pose under this frame's. */
  begin(bones: readonly Object3D[]): void {
    for (const b of bones) {
      const left = this.wrote.get(b)
      const under = this.base.get(b)
      if (left && under && b.quaternion.equals(left)) b.quaternion.copy(under)
      this.base.set(b, b.quaternion.clone())
    }
  }

  /** After writing: remember what was left. */
  end(bones: readonly Object3D[]): void {
    for (const b of bones) this.wrote.set(b, b.quaternion.clone())
  }

  /** The node goes: put back the pose under its write, where nothing else has posed the bone since. */
  release(): void {
    for (const [b, left] of this.wrote) {
      const under = this.base.get(b)
      if (under && b.quaternion.equals(left)) b.quaternion.copy(under)
    }
    this.wrote.clear()
    this.base.clear()
  }
}
