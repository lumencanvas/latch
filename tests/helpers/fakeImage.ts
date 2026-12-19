/**
 * Pictures for the recorders (tests/unit/vectors/): an `<img>` loading, which happy-dom doesn't do
 * as Chrome does (it loads a `data:` URL at once, inside the `src` setter, and nothing else).
 *
 * Setting a picture's `src` starts load n (counting the story's loads) and logs
 * `['imgSrc', n, url, crossOrigin]`: the URL as set (`ToString` of the value) and the element's
 * `crossOrigin` as Chrome reflects it (`'anonymous'`, `'use-credentials'` or `null`). The story
 * says when and how each settles, before the frame the event is in, as the browser fires `load`
 * and `error` between frames: `{ imageLoad: n, size: [w, h] }` or `{ imageFail: n }`. Until then
 * the picture keeps the size it had (0 × 0 for a new one), and a failed load leaves it 0 × 0, as
 * the spec's pending request does. A load replaced by another `src` never fires: what the story
 * says of it is dropped. `src = ''` starts none and isn't logged: the picture is 0 × 0 at once,
 * and its `error`, which Chrome queues as a task then, fires before the next frame, ahead of
 * anything else (`fireQueued`, from the fake's `apply`; the app's Stop sets it only as it drops
 * its handlers, so that one reaches nothing).
 *
 * A picture is the handle `image#<n>`, n its latest load's; fakeGfx logs a texture made of one
 * (`gfxImage`) and fakeCanvas draws it by that name.
 */
import type { NetCall, NetEvent } from './vectorFormat'

const HANDLE = Symbol.for('latch.handle')

interface Picture {
  /** The load it's waiting on, if any. */
  pending: number | null
  /** Its natural size once loaded. */
  size: [number, number]
}

const pictures = new WeakMap<HTMLImageElement, Picture>()
/** Each picture's `src` as set (not the attribute: happy-dom loads a `data:` one as it's set). */
const sources = new WeakMap<HTMLImageElement, string>()

/** Whether `v` is an `<img>` that has had a load started on it here. */
export function isFakeImage(v: unknown): v is HTMLImageElement {
  return typeof HTMLImageElement !== 'undefined' && v instanceof HTMLImageElement && pictures.has(v)
}

/** An `<img>`'s natural size (0 × 0 until a load settles with one). */
export function fakeImageSize(img: HTMLImageElement): [number, number] {
  return pictures.get(img)?.size ?? [0, 0]
}

/**
 * `crossOrigin`'s getter: an enumerated attribute whose invalid and empty values mean anonymous,
 * matched without regard to ASCII case; absent, null.
 */
export function reflectCrossOrigin(attr: string | null): string | null {
  if (attr === null) return null
  return attr.toLowerCase() === 'use-credentials' ? 'use-credentials' : 'anonymous'
}

export class FakeImages {
  private n = 0
  private readonly loads = new Map<number, HTMLImageElement>()
  /** Pictures given an empty URL since the last frame, whose `error` is queued. */
  private empties: HTMLImageElement[] = []

  constructor(private readonly log: (c: NetCall) => void) {}

  reset(): void {
    this.n = 0
    this.loads.clear()
    this.empties = []
  }

  /** The `error` of each picture given an empty URL since the last frame: whether any fired. */
  fireQueued(): boolean {
    const empties = this.empties.splice(0)
    for (const img of empties) img.dispatchEvent(new Event('error'))
    return empties.length > 0
  }

  /** `img.src = url`: a new load, the last one on that picture forgotten. */
  start(img: HTMLImageElement, url: string): void {
    const p = pictures.get(img) ?? { pending: null, size: [0, 0] as [number, number] }
    pictures.set(img, p)
    if (p.pending !== null) this.loads.delete(p.pending)
    p.pending = null
    if (url === '') {
      p.size = [0, 0]
      this.empties.push(img)
      return
    }
    const n = ++this.n
    p.pending = n
    this.loads.set(n, img)
    ;(img as unknown as Record<symbol, string>)[HANDLE] = `image#${n}`
    this.log(['imgSrc', n, url, reflectCrossOrigin(img.getAttribute('crossorigin'))])
  }

  /** A picture script event: the load it settles fires its event. False for any other event. */
  script(e: NetEvent): boolean {
    let n: number
    let size: [number, number] | null
    if ('imageLoad' in e) [n, size] = [e.imageLoad, e.size]
    else if ('imageFail' in e) [n, size] = [e.imageFail, null]
    else return false
    if (n < 1 || n > this.n) throw new Error(`story: no picture load ${n}`)
    const img = this.loads.get(n)
    if (!img) return true
    this.loads.delete(n)
    const p = pictures.get(img)!
    p.pending = null
    p.size = size ?? [0, 0]
    img.dispatchEvent(new Event(size ? 'load' : 'error'))
    return true
  }
}

/**
 * Give happy-dom's `<img>` Chrome's loading, through `images()` (the running fake's): `src`
 * starts a load, `crossOrigin` reflects as Chrome's, and `naturalWidth`/`naturalHeight`, and
 * `width`/`height` for a picture not on the page, are the loaded size. Returns the undo.
 */
export function installFakeImage(images: () => FakeImages): () => void {
  const proto = HTMLImageElement.prototype
  const keys = ['src', 'crossOrigin', 'naturalWidth', 'naturalHeight', 'width', 'height'] as const
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const)
  Object.defineProperty(proto, 'src', {
    configurable: true,
    get(this: HTMLImageElement) {
      return sources.get(this) ?? ''
    },
    set(this: HTMLImageElement, v: unknown) {
      const url = String(v)
      sources.set(this, url)
      images().start(this, url)
    },
  })
  Object.defineProperty(proto, 'crossOrigin', {
    configurable: true,
    get(this: HTMLImageElement) {
      return reflectCrossOrigin(this.getAttribute('crossorigin'))
    },
    set(this: HTMLImageElement, v: unknown) {
      if (v === null) this.removeAttribute('crossorigin')
      else this.setAttribute('crossorigin', String(v))
    },
  })
  const side = (i: 0 | 1) => ({
    configurable: true,
    get(this: HTMLImageElement) {
      return fakeImageSize(this)[i]
    },
  })
  Object.defineProperty(proto, 'naturalWidth', side(0))
  Object.defineProperty(proto, 'naturalHeight', side(1))
  Object.defineProperty(proto, 'width', side(0))
  Object.defineProperty(proto, 'height', side(1))
  return () => {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(proto, k, d)
      else delete (proto as unknown as Record<string, unknown>)[k]
    }
  }
}
