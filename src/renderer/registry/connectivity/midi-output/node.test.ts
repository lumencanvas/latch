import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/connectivity/midi-output'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { FakeAccess, FakePort, settle } from '../../../../../tests/helpers/fakeMidi'

// Its Web MIDI / Web Serial is a mock of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()


let access: FakeAccess
let synth: FakePort
const frame = (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) => runFrames(spec, [{ inputs, controls }], 'mo')
const bytes = () => synth.sent.map((s) => s.bytes)

beforeEach(async () => {
  resetNodeState()
  access = new FakeAccess()
  access.plug(new FakePort('x', 'Other', 'output'))
  synth = access.plug(new FakePort('s', 'Synth', 'output'))
  __setMidiAccessForTest(async () => access as never)
})
afterEach(() => { resetNodeState(); __setMidiAccessForTest(null); vi.unstubAllGlobals() })

const ready = async (controls: Record<string, unknown> = {}) => {
  const out = await frame({}, { device: 'Synth', ...controls })
  await settle()
  return out
}

describe('midi-output', () => {
  it('plays a note on Send and lets the browser end it after Length, so Stop never leaves it hanging', async () => {
    await ready({ channel: 2, length: 250 })
    const before = performance.now()
    await frame({ note: 64, velocity: 1, trigger: 1 }, { device: 'Synth', channel: 2, length: 250 })
    expect(bytes()).toEqual([[0x92, 64, 127], [0x82, 64, 0]])
    expect(synth.sent[1].at! - before).toBeGreaterThanOrEqual(249)
    await frame({ note: 64, velocity: 1, trigger: 1 }, { device: 'Synth', channel: 2 })
    expect(synth.sent).toHaveLength(2) // held trigger: one note per press
  })

  it('clamps to what MIDI can carry and ignores an unwired note', async () => {
    await ready()
    await frame({ trigger: 1 }, { device: 'Synth' })
    expect(synth.sent).toHaveLength(0)
    await frame({ trigger: 0 }, { device: 'Synth' })
    await frame({ note: 300, velocity: 5, trigger: 1 }, { device: 'Synth', channel: 99 })
    expect(bytes()[0]).toEqual([0x9f, 127, 127])
  })

  it('holds a note while Gate is on, and lets it go on Stop', async () => {
    await ready()
    await frame({ note: 60, gate: true }, { device: 'Synth' })
    await frame({ note: 62, gate: true }, { device: 'Synth' }) // legato: the new note replaces it
    expect(bytes()).toEqual([[0x90, 60, 102], [0x80, 60, 0], [0x90, 62, 102]])
    resetNodeState() // Stop
    expect(bytes().at(-1)).toEqual([0x80, 62, 0])
  })

  it('releases a held note where it was played when Channel or Send changes', async () => {
    await ready()
    await frame({ note: 60, gate: true }, { device: 'Synth', channel: 0 })
    await frame({ note: 60, gate: true }, { device: 'Synth', channel: 3 })
    expect(bytes().slice(0, 2)).toEqual([[0x90, 60, 102], [0x80, 60, 0]]) // off on channel 0, where it was played
    await frame({ note: 60, gate: true, value: 0.5 }, { device: 'Synth', channel: 3, messages: 'cc' })
    expect(bytes().at(-2)).toEqual([0x83, 60, 0])
  })

  it('sends CC, pitch bend, aftertouch and program changes when they change', async () => {
    await ready({ messages: 'cc', controller: 74 })
    for (const value of [0.5, 0.5, 1]) await frame({ value }, { device: 'Synth', messages: 'cc', controller: 74 })
    await frame({ bend: -1 }, { device: 'Synth', messages: 'bend' })
    await frame({ value: 1 }, { device: 'Synth', messages: 'pressure' })
    await frame({ program: 5 }, { device: 'Synth', messages: 'program' })
    await frame({ program: 5, trigger: 1 }, { device: 'Synth', messages: 'program' }) // Send repeats it
    expect(bytes()).toEqual([[0xb0, 74, 64], [0xb0, 74, 127], [0xe0, 0, 0], [0xd0, 127], [0xc0, 5], [0xc0, 5]])
  })

  it('reports unsupported (Safari) instead of silently doing nothing', async () => {
    __setMidiAccessForTest(null)
    vi.stubGlobal('navigator', { ...navigator, requestMIDIAccess: undefined })
    const out = (await frame({})).at(-1)!
    expect(String(out.get('_error'))).toMatch(/Web MIDI/)
  })
})
