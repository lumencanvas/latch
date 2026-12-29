import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/connectivity/midi-input'
import { TRIGGER } from '@/engine/trigger'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { FakeAccess, FakePort, settle } from '../../../../../tests/helpers/fakeMidi'

// Its Web MIDI / Web Serial is a mock of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()


let access: FakeAccess
let keys: FakePort
let pads: FakePort
const frame = async (controls: Record<string, unknown> = {}, id = 'mi') => (await runFrames(spec, [{ controls }], id)).at(-1)!

beforeEach(() => {
  resetNodeState()
  access = new FakeAccess()
  keys = access.plug(new FakePort('k', 'Keys', 'input'))
  pads = access.plug(new FakePort('p', 'Pads', 'input'))
  __setMidiAccessForTest(async () => access as never)
})
afterEach(() => { resetNodeState(); __setMidiAccessForTest(null) })

describe('midi-input', () => {
  it('gives notes, a hit per note, and knobs, from every controller by default', async () => {
    await frame()
    await settle()
    keys.receive([0x90, 60, 127])
    let out = await frame()
    expect([out.get('note'), out.get('velocity'), out.get('noteOn'), out.get('hit'), out.get('connected')]).toEqual([60, 1, true, TRIGGER, true])
    out = await frame()
    expect(out.get('hit')).toBe(0) // once per note
    pads.receive([0x90, 36, 64])
    pads.receive([0xb0, 74, 127])
    out = await frame()
    expect([out.get('note'), out.get('hit'), out.get('cc'), out.get('ccValue')]).toEqual([36, TRIGGER, 74, 1])
    keys.receive([0x80, 60, 0])
    pads.receive([0x90, 36, 0])
    out = await frame()
    expect([out.get('noteOn'), out.get('velocity')]).toEqual([false, 0])
  })

  it('listens to one device and channel when chosen, and reads bend, program and aftertouch', async () => {
    const c = { device: 'Keys', channel: 1, messages: 'all' }
    await frame(c)
    await settle()
    pads.receive([0x91, 40, 100]) // another device
    keys.receive([0x90, 41, 100]) // another channel
    keys.receive([0xe1, 0x7f, 0x7f])
    keys.receive([0xc1, 12])
    keys.receive([0xd1, 127])
    keys.receive([0x91, 50, 100])
    keys.receive([0x91, 45, 100])
    const out = await frame(c)
    expect([out.get('note'), out.get('bend'), out.get('program'), out.get('pressure'), out.get('held'), out.get('channel')]).toEqual([45, 1, 12, 1, [45, 50], 1])
    expect(out.get('message')).toEqual({ type: 'noteon', channel: 1, note: 45, velocity: 100 })
  })

  it('keeps counting notes right after Stop and Play', async () => {
    await frame()
    await settle()
    keys.receive([0x90, 60, 100])
    await frame()
    resetNodeState() // Stop
    await frame() // Play
    await settle()
    keys.receive([0x90, 62, 100])
    expect((await frame()).get('hit')).toBe(TRIGGER)
  })

  it('stops listening when turned off or deleted', async () => {
    await frame()
    await settle()
    await frame({ enabled: false })
    keys.receive([0x90, 60, 100])
    expect((await frame({ enabled: false })).get('noteOn')).toBe(false)
  })
})
