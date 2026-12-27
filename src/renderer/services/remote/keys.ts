/**
 * Who can take part in a phone remote. Everything between the computer and a phone goes through a
 * public relay, where anyone can listen and anyone can send, so nothing is trusted for having arrived:
 *
 * - The QR code's link carries a random secret, in the fragment, which browsers send to no server.
 *   Only someone who has the link can ask to join (`joinSeal`), and the relay addresses come from the
 *   secret too, so there's nothing to look for.
 * - Each phone and the computer then make a key of their own (ECDH, bound to the secret). What they say
 *   after that is theirs alone: another phone with the same link can't read it or speak for them.
 * - Every message is numbered under its key, and a number is taken once, so a recorded one can't be
 *   played back.
 *
 * WebCrypto only. The person at the computer still says yes to each phone (host.ts).
 */
const text = new TextEncoder()
type Bytes = Uint8Array<ArrayBuffer>

const base64url = (b: Bytes) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
function fromBase64url(s: string): Bytes {
  if (!/^[\w-]*$/.test(s)) throw new Error('not base64url')
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

/** The link format; a page that doesn't know the number says so instead of guessing. */
export const LINK_VERSION = 1

export const newSecret = (): Bytes => crypto.getRandomValues(new Uint8Array(32))
export const linkFragment = (secret: Bytes): string => `${LINK_VERSION}.${base64url(secret)}`

/** The secret in a link's fragment, or null when it isn't one of ours. */
export function readFragment(fragment: string): Bytes | null {
  const m = /^#?(\d+)\.([\w-]{43})$/.exec(fragment)
  if (!m || Number(m[1]) !== LINK_VERSION) return null
  const secret = fromBase64url(m[2])
  return secret.length === 32 ? secret : null
}

async function derive(from: Bytes, salt: Bytes, info: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(info) }, key, 256))
}
const aesKey = (raw: Bytes) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
const NO_SALT = new Uint8Array(32)

/** The relay address of the remote a secret is for: everything it says is under it. */
export async function roomOf(secret: Bytes): Promise<string> {
  return `/latch/remote/${base64url((await derive(secret, NO_SALT, 'latch remote room')).slice(0, 16))}`
}

// ── Joining: sealed with the link's secret ───────────────────────────────────────────────────────

const IV = 12

/** Seals what's said before a phone has a key of its own. Anyone with the link can read it. */
export async function joinSeal(secret: Bytes): Promise<{ seal(value: unknown): Promise<Bytes>; open(bytes: Bytes): Promise<unknown> }> {
  const key = await aesKey(await derive(secret, NO_SALT, 'latch remote join'))
  return {
    async seal(value) {
      const iv = crypto.getRandomValues(new Uint8Array(IV))
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(JSON.stringify(value))))
      const out = new Uint8Array(IV + sealed.length)
      out.set(iv)
      out.set(sealed, IV)
      return out
    },
    async open(bytes) {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, IV) }, key, bytes.slice(IV))
      return JSON.parse(new TextDecoder().decode(plain))
    },
  }
}

// ── A phone's own channel ────────────────────────────────────────────────────────────────────────

export interface Half {
  /** What the other side needs. */
  publicKey: string
  finish(theirs: string, secret: Bytes, side: 'computer' | 'phone'): Promise<Channel>
}

/** One side's half of a key exchange, made fresh for each pairing. */
export async function newHalf(): Promise<Half> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  return {
    publicKey: base64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    async finish(theirs, secret, side) {
      const publicKey = await crypto.subtle.importKey('raw', fromBase64url(theirs), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, pair.privateKey, 256))
      const [down, up] = await Promise.all(
        ['latch remote to phone', 'latch remote to computer'].map(async (info) => aesKey(await derive(shared, secret, info))))
      const [a, b] = await derive(shared, secret, 'latch remote code')
      const code = String((a * 256 + b) % 10_000).padStart(4, '0')
      return side === 'computer' ? new Channel(down, up, code) : new Channel(up, down, code)
    },
  }
}

const COUNT = 8

/** Seals and opens one pairing's messages: each numbered, each number taken once and in order. */
export class Channel {
  private sent = 0
  private seen = 0

  constructor(
    private readonly out: CryptoKey,
    private readonly into: CryptoKey,
    /** Four digits both ends work out: the same on the phone and the computer when they're each other's. */
    readonly code: string,
  ) {}

  /** The number is the nonce: a key has one sender, which never uses one twice. */
  private static iv(n: number): Bytes {
    const iv = new Uint8Array(IV)
    new DataView(iv.buffer).setBigUint64(IV - COUNT, BigInt(n))
    return iv
  }

  async seal(plain: Bytes): Promise<Bytes> {
    const iv = Channel.iv(++this.sent)
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.out, plain))
    const bytes = new Uint8Array(COUNT + sealed.length)
    bytes.set(iv.subarray(IV - COUNT))
    bytes.set(sealed, COUNT)
    return bytes
  }

  /** The message, or null for one that isn't theirs, was changed, or came before. */
  async open(bytes: Bytes): Promise<Bytes | null> {
    if (bytes.length <= COUNT) return null
    const n = Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(0))
    if (!Number.isSafeInteger(n) || n <= this.seen) return null
    try {
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Channel.iv(n) }, this.into, bytes.slice(COUNT)))
      if (n <= this.seen) return null // another copy got here while this one was opening
      this.seen = n
      return plain
    } catch {
      return null
    }
  }
}
