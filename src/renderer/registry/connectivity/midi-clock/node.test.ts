import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/connectivity/midi-clock'
import { TRIGGER } from '@/engine/trigger'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { FakeAccess, FakePort, settle } from '../../../../../tests/helpers/fakeMidi'

// Its Web MIDI / Web Serial is a mock of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()


let access: FakeAccess
let daw: FakePort
let drum: FakePort
let clock = 0
const frame = async (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  (await runFrames(spec, [{ controls, inputs }], 'mc')).at(-1)!

beforeEach(() => {
  resetNodeState()
  access = new FakeAccess()
  daw = access.plug(new FakePort('d', 'DAW', 'input'))
  drum = access.plug(new FakePort('m', 'Drum machine', 'output'))
  __setMidiAccessForTest(async () => access as never)
  clock = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => { resetNodeState(); __setMidiAccessForTest(null); vi.restoreAllMocks() })

describe('midi-clock', () => {
  it('follows a DAW: tempo, start, beats and stop', async () => {
    await frame()
    await settle()
    const tick = 60_000 / (120 * 24)
    daw.receive([0xfa], 0)
    let out = await frame()
    expect([out.get('started'), out.get('beat'), out.get('playing')]).toEqual([TRIGGER, TRIGGER, true])
    for (let i = 0; i < 24; i++) daw.receive([0xf8], i * tick)
    out = await frame()
    expect([out.get('beat'), out.get('beatNum'), Math.round(out.get('bpm') as number)]).toEqual([TRIGGER, 1, 120])
    daw.receive([0xfc], 25 * tick)
    out = await frame()
    expect([out.get('stopped'), out.get('playing')]).toEqual([TRIGGER, false])
  })

  it('sends clock to a device, timed ahead, and Stop when the flow stops', async () => {
    const c = { mode: 'send', outDevice: 'Drum machine', bpm: 120 }
    let out = await frame(c)
    expect(out.get('playing')).toBe(false) // waits for the port
    await settle()
    out = await frame(c)
    expect([out.get('started'), out.get('beat'), out.get('playing')]).toEqual([TRIGGER, TRIGGER, true])
    expect(drum.sent[0].bytes).toEqual([0xfa])
    const ticks = drum.sent.filter((s) => s.bytes[0] === 0xf8)
    expect(ticks[0].at).toBe(clock)
    expect(ticks[1].at! - ticks[0].at!).toBeCloseTo(20.833, 2)
    for (let t = 0; t < 32; t++) { clock += 16; out = await frame(c) } // ~half a second of frames
    expect(out.get('beatNum')).toBe(1)
    const all = drum.sent.filter((x) => x.bytes[0] === 0xf8).map((x) => x.at!)
    expect(all.every((t, i) => i === 0 || Math.abs(t - all[i - 1] - 60_000 / 2880) < 0.01)).toBe(true) // evenly spaced
    resetNodeState() // Stop
    expect(drum.sent.at(-1)!.bytes).toEqual([0xfc])
  })

  it('Start while running drops the queued ticks where the port can, else starts after them', async () => {
    const c = { mode: 'send', outDevice: 'Drum machine', bpm: 120 }
    await frame(c)
    await settle()
    await frame(c)
    const lastQueued = Math.max(...drum.sent.filter((s) => s.bytes[0] === 0xf8).map((s) => s.at!))
    clock += 16
    await frame(c, { start: TRIGGER })
    const starts = drum.sent.filter((s) => s.bytes[0] === 0xfa)
    expect(starts.at(-1)!.at).toBe(lastQueued) // Chrome: no clear(), so Start waits for the queue
    await frame(c, { start: 0 })

    // A port with clear(): it is cleared and Start goes now.
    const cleared = vi.fn()
    ;(drum as unknown as { clear: () => void }).clear = cleared
    clock += 16
    await frame(c, { start: TRIGGER })
    expect(cleared).toHaveBeenCalled()
    expect(drum.sent.filter((s) => s.bytes[0] === 0xfa).at(-1)!.at).toBeUndefined()
  })
})
