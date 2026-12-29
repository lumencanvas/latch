/** A phone remote's keys: who can read, who can speak, and that nothing can be said twice. */
import { describe, it, expect } from 'vitest'
import { joinSeal, linkFragment, newHalf, newSecret, readFragment, roomOf, type Channel } from '@/services/remote/keys'

const bytes = (s: string) => new TextEncoder().encode(s)
const said = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null)

async function pair(secret = newSecret(), theirs = secret): Promise<{ computer: Channel; phone: Channel }> {
  const [c, p] = await Promise.all([newHalf(), newHalf()])
  return {
    computer: await c.finish(p.publicKey, secret, 'computer'),
    phone: await p.finish(c.publicKey, theirs, 'phone'),
  }
}

describe('the link', () => {
  it('carries the secret and its format, and refuses anything else', () => {
    const secret = newSecret()
    expect(readFragment(`#${linkFragment(secret)}`)).toEqual(secret)
    for (const bad of ['', '#', '#2.' + linkFragment(secret).slice(2), linkFragment(secret).slice(0, -1), '#1.<script>', `${linkFragment(secret)}A`]) {
      expect(readFragment(bad), bad).toBeNull()
    }
  })

  it('gives each secret its own room, which says nothing about it', async () => {
    const secret = newSecret()
    const room = await roomOf(secret)
    expect(room).toMatch(/^\/latch\/remote\/[\w-]{22}$/)
    expect(await roomOf(secret)).toBe(room)
    expect(await roomOf(newSecret())).not.toBe(room)
    expect(linkFragment(secret)).not.toContain(room.split('/').pop())
  })

  it('is needed to ask to join', async () => {
    const secret = newSecret()
    const asked = await (await joinSeal(secret)).seal({ name: 'phone' })
    expect(await (await joinSeal(secret)).open(asked)).toEqual({ name: 'phone' })
    await expect((await joinSeal(newSecret())).open(asked)).rejects.toThrow()
  })
})

describe("a phone's channel", () => {
  it('carries what each side says to the other', async () => {
    const { computer, phone } = await pair()
    expect(said(await phone.open(await computer.seal(bytes('to phone'))))).toBe('to phone')
    expect(said(await computer.open(await phone.seal(bytes('to computer'))))).toBe('to computer')
  })

  it("isn't readable, or speakable, by another phone with the same link", async () => {
    const secret = newSecret()
    const a = await pair(secret)
    const b = await pair(secret)
    expect(await b.phone.open(await a.computer.seal(bytes('for a')))).toBeNull()
    expect(await a.computer.open(await b.phone.seal(bytes('as a')))).toBeNull()
  })

  it("isn't made without the link's secret, even by one who saw both public keys", async () => {
    const { computer, phone } = await pair(newSecret(), newSecret())
    expect(await phone.open(await computer.seal(bytes('hello')))).toBeNull()
  })

  it('takes a message once, whole, and from the other side only', async () => {
    const { computer, phone } = await pair()
    const one = await phone.seal(bytes('press'))
    const two = await phone.seal(bytes('let go'))
    const changed = two.slice()
    changed[changed.length - 1] ^= 1
    expect(said(await computer.open(one))).toBe('press')
    expect(await computer.open(one)).toBeNull() // recorded and played back
    expect(await computer.open(changed)).toBeNull()
    expect(said(await computer.open(two))).toBe('let go')
    expect(await computer.open(await computer.seal(bytes('its own')))).toBeNull() // reflected
    expect(await computer.open(new Uint8Array(3))).toBeNull()
  })

  it('never seals two messages alike', async () => {
    const { phone } = await pair()
    expect(await phone.seal(bytes('same'))).not.toEqual(await phone.seal(bytes('same')))
  })
})
