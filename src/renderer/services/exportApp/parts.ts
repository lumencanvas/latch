/**
 * The native player an exported app is a copy of, as a release publishes it for the page: a zip for each
 * system's program and for each of its libraries (`scripts/pack-player.mjs`), so an app fetches only what
 * its flow needs. GitHub lets no page read a release's files, so the site hands them on
 * (`netlify/edge-functions/player.ts`).
 */
export type AppSystem = 'mac-arm64' | 'mac-x64' | 'win' | 'linux'

export interface PlayerPart {
  file: string
  bytes: number
  sha256: string
  /** The programs in it: a zip read here doesn't say. */
  run: string[]
}

export interface PlayerParts {
  /** LATCH's version it came with. */
  version: string
  /** The nodes it plays. */
  nodes: string[]
  /** The Macs whose player is an app Apple has notarized (since 1.22). */
  notarized?: AppSystem[]
  /** By system: `latch`, the player, and each library it has there. */
  systems: Partial<Record<AppSystem, Record<string, PlayerPart>>>
}

const AT = '/player'
const KEPT = 'latch-player'

let parts: Promise<PlayerParts> | null = null

/** What the newest release has. Asked for once, and again after it couldn't be reached. */
export function playerParts(): Promise<PlayerParts> {
  parts ??= (async () => {
    const answer = await fetch(`${AT}/latest`)
    if (!answer.ok) throw new Error(`the player isn't there (${answer.status})`)
    return (await answer.json()) as PlayerParts
  })().catch((e) => {
    parts = null
    throw e
  })
  return parts
}

async function read(answer: Response, said: (bytes: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  const reader = answer.body!.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer())
    chunks.push(value)
    said(value.length)
  }
}

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((n) => n.toString(16).padStart(2, '0')).join('')

/** One of `version`'s parts, kept in the browser for the next app. `said` hears of each piece that arrives. */
export async function fetchPart(version: string, part: PlayerPart, said: (bytes: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const url = `${AT}/v${version}/${part.file}`
  // No cache (a private window, a full disk) is only slower.
  const cache = await globalThis.caches?.open(KEPT).catch(() => undefined)
  const kept = await cache?.match(url).catch(() => undefined)
  const answer = kept ?? (await fetch(url))
  if (!answer.ok) throw new Error(`the player didn't download (${answer.status})`)
  const bytes = await read(answer, said)
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== part.sha256) {
    await cache?.delete(url).catch(() => undefined)
    throw new Error('the player arrived damaged. Try again')
  }
  if (cache && !kept) {
    await (async () => {
      for (const old of await cache.keys()) if (!old.url.includes(`${AT}/v${version}/`)) await cache.delete(old)
      await cache.put(url, new Response(bytes))
    })().catch(() => undefined)
  }
  return bytes
}
