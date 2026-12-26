/**
 * Picked files for the vector stories: browser-fs-access (`fileOpen`, `fileSave`, which
 * tests/unit/vectors mock in), `window.showSaveFilePicker` while saving in place is on, and the
 * page's `blob:` URLs. A story says what the Open picker hands over (`pick`), what each file on
 * the disk holds (`disk`), whether this browser saves in place (`inPlace`: Chrome, Edge and the
 * desktop app do; Firefox and Safari download), and what the Save picker answers (`savePick`).
 * Each is how the story left it until it says otherwise. Every call is logged; the scripts are
 * logged as well, since the replay plays them back (native/crates/latch-nodes/tests/common/files.rs).
 */
import type { FileBody, NetCall, NetEvent } from './vectorFormat'

/** Chrome's words when a picked file is gone (a `NotFoundError`). */
export const FILE_GONE = 'A requested file or directory could not be found at the time an operation was processed.'

type Disk = { bytes: Uint8Array; size?: number } | { error: string }

const bytesOf = (body: FileBody): Uint8Array =>
  body.bytes ? Uint8Array.from(body.bytes) : new TextEncoder().encode(body.text ?? '')

const aborted = () => new DOMException('The user aborted a request.', 'AbortError')

/**
 * A File as Chrome's picker gives one. Its `text()` decodes as Chrome's does ("UTF-8 decode": a
 * BOM dropped, bad bytes replaced); happy-dom's keeps a BOM. `size` may claim more than the bytes,
 * for the read limits (16 MB of text, 64 MB of bytes). Its time is the disk's: happy-dom's own
 * default reads the page's clock.
 */
function fileOf(name: string, disk: { bytes: Uint8Array; size?: number }): File {
  const f = new File([disk.bytes.slice()], name, { lastModified: 1_700_000_000_000 })
  const bytes = disk.bytes
  Object.defineProperty(f, 'text', { value: async () => new TextDecoder().decode(bytes) })
  if (disk.size !== undefined) Object.defineProperty(f, 'size', { value: disk.size })
  return f
}

interface Handle {
  name: string
  getFile(): Promise<File>
}

export class FakeFiles {
  /** The Open picker's answer: a file, `null` (cancelled) or `{ error }` (it fails). */
  private pick: ({ name: string; handle?: boolean } & FileBody) | { error: string } | null = null
  private savePick: string | null = null
  private inPlace = false
  private disk = new Map<string, Disk>()
  private urls = 0
  private scripts = 0
  private pictures = 0
  private pictureBlobs = new Map<string, Blob>()
  private restore: Array<() => void> = []

  constructor(
    private readonly log: (call: NetCall) => void,
    private readonly read: (call: NetCall, blob: Blob) => Promise<void>,
  ) {}

  /** Take over the page's blob URLs for a story. */
  install(): void {
    const create = URL.createObjectURL
    const revoke = URL.revokeObjectURL
    // A script's (an audio worklet's module), which no native host has: its own URLs, unlogged.
    // A picture's (three's glTF loader makes one of an image in the file, fetches it and lets it
    // go): its own URLs too, unlogged, kept for the fake's fetch (`imageBlob`).
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob && obj.type === 'text/javascript') return `blob:script/${++this.scripts}`
      if (obj instanceof Blob && obj.type.startsWith('image/')) {
        const url = `blob:image/${++this.pictures}`
        this.pictureBlobs.set(url, obj)
        return url
      }
      return `blob:latch/${++this.urls}`
    }
    URL.revokeObjectURL = (url: string) => {
      if (url.startsWith('blob:latch/')) this.log(['urlRevoke', url])
      this.pictureBlobs.delete(url)
    }
    this.restore.push(() => {
      URL.createObjectURL = create
      URL.revokeObjectURL = revoke
    })
  }

  reset(): void {
    this.pick = null
    this.savePick = null
    this.setInPlace(false)
    this.disk.clear()
    this.urls = 0
    this.scripts = 0
    this.pictures = 0
    this.pictureBlobs.clear()
    for (const r of this.restore.splice(0)) r()
  }

  /** A picture's blob URL's blob (`blob:image/<n>`, made and not yet revoked). */
  imageBlob(url: string): Blob | undefined {
    return this.pictureBlobs.get(url)
  }

  /** A story's file event. False for any other event. */
  script(e: NetEvent): boolean {
    if ('pick' in e) {
      this.pick = e.pick
      if (e.pick && !('error' in e.pick)) this.disk.set(e.pick.name, { bytes: bytesOf(e.pick), size: e.pick.size })
    } else if ('disk' in e) {
      const [name, body] = e.disk
      if (body === null) this.disk.delete(name)
      else this.disk.set(name, 'error' in body ? body : { bytes: bytesOf(body), size: body.size })
    } else if ('inPlace' in e) this.setInPlace(e.inPlace)
    else if ('savePick' in e) this.savePick = e.savePick
    else return false
    return true
  }

  private setInPlace(on: boolean): void {
    this.inPlace = on
    const w = window as unknown as { showSaveFilePicker?: unknown }
    if (on) w.showSaveFilePicker = (o: { suggestedName?: string }) => this.chooseSave(o.suggestedName ?? 'Untitled')
    else delete w.showSaveFilePicker
  }

  private handle(name: string): Handle {
    return {
      name,
      getFile: async () => {
        this.log(['fileRead', name])
        const d = this.disk.get(name)
        if (!d) throw new DOMException(FILE_GONE, 'NotFoundError')
        if ('error' in d) throw new Error(d.error)
        return fileOf(name, d)
      },
    }
  }

  /** `showSaveFilePicker`: the name picked; a new file is made empty. */
  private async chooseSave(suggested: string): Promise<Handle> {
    this.log(['savePick', suggested])
    const name = this.savePick
    if (name === null) throw aborted()
    if (!this.disk.has(name)) this.disk.set(name, { bytes: new Uint8Array() })
    return this.handle(name)
  }

  /** `fileOpen(options)`. */
  async open(options: { extensions?: string[] } = {}): Promise<File & { handle?: Handle }> {
    this.log(['fileOpen', options.extensions ?? []])
    const p = this.pick
    if (p === null) throw aborted()
    if ('error' in p) throw new Error(p.error)
    const f: File & { handle?: Handle } = fileOf(p.name, { bytes: bytesOf(p), size: p.size })
    if (p.handle !== false) f.handle = this.handle(p.name)
    return f
  }

  /**
   * `fileSave(blob, options, handle, throwIfExistingHandleNotGood)`, as browser-fs-access 0.39
   * does it: with a handle it reads the file first (and throws if it can't), else it asks where;
   * without saving in place, a download (and no handle).
   */
  async save(blob: Blob, options: { fileName?: string } = {}, existing: Handle | null = null, throwIfBad = false): Promise<Handle | null> {
    const fileName = options.fileName || 'Untitled'
    if (!this.inPlace) {
      const call: NetCall = ['saveFile', fileName, []]
      this.log(call)
      await this.read(call, blob)
      return null
    }
    let handle = existing
    if (handle) {
      try {
        await handle.getFile()
      } catch (e) {
        handle = null
        if (throwIfBad) throw e
      }
    }
    handle ??= await this.chooseSave(fileName)
    const d = this.disk.get(handle.name)
    if (d && 'error' in d) throw new Error(d.error)
    const call: NetCall = ['fileWrite', handle.name, []]
    this.log(call)
    await this.read(call, blob)
    this.disk.set(handle.name, { bytes: Uint8Array.from(call[2] as number[]) })
    return handle
  }
}
