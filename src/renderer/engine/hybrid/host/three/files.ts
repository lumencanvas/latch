/** Files the page's own readers make 3D objects of: models by three.js' loaders, splat scans by Spark, characters by three-vrm. */
import type * as THREE from 'three'
import { disposeGLTFGroup } from '@/services/visual/disposeModel'
import { loadAvatarFile } from '@/registry/characters/avatar/load'
import { statusLine } from '@/registry/characters/avatar/logic'
import { loadModelFile, loadSplatFile, type SceneFile } from '@/services/visual/sceneFiles'
import { spark } from '@/services/visual/splats'
import { messageOf } from '../messages'
import { Tickets } from '../tickets'
import type { Avatars } from './avatars'

/** A file's object, what its node says of it, and what lets go of it. */
interface Loaded {
  object: THREE.Object3D
  about?: Record<string, unknown>
  free: () => void
}

type Reader = (file: SceneFile, onProgress: (fraction: number) => void, avatars: Avatars) => Promise<Loaded>

const READERS: Record<string, Reader> = {
  model: async (file) => {
    const object = await loadModelFile(file)
    return { object, free: () => disposeGLTFGroup(object) }
  },
  splat: async (file, onProgress) => {
    const object = await loadSplatFile(await spark.load(), file, onProgress)
    return { object, free: () => object.dispose() }
  },
  avatar: async ({ file }, _, avatars) => {
    const { avatar, info, source } = (await loadAvatarFile(file))!
    const status = statusLine({ loading: false, error: '', format: avatar.format, dialect: avatar.dialect })
    return { object: avatar.root, about: { ...info, status }, free: avatars.add(avatar, source) }
  },
}

export class SceneFiles {
  private readonly loads = new Tickets<Loaded | string>((l) => typeof l !== 'string' && l.free())
  private readonly progress = new Map<number, number>()

  /** `own`: the core has the object now, and `free` is for when it lets go of it. */
  constructor(private readonly own: (object: THREE.Object3D, free: () => void) => void, private readonly avatars: Avatars) {}

  load(kind: string, file: SceneFile): number {
    let done = 0
    const ticket: number = this.loads.start(READERS[kind](file, (f) => (ticket ? this.progress.set(ticket, f) : (done = f)), this.avatars).catch(messageOf))
    if (done) this.progress.set(ticket, done)
    return ticket
  }

  /** Its object and what to say of it, once; why it failed; or how far it is, 0 to 1. */
  loaded(ticket: number): Pick<Loaded, 'object' | 'about'> | string | number {
    const got = this.loads.take(ticket)
    if (got === undefined) return this.progress.get(ticket) ?? 0
    this.progress.delete(ticket)
    if (typeof got === 'string') return got
    this.own(got.object, got.free)
    return got
  }

  /** A load nobody wants any more. */
  drop(ticket: number): void {
    this.progress.delete(ticket)
    this.loads.drop(ticket)
  }
}
