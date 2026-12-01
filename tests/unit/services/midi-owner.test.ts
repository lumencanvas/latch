/** One LATCH tab applies MIDI mappings: the one used last (1.8.1 audit item 9). */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { MidiOwner, type OwnerChannel } from '@/services/input/midiOwner'

/** A fake BroadcastChannel bus: every channel hears the others, not itself. */
function bus() {
  const all: Array<{ onmessage: ((e: MessageEvent) => void) | null }> = []
  const make = () => {
    const ch = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage: (data: unknown) => { for (const o of all) if (o !== ch) o.onmessage?.({ data } as MessageEvent) },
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
