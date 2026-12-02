/**
 * PNG sequence recording (node parity plan, 2.1): one lossless image per frame, for editing
 * elsewhere. Frames go straight into a folder through File System Access when one was picked (in
 * a click), otherwise into a zip, so the browser doesn't ask to download every frame. PNGs are
 * already compressed, so the zip only stores them. The zip is streamed (fflate) as frames arrive and
 * each piece handed to the browser as a Blob, so a 1 GB sequence holds about 1 GB, not three copies
 * (the frames, the zip built from them, and the Blob made from that: roadmap R5).
 */
import { Zip, ZipPassThrough } from 'fflate'

/** The most a zip holds in memory before recording stops by itself. */
export const MAX_ZIP_BYTES = 1024 * 1024 * 1024

type DirHandle = {
  getFileHandle(name: string, o?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }> }>
}

export interface PngSequence {
  /** Capture the canvas now, unless the previous frame is still encoding (then it's skipped). */
  addFrame(canvas: HTMLCanvasElement): void
  /** Finish: a zip Blob, or null when frames went into a folder. */
  stop(): Promise<Blob | null>
  readonly frames: number
  readonly skipped: number
  /** Set when recording stopped itself (memory cap, a write failed). */
  readonly error: string | null
}

const frameName = (i: number) => `frame-${String(i).padStart(5, '0')}.png`

export function createPngSequence(o: { dir?: DirHandle | null; maxBytes?: number; toBlob?: (c: HTMLCanvasElement) => Promise<Blob | null> } = {}): PngSequence {
  const toBlob = o.toBlob ?? ((c: HTMLCanvasElement) => new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')))
  const maxBytes = o.maxBytes ?? MAX_ZIP_BYTES
  const parts: Blob[] = []
  let zip: Zip | null = null
  const zipper = () =>
    (zip ??= new Zip((err, chunk) => {
      if (err) {
        error = `Stopped: ${err.message}`
        stopped = true
        return
      }
      parts.push(new Blob([chunk as Uint8Array<ArrayBuffer>]))
    }))
  let frames = 0
  let skipped = 0
  let bytes = 0
  let busy: Promise<void> | null = null
  let stopped = false
  let error: string | null = null

  const write = async (blob: Blob, name: string) => {
    if (o.dir) {
      const handle = await o.dir.getFileHandle(name, { create: true })
      const w = await handle.createWritable()
      await w.write(blob)
      await w.close()
      return
    }
    if (bytes + blob.size > maxBytes) {
      error = 'Stopped: the zip reached 1 GB. Record to a folder for longer sequences.'
      stopped = true
      return
    }
    // Read first: an entry added and never finished would leave the zip without its index.
    const data = new Uint8Array(await blob.arrayBuffer())
    const entry = new ZipPassThrough(name) // stored as is
    zipper().add(entry)
    entry.push(data, true)
    bytes += blob.size
  }

  return {
    get frames() { return frames },
    get skipped() { return skipped },
    get error() { return error },
    addFrame(canvas) {
      if (stopped) return
      if (busy) {
        skipped++
        return
      }
      const name = frameName(++frames)
      busy = toBlob(canvas)
        .then((blob) => (blob ? write(blob, name) : undefined))
        .catch((err: unknown) => {
          error = `Stopped: ${err instanceof Error ? err.message : String(err)}`
          stopped = true
        })
        .finally(() => {
          busy = null
        })
    },
    async stop() {
      stopped = true
      if (busy) await busy
      if (o.dir) return null
      zipper().end()
      return new Blob(parts, { type: 'application/zip' })
    },
  }
}
