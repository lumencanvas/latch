/** The player link (roadmap decision 8′): the flow in the fragment, and storage of its own. */
import { describe, it, expect, afterEach } from 'vitest'
import { deflateSync } from 'fflate'
import { decodePayload, encodePayload, payloadHash, PayloadError, MAX_FLOW_BYTES } from '@/services/player/payload'
import { databaseName, scopeStorageToFlow, __setDatabaseNameForTest, LIBRARY_DATABASE } from '@/services/storageScope'
import { isPlayerPage } from '@/player/route'

const flow = JSON.stringify({ format: 'latch-flow', formatVersion: 2, flow: { id: 'f', name: 'Ünïcode ✓', nodes: [], edges: [] } })
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

describe('player payload', () => {
  it('round-trips a flow, with or without the #, in link-safe characters', () => {
    const p = encodePayload(flow)
    expect(p).toMatch(/^1\.[A-Za-z0-9_-]+$/)
    expect(decodePayload(p)).toBe(flow)
    expect(decodePayload(`#${p}`)).toBe(flow)
  })

  it('refuses links that are empty, from elsewhere, newer, cut off or tampered with', () => {
    const p = encodePayload(flow)
    const msg = (s: string) => { try { decodePayload(s); return 'decoded' } catch (e) { expect(e).toBeInstanceOf(PayloadError); return (e as Error).message } }
    expect(msg('')).toMatch(/no flow/)
    expect(msg('#hello')).toMatch(/isn't a LATCH player link/)
    expect(msg(`2.${p.slice(2)}`)).toMatch(/newer LATCH/)
    expect(msg(p.slice(0, p.length - 6))).toMatch(/damaged/)
    expect(msg('1.abc$def')).toMatch(/damaged/)
  })

  it("stops expanding a small link that would unpack past the limit", () => {
    const bomb = deflateSync(new Uint8Array(MAX_FLOW_BYTES + 1024), { level: 9 }) // zeros: tiny compressed
    expect(bomb.length).toBeLessThan(100_000)
    expect(() => decodePayload(`1.${b64url(bomb)}`)).toThrow(/too large/)
  })

  it('hashes the payload to name its storage', async () => {
    const h = await payloadHash(encodePayload(flow))
    expect(h).toMatch(/^[0-9a-f]{32}$/)
    expect(await payloadHash(`#${encodePayload(flow)}`)).toBe(h)
    expect(await payloadHash(encodePayload(flow + ' '))).not.toBe(h)
  })
})

describe('storage scope', () => {
  afterEach(() => __setDatabaseNameForTest(LIBRARY_DATABASE))

  it('is the library in the editor', () => {
    expect(isPlayerPage({ pathname: '/' })).toBe(false)
    expect(databaseName()).toBe('latch')
  })

  it('on the player page, refuses to open storage until scoped to the flow, then uses only its own', () => {
    expect(isPlayerPage({ pathname: '/play' })).toBe(true)
    expect(isPlayerPage({ pathname: '/play/' })).toBe(true)
    expect(isPlayerPage({ pathname: '/player' })).toBe(false)
    __setDatabaseNameForTest(null)
    expect(() => databaseName()).toThrow(/before it was scoped/)
    expect(() => scopeStorageToFlow('../latch')).toThrow()
    expect(scopeStorageToFlow('0123456789abcdef0123456789abcdef')).toBe('latch-play-0123456789abcdef0123456789abcdef')
    expect(databaseName()).toBe('latch-play-0123456789abcdef0123456789abcdef')
  })
})
