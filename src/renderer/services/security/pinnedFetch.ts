/**
 * Runtime code LATCH downloads instead of bundling (WASM runtimes and their loaders from jsDelivr),
 * pinned by SHA-256 and size (decision 30: pinned, not self-hosted). A file is checked before
 * anything runs it and kept in Cache Storage only once it matches, so a changed CDN file, a
 * poisoned cache, a cut-off download or a captive portal's page is never run or kept. Callers get
 * the bytes, or a blob: URL to hand a loader that wants a URL.
 *
 * The desktop app comes with these files (scripts/pinnedFiles.ts puts them beside its page), so it
 * reads its own, checked the same way, and downloads only one it doesn't have.
 *
 * No DOM or store imports: the AI and Kokoro workers use it too.
 */

/** One file: where it comes from and what it must be. */
export interface Pin {
  url: string
  /** SHA-256 of the file, base64 (as jsDelivr and SRI write it). */
  sha256: string
  size: number
  /** Content type for the blob: URL (`text/javascript`, `application/wasm`). */
  type: string
}

export interface PinnedFetchOptions {
  /** Cache Storage bucket; one per runtime and version keeps upgrades tidy. Default `latch-runtime`. */
  cache?: string
  /** Download progress, 0–1, against the pinned size. */
  progress?: (fraction: number) => void
  /** What it is, for the error ("MediaPipe's vision runtime"). */
  what?: string
}

/** A download that isn't the pinned file. Nothing of it ran or was kept. */
export class PinMismatchError extends Error {
  constructor(what: string) {
    super(`${what}'s download was incomplete or not the expected file, so it was not run: check the connection and try again`)
    this.name = 'PinMismatchError'
  }
}

export async function sha256Base64(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  let bin = ''
  for (const b of digest) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** Is this exactly the pinned file? */
export async function matchesPin(bytes: Uint8Array<ArrayBuffer>, pin: Pick<Pin, 'sha256' | 'size'>): Promise<boolean> {
  return bytes.length === pin.size && (await sha256Base64(bytes)) === pin.sha256
}

/** Where the desktop app keeps a pinned file, from its page's root: by what it is, whatever its URL. */
export function besideThePage(pin: Pick<Pin, 'sha256'>): string {
  return `pinned/${pin.sha256.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
}

/** The copy the desktop app came with (its page is `app://latch`; workers share the origin), if it's good. */
async function ownCopy(pin: Pin, bucket: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!globalThis.origin?.startsWith('app://')) return null
  const res = await fetch(`${globalThis.origin}/${besideThePage(pin)}`).catch(() => null)
  const bytes = res?.ok ? new Uint8Array(await res.arrayBuffer()) : null
  if (!bytes || !(await matchesPin(bytes, pin))) return null
  // One downloaded by a version that didn't come with it is only taking up room.
  if (typeof caches !== 'undefined' && (await caches.has(bucket).catch(() => false))) void (await openCache(bucket))?.delete(pin.url).catch(() => false)
  return bytes
}

const openCache = (name: string) => (typeof caches !== 'undefined' ? caches.open(name).catch(() => null) : Promise.resolve(null))
const nameOf = (pin: Pin) => pin.url.slice(pin.url.lastIndexOf('/') + 1)

async function download(pin: Pin, opts: PinnedFetchOptions): Promise<Uint8Array<ArrayBuffer>> {
  const what = opts.what ?? nameOf(pin)
  const bucket = opts.cache ?? 'latch-runtime'
  const own = await ownCopy(pin, bucket)
  if (own) {
    opts.progress?.(1)
    return own
  }
  const cache = await openCache(bucket)
  const hit = (await cache?.match(pin.url).catch(() => undefined)) ?? null
  if (hit) {
    // A copy that can't be read (its storage gone bad) is a bad copy too, not a dead end.
    const bytes = await hit.arrayBuffer().then((b) => new Uint8Array(b), () => null)
    if (bytes && (await matchesPin(bytes, pin))) {
      opts.progress?.(1)
      return bytes
    }
    await cache?.delete(pin.url).catch(() => false) // a bad copy: fetch it again
  }
  const net = await fetch(pin.url)
  if (!net.ok || !net.body) throw new Error(`couldn't download ${what} (${net.status})`)
  // Progress against the pinned size: Content-Length is the compressed size when the CDN compresses.
  const reader = net.body.getReader()
  const chunks: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    got += value.length
    if (got > pin.size) {
      void reader.cancel()
      throw new PinMismatchError(what)
    }
    chunks.push(value)
    opts.progress?.(Math.min(1, got / pin.size))
  }
  const bytes = new Uint8Array(got)
  let at = 0
  for (const c of chunks) { bytes.set(c, at); at += c.length }
  if (!(await matchesPin(bytes, pin))) throw new PinMismatchError(what)
  await cache?.put(pin.url, new Response(bytes, { headers: { 'content-type': pin.type } })).catch(() => {})
  return bytes
}

/** Downloads in flight, per URL in this realm, so two callers share one (and nothing holds the bytes after). */
const inflight = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()

/** The pinned file's bytes (from Cache Storage when a good copy is there). Rejects on a mismatch. */
export function fetchPinned(pin: Pin, opts: PinnedFetchOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  let p = inflight.get(pin.url)
  if (!p) {
    const started = download(pin, opts)
    p = started
    inflight.set(pin.url, started)
    const done = () => { if (inflight.get(pin.url) === started) inflight.delete(pin.url) }
    started.then(done, done)
  } else if (opts.progress) {
    void p.then(() => opts.progress?.(1), () => {})
  }
  return p
}

const blobUrls = new Map<string, Promise<string>>()

/**
 * The pinned file as a blob: URL of its type, made once per realm and never revoked (a runtime may
 * load it again: ONNX Runtime's threads import their script from the same URL).
 */
export function pinnedBlobUrl(pin: Pin, opts: PinnedFetchOptions = {}): Promise<string> {
  let p = blobUrls.get(pin.url)
  if (!p) {
    p = fetchPinned(pin, opts).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: pin.type })))
    blobUrls.set(pin.url, p)
    p.catch(() => blobUrls.delete(pin.url))
  }
  return p
}

/** Tests: forget downloads and blob URLs made so far. */
export function __resetPinnedForTest(): void {
  inflight.clear()
  blobUrls.clear()
}
