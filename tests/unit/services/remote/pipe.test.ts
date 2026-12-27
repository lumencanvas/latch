/** Pipe: over a relay that loses, repeats and shuffles, each change that matters lands once and in order. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { newHalf, newSecret, type Channel } from '@/services/remote/keys'
import { Pipe } from '@/services/remote/pipe'

const pipes: Pipe[] = []
afterEach(() => { for (const p of pipes.splice(0)) p.close() })

/** Two ends; `way` decides what happens to each message: the delays of the copies that arrive. */
async function connect(way: () => number[] = () => [0]) {
  const secret = newSecret()
  const [c, p] = await Promise.all([newHalf(), newHalf()])
  const channels: Channel[] = [await c.finish(p.publicKey, secret, 'computer'), await p.finish(c.publicKey, secret, 'phone')]
  const got: unknown[][] = [[], []]
  let messages = 0
  const ends: Pipe[] = channels.map((channel, i) => new Pipe({
    channel,
    again: 40,
    send: (bytes) => {
      messages++
      for (const ms of way()) setTimeout(() => void ends[1 - i].receive(bytes), ms)
    },
    take: (v) => got[i].push(v),
  }))
  pipes.push(...ends)
  return { computer: ends[0], phone: ends[1], atComputer: got[0], atPhone: got[1], messages: () => messages }
}
const settle = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 10 })

describe('Pipe', () => {
  it('carries changes both ways, together where it can', async () => {
    const t = await connect()
    for (let i = 0; i < 20; i++) t.phone.put(`k${i}`, i)
    t.computer.put(null, 'hello')
    await settle(() => {
      expect(t.atComputer).toEqual(Array.from({ length: 20 }, (_, i) => i))
      expect(t.atPhone).toEqual(['hello'])
    })
    expect(t.messages()).toBeLessThan(8)
  })

  it('sends where a fader is, not everywhere it has been', async () => {
    const t = await connect()
    for (let i = 0; i <= 1000; i++) t.phone.put('fader', i)
    await settle(() => expect(t.atComputer.at(-1)).toBe(1000))
    expect(t.atComputer.length).toBeLessThan(5)
  })

  it('loses no press, over a relay that drops a third, repeats some and shuffles', async () => {
    let seed = 7
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const t = await connect(() => {
      if (random() < 0.33) return []
      return random() < 0.2 ? [random() * 30, random() * 30] : [random() * 30]
    })
    const presses = Array.from({ length: 60 }, (_, i) => i)
    for (const i of presses) {
      t.phone.put(null, { press: i })
      t.phone.put('fader', { fader: i })
      t.computer.put('live', { live: i })
      if (i % 5 === 0) await new Promise((r) => setTimeout(r, 5))
    }
    await settle(() => {
      expect(t.atComputer.filter((v) => 'press' in (v as object))).toEqual(presses.map((press) => ({ press })))
      expect(t.atComputer.filter((v) => 'fader' in (v as object)).at(-1)).toEqual({ fader: 59 })
      expect(t.atPhone.at(-1)).toEqual({ live: 59 })
    })
    const faders = t.atComputer.flatMap((v) => ('fader' in (v as object) ? [(v as { fader: number }).fader] : []))
    expect(faders).toEqual([...faders].sort((a, b) => a - b)) // never back to an older place
  })

  it('splits more than one message holds, and says when a change is too large for any', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = await connect()
    const tiles = Array.from({ length: 12 }, (_, i) => String(i).repeat(20_000 / String(i).length))
    tiles.forEach((tile, i) => t.computer.put(`tile${i}`, tile))
    t.computer.put('huge', 'x'.repeat(70_000))
    t.computer.put(null, 'end')
    await settle(() => expect(t.atPhone).toEqual([...tiles, 'end']))
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('goes quiet once everything has arrived, and knows when the other side was last heard', async () => {
    const t = await connect()
    t.phone.put(null, 1)
    await settle(() => expect(t.atComputer).toEqual([1]))
    await new Promise((r) => setTimeout(r, 150))
    const before = t.messages()
    await new Promise((r) => setTimeout(r, 200))
    expect(t.messages()).toBe(before)
    const heard = t.computer.heardAt
    t.phone.beat()
    await settle(() => expect(t.computer.heardAt).toBeGreaterThan(heard))
    expect(t.atComputer).toEqual([1])
  })
})
