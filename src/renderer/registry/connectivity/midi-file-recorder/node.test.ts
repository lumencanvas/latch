import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { parseMidi } from 'bellowsjs'
import spec, { midiRecorderState } from '@latch/engine-ts/nodes/connectivity/midi-file-recorder'
import { TRIGGER } from '@/engine/trigger'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { setSaveFile } from '@/services/capture/recorder'
import { pendingPresses, press } from '@/engine/nodePresses'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { FakeAccess, FakePort, settle } from '../../../../../tests/helpers/fakeMidi'

// Its fetch, Web MIDI and library are mocks of its own, not the scripted network: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

vi.mock('@/services/assets', () => ({ assetStorageManager: { uploadAsset: vi.fn(async (f: File) => ({ id: 'a1', name: f.name })) } }))
import { assetStorageManager } from '@/services/assets'

let clock = 0
let access: FakeAccess
let keys: FakePort
let saved: Array<{ blob: Blob; name: string }>
let restoreSave: () => void
const frame = async (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  (await runFrames(spec, [{ controls: { filename: 'take', bpm: 120, ...controls }, inputs }], 'rec')).at(-1)!
const events = async (blob: Blob) => parseMidi(await blob.arrayBuffer()).tracks[0].filter((e) => e.type !== 'tempo' && e.type !== 'trackName').map((e) => [e.tick, e.type, 'data' in e && 'note' in e.data ? e.data.note : ''])

beforeEach(() => {
  setActivePinia(createPinia()) // the buttons ask whether the flow plays
  resetNodeState()
  clock = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  access = new FakeAccess()
  keys = access.plug(new FakePort('k', 'Keys', 'input'))
  __setMidiAccessForTest(async () => access as never)
  saved = []
  restoreSave = setSaveFile((blob, name) => saved.push({ blob, name }))
})
afterEach(() => { resetNodeState(); __setMidiAccessForTest(null); restoreSave(); vi.restoreAllMocks() })

describe('midi-file-recorder', () => {
  it('records a controller between Record and Stop, and downloads the .mid', async () => {
    await frame()
    await settle()
    keys.receive([0x90, 60, 100], 1100) // before Record: not kept
    let out = await frame({}, { record: TRIGGER })
    expect(out.get('recording')).toBe(true)
    const play = (bytes: number[], t: number) => { clock = t; keys.receive(bytes, t) }
    play([0x90, 62, 100], 1000)
    play([0xb0, 1, 64], 1250)
    play([0x80, 62, 0], 1500)
    play([0x90, 64, 100], 1500) // still held at Stop
    clock = 2000
    out = await frame({}, { record: 0 })
    expect(out.get('events')).toBe(4)
    await frame({}, { stop: TRIGGER })
    await settle(); await settle()
    out = await frame()
    expect([out.get('recording'), out.get('done'), out.get('file')]).toEqual([false, TRIGGER, 'take.mid'])
    expect(saved.map((s) => s.name)).toEqual(['take.mid'])
    expect(await events(saved[0].blob)).toEqual([[0, 'noteOn', 62], [240, 'controlChange', ''], [480, 'noteOff', 62], [480, 'noteOn', 64], [960, 'noteOff', 64], [960, 'endOfTrack', '']])
  })

  it('records wired notes through Gate, and can add the take to the assets instead', async () => {
    const c = { source: 'wired', autoDownload: false, toAssets: true }
    press('rec', 'record')
    await frame(c, { note: 67, gate: true, velocity: 0.5 })
    clock += 250
    await frame(c, { note: 69, gate: true, velocity: 0.5 }) // a new note while held: the old one ends
    clock += 250
    await frame(c, { note: 69, gate: false })
    press('rec', 'stop')
    await frame(c)
    await settle(); await settle()
    expect((await frame(c)).get('status')).toBe('take.mid: added to assets')
    expect(saved).toEqual([]) // no auto-download
    const file = vi.mocked(assetStorageManager.uploadAsset).mock.calls[0][0]
    expect([file.name, file.type]).toEqual(['take.mid', 'audio/midi'])
    expect(await events(file)).toEqual([[0, 'noteOn', 67], [240, 'noteOff', 67], [240, 'noteOn', 69], [480, 'noteOff', 69], [480, 'endOfTrack', '']])
    press('rec', 'save')
    expect((await frame(c)).get('status')).toBe('take.mid: saved')
    expect(saved.map((s) => s.name)).toEqual(['take.mid'])
  })

  it('saves a take in progress when the flow stops; an empty take makes no file', async () => {
    press('rec', 'save')
    expect((await frame({ source: 'wired' })).get('status')).toBe('nothing recorded yet')
    press('rec', 'record')
    await frame({ source: 'wired' })
    press('rec', 'stop')
    expect((await frame({ source: 'wired' })).get('status')).toBe('nothing played: no file made')
    press('rec', 'record')
    await frame({ source: 'wired' }, { note: 60, gate: true })
    resetNodeState()
    await settle(); await settle()
    expect(saved.map((s) => s.name)).toEqual(['take.mid'])
    expect(midiRecorderState.get('rec')).toBeUndefined()
  })

  it('stopped, Record waits for Play, Stop takes that back, and Save has nothing', async () => {
    const button = (id: string) => spec.actions![id]('rec', {})
    await button('record')
    expect(pendingPresses('rec')).toEqual(['record'])
    expect(await button('stop')).toBe('Not recording')
    expect(await button('save')).toMatch(/^Nothing to save/)
    expect(pendingPresses('rec')).toEqual([])
  })
})
