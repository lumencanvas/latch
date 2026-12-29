/**
 * The avatars the core's nodes pose. three-vrm runs them, as it runs the page's own
 * (`services/visual/avatars.ts`), so a TypeScript character node drives one a Rust node loaded, and
 * the other way round.
 */
import type { Avatar } from '@hackbuild/avatar/three'
import { applyHide } from '@/registry/characters/avatar/load'
import { fetchMotions, type NamedMotion } from '@/registry/characters/avatar-motion/motions'
import { avatarOf, registerAvatar, unregisterAvatar, updateAvatars, type AvatarHandle } from '@/services/visual/avatars'
import { messageOf } from '../messages'
import { Tickets } from '../tickets'
import type { Change, ThreeObjects } from './objects'

export class Avatars {
  /** The parts' visibility as each one's file had it. */
  private readonly shown = new WeakMap<Avatar, Record<string, boolean>>()
  private readonly reads = new Tickets<NamedMotion[] | string>()

  constructor(private readonly objects: ThreeObjects) {}

  /** A loaded one lives from here on; what comes back ends it. */
  add(avatar: Avatar, source: AvatarHandle['source']): () => void {
    this.shown.set(avatar, avatar.wardrobe.snapshot())
    const handle = registerAvatar(avatar, source)
    return () => {
      unregisterAvatar(handle)
      avatar.dispose()
    }
  }

  private of(root: number): AvatarHandle | null {
    return avatarOf(this.objects.find(root))
  }

  express(root: number, name: string, weight: number): void {
    this.of(root)?.avatar.expressions.setValue(name, weight)
  }

  /** The seconds since the last frame. */
  pace(root: number, dt: number): void {
    const handle = this.of(root)
    if (handle) handle.dt = dt
  }

  hide(root: number, names: string): void {
    const avatar = this.of(root)?.avatar
    if (avatar) applyHide(avatar, this.shown.get(avatar) ?? null, names)
  }

  /** Once a frame: what was said to them applied, their springs and skeletons moved. */
  update(): void {
    updateAvatars()
  }

  /** What that moved, since this last said. */
  moved(roots: Uint32Array): Change[] {
    return Array.from(roots).flatMap((root) => this.objects.moved(root))
  }

  read(url: string, name: string | undefined): number {
    return this.reads.start(fetchMotions(url, name).catch(messageOf))
  }

  /** A motion file's motions, or why there are none; undefined while it's being read. */
  motions(ticket: number): NamedMotion[] | string | undefined {
    return this.reads.take(ticket)
  }
}
