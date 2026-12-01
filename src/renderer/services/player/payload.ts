/**
 * The player link's payload (roadmap decision 8′a): a flow, compressed, in the URL fragment as
 * `1.<base64url of DEFLATE>`. The fragment never reaches a server, so latch.design never hosts
 * anyone's flow; the link itself is the flow.
 *
 * Decoding treats the payload as untrusted: only the expected characters, and decompression stops
 * past MAX_FLOW_BYTES, so a small link can't expand into gigabytes.
 */
import { deflateSync, Inflate, strFromU8, strToU8 } from 'fflate'

export const PAYLOAD_VERSION = '1'
/** Longest link we make: Firefox stops at 1 MB of URL, and long links break in chat apps sooner. */
export const MAX_LINK_CHARS = 1_000_000
/** Longer than this, a link may get cut when pasted into some apps: worth saying so. */
export const LONG_LINK_CHARS = 32_000
/** Largest flow (as JSON) a payload may expand to. */
export const MAX_FLOW_BYTES = 20 * 1024 * 1024

export class PayloadError extends Error {}

function toBase64Url(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** A flow's JSON as a link payload (the part after `#`). */
export function encodePayload(json: string): string {
  return `${PAYLOAD_VERSION}.${toBase64Url(deflateSync(strToU8(json), { level: 9 }))}`
}

/** A link payload (with or without its `#`) back to the flow's JSON. Throws PayloadError. */
export function decodePayload(fragment: string): string {
  const s = fragment.startsWith('#') ? fragment.slice(1) : fragment
  if (!s) throw new PayloadError('This link has no flow in it.')
  const dot = s.indexOf('.')
  const version = dot < 0 ? '' : s.slice(0, dot)
  const body = s.slice(dot + 1)
  if (version !== PAYLOAD_VERSION) {
    throw new PayloadError(/^\d+$/.test(version)
      ? 'This link was made by a newer LATCH. Reload the page to get the latest version.'
      : "This link isn't a LATCH player link.")
  }
  if (s.length > MAX_LINK_CHARS * 2 || !/^[A-Za-z0-9_-]+$/.test(body)) {
    throw new PayloadError('This link is damaged: part of it may have been cut off when it was copied.')
  }
  let bytes: Uint8Array
  try {
    bytes = fromBase64Url(body)
  } catch {
    throw new PayloadError('This link is damaged: part of it may have been cut off when it was copied.')
  }
  const chunks: Uint8Array[] = []
  let total = 0
  let tooBig = false
  const inflate = new Inflate((chunk) => {
    total += chunk.length
    if (total > MAX_FLOW_BYTES) tooBig = true
    else chunks.push(chunk)
  })
  try {
    // In pieces, so a payload that expands too far is caught after the first piece past the limit.
    const STEP = 16 * 1024
    for (let i = 0; i < bytes.length && !tooBig; i += STEP) inflate.push(bytes.subarray(i, i + STEP), i + STEP >= bytes.length)
  } catch {
    throw new PayloadError('This link is damaged: part of it may have been cut off when it was copied.')
  }
  if (tooBig) throw new PayloadError('This flow is too large to play.')
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return strFromU8(out)
}

/** A hash of the payload (hex), which names the flow's own storage in the player. */
export async function payloadHash(fragment: string): Promise<string> {
  const s = fragment.startsWith('#') ? fragment.slice(1) : fragment
  // Browsers only offer it on secure pages: https, or localhost.
  if (typeof crypto === 'undefined' || !crypto.subtle) throw new PayloadError('The player needs a secure page: open the link over https.')
  const digest = await crypto.subtle.digest('SHA-256', strToU8(s))
  return [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
