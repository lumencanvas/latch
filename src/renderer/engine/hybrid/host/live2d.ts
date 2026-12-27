/**
 * The Live2D renderer for the Rust Live2D nodes: a view each, drawing its model on a WebGL canvas
 * of its own that stands in for the node's. The nodes find a model's files, ease a tracked face and
 * name the motions; Cubism moves and draws the model.
 */
import { readerBeside, readerOf } from '@/registry/characters/live2d/files'
import { live2dRenderer } from '@/registry/characters/live2d/renderer'
import type { Live2DDrive, Live2DInfo, Live2DView } from '@/registry/characters/live2d/runtime'
import { messageOf } from './messages'
import { Tickets } from './tickets'

interface Loaded extends Partial<Live2DInfo> {
  failed?: string
}

/** A model's files: beside its settings on the web, or unpacked from a zip. */
interface Files {
  name: string
  settings: Uint8Array
  url?: string
  dir?: string
  entries?: Record<string, Uint8Array>
}

export class Live2dHost {
  private readonly views = new Map<number, Live2DView>()
  private made = 0
  private readonly loads = new Tickets<Loaded>()
  private readonly unwanted = new Set<number>()

  /** Whether the renderer is there; or why it isn't. */
  ready(): boolean | string {
    return live2dRenderer.get() ? true : (live2dRenderer.error() ?? false)
  }

  /** A view's number, or what making it threw. */
  view(width: number, height: number): number | string {
    const renderer = live2dRenderer.get()
    if (!renderer) return live2dRenderer.error() ?? ''
    try {
      this.views.set(++this.made, new renderer.Live2DView(width, height))
      return this.made
    } catch (e) {
      return messageOf(e)
    }
  }

  canvas(view: number): HTMLCanvasElement | undefined {
    return this.views.get(view)?.canvas
  }

  load(n: number, { name, settings, url, dir, entries }: Files): number {
    const view = this.views.get(n)
    if (!view) return 0
    const read = url === undefined ? readerOf(entries ?? {}, dir ?? '') : readerBeside(url)
    let ticket = 0
    const load = view.load({ name, settings: settings.slice().buffer, read }, () => !this.unwanted.has(ticket))
    ticket = this.loads.start(load.then(() => ({ ...view.info }), (e: unknown) => {
      console.warn('[live2d] loading', name, e)
      return { failed: messageOf(e) }
    }))
    void load.catch(() => {}).then(() => this.unwanted.delete(ticket))
    return ticket
  }

  loaded(ticket: number): Loaded | undefined {
    return this.loads.take(ticket)
  }

  forget(ticket: number): void {
    this.unwanted.add(ticket)
    this.loads.drop(ticket)
  }

  play(view: number, group: string, index: number | undefined): boolean {
    return this.views.get(view)?.play(group, index ?? null) ?? false
  }

  expression(view: number, name: string | undefined): void {
    this.views.get(view)?.setExpression(name ?? null)
  }

  frame(view: number, dt: number, drive: Live2DDrive, place: { zoom: number; x: number; y: number }): void {
    this.views.get(view)?.frame(dt, drive, place)
  }

  unload(view: number): void {
    this.views.get(view)?.unload()
  }

  dispose(n: number): void {
    const view = this.views.get(n)
    this.views.delete(n)
    try {
      view?.dispose()
    } catch (e) {
      console.warn('[live2d] dispose failed:', e)
    }
  }
}
