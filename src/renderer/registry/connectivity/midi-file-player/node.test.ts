import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { writeMidi, type MidiFileEvent } from 'bellowsjs'
import spec, { __clearSongCacheForTest } from '@latch/engine-ts/nodes/connectivity/midi-file-player'
import { TRIGGER } from '@/engine/trigger'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { FakeAccess, FakePort, settle } from '../../../../../tests/helpers/fakeMidi'

// Its fetch, Web MIDI and library are mocks of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

// 120 BPM; C4 on channel 1 (track 1), E4 on channel 10 (track 2), each a half beat long.
const file = writeMidi([
  [{ tick: 0, type: 'tempo', data: { usPerQuarter: 500_000 } }],
  [{ tick: 0, type: 'trackName', data: { text: 'Keys' } }, { tick: 0, type: 'noteOn', channel: 0, data: { note: 60, velocity: 127 } }, { tick: 240, type: 'noteOff', channel: 0, data: { note: 60, velocity: 0 } }],
  [{ tick: 480, type: 'noteOn', channel: 9, data: { note: 64, velocity: 64 } }, { tick: 720, type: 'noteOff', channel: 9, data: { note: 64, velocity: 0 } }],
] as MidiFileEvent[][], 480)

let clock = 0
let access: FakeAccess
let synth: FakePort
const URL_ = 'https://example.test/song.mid'
const frame = async (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  (await runFrames(spec, [{ controls: { url: URL_, loop: false, ...controls }, inputs }], 'mfp')).at(-1)!
const load = async (controls: Record<string, unknown> = {}) => { await frame(controls); await settle(); await settle() }

beforeEach(() => {
  resetNodeState()
  __clearSongCacheForTest()
  clock = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === URL_ ? new Response(file) : new Response('nope', { status: 404 }))))
  access = new FakeAccess()
  synth = access.plug(new FakePort('s', 'Synth', 'output'))
  __setMidiAccessForTest(async () => access as never)
})
afterEach(() => { resetNodeState(); __setMidiAccessForTest(null); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('midi-file-player', () => {
  it('plays the file in time: notes, hits, held notes, then Ended', async () => {
    await load()
    let out = await frame()
    expect([out.get('playing'), out.get('note'), out.get('velocity'), out.get('hit')]).toEqual([true, 60, 1, TRIGGER])
    expect(out.get('held')).toEqual([60])
    expect(out.get('tracks')).toEqual(['', 'Keys', ''])
    expect(out.get('bpm')).toBe(120)
    clock += 300
    out = await frame()
    expect([out.get('velocity'), out.get('hit'), out.get('held')]).toEqual([0, 0, []])
    clock += 250 // 550 ms: E4 at 500
    out = await frame()
    expect([out.get('note'), out.get('hit')]).toEqual([64, TRIGGER])
    expect(out.get('beat')).toBeCloseTo(1.1)
    clock += 500
    out = await frame()
    expect([out.get('ended'), out.get('playing')]).toEqual([TRIGGER, false])
  })

  it('picks a track or channel, and a BPM', async () => {
    await load({ track: 3 })
    let out = await frame({ track: 3 })
    expect(out.get('hit')).toBe(0) // track 3 (E4) hasn't started
    expect([out.get('held'), out.get('noteOn')]).toEqual([[], false]) // C4 is sounding, on track 2
    clock += 550
    out = await frame({ track: 3 })
    expect([out.get('note'), out.get('hit'), out.get('held'), out.get('noteOn')]).toEqual([64, TRIGGER, [64], true])
    resetNodeState()
    await load({ channel: 1, tempo: 'bpm', bpm: 60 })
    await frame({ channel: 1, tempo: 'bpm', bpm: 60 }) // starts playing
    clock += 400 // at the file's 120 BPM C4 ends at 250 ms; at 60 it's held until 500
    out = await frame({ channel: 1, tempo: 'bpm', bpm: 60 })
    expect([out.get('note'), out.get('held'), out.get('bpm')]).toEqual([60, [60], 60])
    clock += 700 // 1100 ms: E4 (at 1000) is on channel 10, filtered out
    out = await frame({ channel: 1, tempo: 'bpm', bpm: 60 })
    expect([out.get('note'), out.get('held')]).toEqual([60, []])
  })

  it('sends to a MIDI device ahead with timestamps, and releases its notes on Stop', async () => {
    const c = { output: 'midi', outDevice: 'Synth' }
    await load(c)
    await frame(c)
    expect(synth.sent.map((m) => [m.bytes, m.at])).toEqual([[[0x90, 60, 127], 1000]]) // the next 120 ms: just C4 on
    clock += 300
    await frame(c)
    expect(synth.sent.at(-1)).toEqual({ bytes: [0x80, 60, 0], at: 1250 })
    clock += 150 // 450: E4 at 500 is within 120 ms
    await frame(c)
    expect(synth.sent.at(-1)).toEqual({ bytes: [0x99, 64, 64], at: 1500 })
    resetNodeState() // Stop: E4 is queued for 1500, so its release goes after it
    expect(synth.sent.at(-1)).toEqual({ bytes: [0x89, 64, 0], at: 1501 })
  })

  it('says why a file can\'t be played', async () => {
    await frame({ url: 'https://example.test/missing.mid' })
    await settle(); await settle()
    const out = await frame({ url: 'https://example.test/missing.mid' })
    expect(String(out.get('_error'))).toMatch(/404/)
    expect(out.get('playing')).toBe(false)
  })

  it('a wired File (from Audio to MIDI) is used instead of the controls', async () => {
    const missing = 'https://example.test/missing.mid'
    await frame({ url: missing }, { file: URL_ })
    await settle(); await settle()
    const out = await frame({ url: missing }, { file: URL_ })
    expect(out.get('_error') ?? null).toBeNull()
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toEqual([URL_])
  })
})

describe('midi-file-player, review 1.8.1', () => {
  it("turning Send back on doesn't fire the notes skipped meanwhile", async () => {
    await load({ loop: true })
    await frame({ loop: true })
    clock += 3000 // two passes with no device
    await frame({ loop: true })
    await frame({ loop: true, output: 'midi', outDevice: 'Synth' })
    await settle()
    clock += 16
    await frame({ loop: true, output: 'midi', outDevice: 'Synth' })
    expect(synth.sent.every((m) => (m.at ?? 0) >= clock - 1)).toBe(true) // nothing from the past
    expect(synth.sent.length).toBeLessThanOrEqual(2)
  })

  it('releases its notes on the device when the file ends, even one the file never ends', async () => {
    const open = writeMidi([[{ tick: 0, type: 'noteOn', channel: 0, data: { note: 72, velocity: 100 } }, { tick: 480, type: 'noteOn', channel: 0, data: { note: 74, velocity: 100 } }, { tick: 960, type: 'noteOff', channel: 0, data: { note: 74, velocity: 0 } }]] as MidiFileEvent[][], 480)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(open)))
    const c = { output: 'midi', outDevice: 'Synth', url: 'https://example.test/open.mid' }
    await load(c)
    await frame(c)
    await settle()
    await frame(c)
    clock += 2000
    expect((await frame(c)).get('ended')).toBe(TRIGGER)
    expect(synth.sent.filter((m) => (m.bytes[0] & 0xf0) === 0x80).map((m) => m.bytes[1])).toContain(72) // the file never released 72
  })

  it('releases its notes on the device when the file ends', async () => {
    const c = { output: 'midi', outDevice: 'Synth' }
    await load(c)
    await frame(c)
    await settle()
    clock += 400
    await frame(c) // E4 (500) queued
    clock += 2000
    const out = await frame(c)
    expect(out.get('ended')).toBe(TRIGGER)
    const offs = synth.sent.filter((m) => (m.bytes[0] & 0xf0) === 0x80).map((m) => m.bytes[1])
    expect(offs).toContain(64)
  })
})
