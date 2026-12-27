/** Files the page's own readers make 3D objects of: models by three.js' loaders, splat scans by Spark. */
import type * as THREE from 'three'
import { disposeGLTFGroup } from '@/registry/3d/shared'
import { loadModelFile, loadSplatFile, type SceneFile } from '@/services/visual/sceneFiles'
import { spark } from '@/services/visual/splats'
import { messageOf } from '../messages'
import { Tickets } from '../tickets'

/** A file's object, and what lets go of it. */
interface Loaded {
  object: THREE.Object3D
  free: () => void
}

type Reader = (file: SceneFile, onProgress: (fraction: number) => void) => Promise<Loaded>

const READERS: Record<string, Reader> = {
  model: async (file) => {
    const object = await loadModelFile(file)
    return { object, free: () => disposeGLTFGroup(object) }
  },
  splat: async (file, onProgress) => {
    const object = await loadSplatFile(await spark.load(), file, onProgress)
    return { object, free: () => object.dispose() }
  },
}

export class SceneFiles {
  private readonly loads = new Tickets<Loaded | string>((l) => typeof l !== 'string' && l.free())
  private readonly progress = new Map<number, number>()

  /** `own`: the core has the object now, and `free` is for when it lets go of it. */
  constructor(private readonly own: (object: THREE.Object3D, free: () => void) => void) {}

  load(kind: string, file: SceneFile): number {
    let done = 0
    const ticket: number = this.loads.start(READERS[kind](file, (f) => (ticket ? this.progress.set(ticket, f) : (done = f))).catch(messageOf))
    if (done) this.progress.set(ticket, done)
    return ticket
  }

  /** Its object, once; why it failed; or how far it is, 0 to 1. */
  loaded(ticket: number): THREE.Object3D | string | number {
    const got = this.loads.take(ticket)
    if (got === undefined) return this.progress.get(ticket) ?? 0
    this.progress.delete(ticket)
    if (typeof got === 'string') return got
    this.own(got.object, got.free)
    return got.object
  }

  /** A load nobody wants any more. */
  drop(ticket: number): void {
    this.progress.delete(ticket)
    this.loads.drop(ticket)
  }
}
