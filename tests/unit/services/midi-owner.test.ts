/** One LATCH tab applies MIDI mappings: the one used last (1.8.1 audit item 9). */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { MidiOwner, type OwnerChannel } from '@/services/input/midiOwner'

/** A fake BroadcastChannel bus: every channel hears the others, not itself (after `delay` ms, as a real one does, asynchronously). */
function bus(delay = 0) {
  const all: Array<{ onmessage: ((e: MessageEvent) => void) | null }> = []
  const make = () => {
    const ch = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage: (data: unknown) => {
        const send = () => { for (const o of all) if (o !== ch) o.onmessage?.({ data } as MessageEvent) }
        if (delay) setTimeout(send, delay)
        else send()
      },
      close: () => {},
    }
    all.push(ch)
    return ch as unknown as OwnerChannel
  }
  return make
}

afterEach(() => vi.useRealTimers())

describe('MIDI mapping owner', () => {
  it('a lone tab claims them; a tab gaining focus takes them over', () => {
    vi.useFakeTimers()
    const make = bus()
    const a = new MidiOwner(make())
    a.start()
    vi.advanceTimersByTime(300)
    expect(a.mine).toBe(true)
    const b = new MidiOwner(make())
    b.start()
    vi.advanceTimersByTime(300)
    expect([a.mine, b.mine]).toEqual([true, false]) // the owner answered "who": b waits its turn
    b.claim() // b gains focus
    expect([a.mine, b.mine]).toEqual([false, true])
  })

  it('a closing owner hands them on', () => {
    vi.useFakeTimers()
    const make = bus()
    const a = new MidiOwner(make())
    const b = new MidiOwner(make())
    a.claim()
    expect(b.owner).toBe(a.id)
    a.release()
    vi.advanceTimersByTime(300)
    expect(b.mine).toBe(true)
  })

  it('with no channel (no other tabs possible) the tab owns them', () => {
    expect(new MidiOwner(null).mine).toBe(true)
  })
})

describe('MIDI mapping owner (pre-release review fixes)', () => {
  it('two tabs claiming automatically at once agree on one owner', () => {
    vi.useFakeTimers()
    const make = bus(5) // the claims cross in flight
    const a = new MidiOwner(make())
    const b = new MidiOwner(make())
    a.start(); b.start() // neither hears an owner
    vi.advanceTimersByTime(300)
    expect([a.mine, b.mine].filter(Boolean)).toHaveLength(1)
    expect(a.owner).toBe(b.owner)
  })

  it('a tab back from the back/forward cache listens again and stands down', () => {
    vi.useFakeTimers()
    const make = bus()
    const a = new MidiOwner(make())
    const b = new MidiOwner(make())
    a.claim()
    a.release() // pagehide into the cache
    b.claim()
    a.resume()
    vi.advanceTimersByTime(300)
    expect([a.mine, b.mine]).toEqual([false, true])
  })
})

