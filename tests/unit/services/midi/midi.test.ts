import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { __setMidiAccessForTest, bendToUnit, encodeMidi, listenMidi, midiPortNames, midiSender, parseMidi, unitToBend, type MidiMessage } from '@/services/midi/midi'
import { FakeAccess, FakePort, settle } from '../../../helpers/fakeMidi'

let access: FakeAccess
beforeEach(() => {
  access = new FakeAccess()
  __setMidiAccessForTest(async () => access as never)
})
afterEach(() => __setMidiAccessForTest(null))

describe('MIDI messages', () => {
  it('parses what controllers send, and encodes it back', () => {
    const cases: Array<[number[], MidiMessage]> = [
      [[0x92, 60, 100], { type: 'noteon', channel: 2, note: 60, velocity: 100 }],
      [[0x80, 60, 64], { type: 'noteoff', channel: 0, note: 60, velocity: 64 }],
      [[0xb1, 7, 127], { type: 'cc', channel: 1, controller: 7, value: 127 }],
      [[0xc0, 5], { type: 'program', channel: 0, program: 5 }],
      [[0xd3, 90], { type: 'pressure', channel: 3, value: 90 }],
      [[0xa0, 60, 30], { type: 'polypressure', channel: 0, note: 60, value: 30 }],
      [[0xe0, 0x00, 0x40], { type: 'bend', channel: 0, value: 8192 }],
      [[0xf8], { type: 'clock' }],
      [[0xfa], { type: 'start' }],
      [[0xfc], { type: 'stop' }],
      [[0xf2, 0x10, 0x01], { type: 'songposition', beats: 144 }],
    ]
    for (const [bytes, msg] of cases) {
      expect(parseMidi(bytes)).toEqual(msg)
      expect(encodeMidi(msg)).toEqual(bytes)
    }
    expect(parseMidi([0x90, 60, 0])).toEqual({ type: 'noteoff', channel: 0, note: 60, velocity: 0 }) // note on, velocity 0
    expect(encodeMidi({ type: 'noteon', channel: 20, note: 300, velocity: -5 })).toEqual([0x9f, 127, 0]) // clamped
  })

  it('maps pitch bend to −1…1 with 0 in the middle', () => {
    expect([bendToUnit(0), bendToUnit(8192), bendToUnit(16383)]).toEqual([-1, 0, 1])
    expect([unitToBend(-1), unitToBend(0), unitToBend(1), unitToBend(9)]).toEqual([0, 8192, 16383, 16383])
  })
})

describe('MIDI ports', () => {
  it('listens to one named controller or all of them, including ones plugged in later', async () => {
    const a = access.plug(new FakePort('a', 'Keys', 'input'))
    const b = access.plug(new FakePort('b', 'Pads', 'input'))
    const keys: MidiMessage[] = []
    const all: MidiMessage[] = []
    const k = listenMidi('Keys', (m) => keys.push(m))
    const l = listenMidi('', (m) => all.push(m))
    await settle()
    a.receive([0x90, 60, 100])
    b.receive([0x90, 36, 90])
    expect([keys.length, all.length]).toEqual([1, 2])
    const c = access.plug(new FakePort('c', 'Keys', 'input')) // a second one of the same model
    c.receive([0x80, 60, 0])
    expect([keys.length, all.length, k.ports, l.ports]).toEqual([2, 3, 2, 3])
    k.close()
    a.receive([0x90, 61, 100])
    expect(keys.length).toBe(2)
    l.close()
  })

  it('sends to the named output and finds it again after it is unplugged and plugged back', async () => {
    const synth = access.plug(new FakePort('s', 'Synth', 'output'))
    const out = midiSender('Synth')
    await settle()
    expect(out.send([0x90, 60, 100], 123)).toBe(true)
    expect(synth.sent).toEqual([{ bytes: [0x90, 60, 100], at: 123 }])
    access.unplug(synth)
    expect(out.send([0x80, 60, 0])).toBe(false)
    access.plug(synth)
    expect(out.send([0x80, 60, 0])).toBe(true)
    expect(out.name).toBe('Synth')
    out.close()
  })

  it("says why when MIDI isn't there or is refused, and lists port names once allowed", async () => {
    __setMidiAccessForTest(async () => { throw Object.assign(new Error('denied'), { name: 'SecurityError' }) })
    const l = listenMidi('', () => {})
    await settle()
    expect(l.error).toMatch(/^MIDI access was not allowed/)
    __setMidiAccessForTest(async () => access as never)
    access.plug(new FakePort('a', 'Keys', 'input'))
    access.plug(new FakePort('o', 'Synth', 'output'))
    expect([await midiPortNames('input'), await midiPortNames('output')]).toEqual([['Keys'], ['Synth']])
  })
})

describe('MIDI access listeners (review 1.8.1)', () => {
  it('tells listeners when the page gets access', async () => {
    const { onMidiAccess, getMidiAccess, __setMidiAccessForTest } = await import('@/services/midi/midi')
    const { FakeAccess } = await import('../../../helpers/fakeMidi')
    __setMidiAccessForTest(async () => new FakeAccess() as never)
    let heard = 0
    const off = onMidiAccess(() => { heard++ })
    await getMidiAccess()
    expect(heard).toBe(1)
    off()
    __setMidiAccessForTest(null)
  })
})
