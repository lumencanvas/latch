/**
 * Loaded characters (parity plan 6.1). An avatar travels between nodes as its root `Object3D`, so
 * ports stay `object3d` and plug into Scene 3D; character nodes further on (face, lip sync, look
 * at…) find the avatar behind an object here and write expressions or bones to it. Every live
 * avatar applies what was written once per frame, after all nodes ran (`updateAvatars`, called at
 * the end of the frame), so a later node's expression wins over the Avatar node's own control.
 *
 * Types only from `@hackbuild/avatar`: the library loads lazily, with the first Avatar node.
 */
import type { Object3D } from 'three'
import type { Avatar } from '@hackbuild/avatar/three'
import { defineLifecycle } from '@/engine/nodeState'

let frame = 0
let updatedIn = -1
defineLifecycle({ label: 'avatars', beginFrame: () => void frame++ })

export interface AvatarHandle {
  readonly avatar: Avatar
  /** Seconds since the last frame, from the node that owns the avatar. */
  dt: number
  /** Where the avatar was loaded from (a URL or a library file's blob URL), for its own clips. */
  readonly source?: { url: string; name?: string }
}

const byRoot = new WeakMap<Object3D, AvatarHandle>()
const live = new Set<AvatarHandle>()

export function registerAvatar(avatar: Avatar, source?: { url: string; name?: string }): AvatarHandle {
  const handle: AvatarHandle = { avatar, dt: 1 / 60, source }
  byRoot.set(avatar.root, handle)
  live.add(handle)
  return handle
}

export function unregisterAvatar(handle: AvatarHandle): void {
  live.delete(handle)
  if (byRoot.get(handle.avatar.root) === handle) byRoot.delete(handle.avatar.root)
}

/** The avatar whose root is `obj`, or null (anything else, including a plain 3D model). */
export function avatarOf(obj: unknown): AvatarHandle | null {
  return obj && typeof obj === 'object' ? byRoot.get(obj as Object3D) ?? null : null
}

/**
 * Apply this frame's expressions and pose: the VRM update (spring bones, look-at, the normalized
 * skeleton onto the model). Once a frame: Render 3D calls it just before it draws (the character
 * nodes before it have run), and the end of the frame calls it when nothing rendered.
 */
export function updateAvatars(): void {
  if (updatedIn === frame) return
  updatedIn = frame
  for (const h of live) {
    try {
      h.avatar.update(h.dt)
    } catch (e) {
      console.warn('[avatar] update failed:', e)
    }
  }
}

/** How many avatars are live (tests, diagnostics). */
export function liveAvatarCount(): number {
  return live.size
}
