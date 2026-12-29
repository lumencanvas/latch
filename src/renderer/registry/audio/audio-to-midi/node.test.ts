import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ a2m: vi.fn(), upload: vi.fn(), save: vi.fn() }))
vi.mock('@/services/ai/AIInference', () => ({ aiInference: { audioToMidi: h.a2m } }))
vi.mock('@/services/assets/AssetStorage', () => ({ assetStorageManager: { getAssetUrl: async () => 'blob:rec', uploadAsset: h.upload } }))
vi.mock('@/services/capture/recorder', () => ({ fileNameFor: (t: string, ext: string) => `${t}.${ext}`, saveFile: h.save }))

import spec, { audioToMidiStates } from '@latch/engine-ts/nodes/audio/audio-to-midi'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
  resetNodeState()
  h.a2m.mockReset()
  h.upload.mockReset()
  h.save.mockReset()
  h.upload.mockResolvedValue({ id: 'asset_mid' })
  h.a2m.mockImplementation(async (_mono: Float32Array, _o: unknown, onProgress?: (p: number) => void) => {
    onProgress?.(45)
    return {
      notes: [{ t: 0, dur: 0.5, m: 60, v: 0.8 }, { t: 0.5, dur: 0.5, m: 64, v: 0.7 }],
      drums: [{ t: 0, dur: 0.1, m: 36, v: 1, drum: 'kick' }],
      bpm: 119.96,
      midi: new Uint8Array([77, 84, 104, 100]),
    }
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ArrayBuffer(8))))
  vi.stubGlobal('OfflineAudioContext', class {
    constructor(public ch: number, public len: number, public rate: number) {}
    async decodeAudioData() {
      // Stereo at the context's rate: L = 1, R = 0 → mono 0.5.
      return { duration: 1, length: 22050, numberOfChannels: 2, getChannelData: (c: number) => new Float32Array(22050).fill(c === 0 ? 1 : 0) }
    }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('Audio to MIDI', () => {
  it('hears a recording as notes, drum hits, a tempo and a .mid in your files', async () => {
    const controls = { file: 'asset_rec', listen: 'both', detail: 'tight', tempo: 0 }
    await runNode(spec, { nodeId: 'a1', inputs: { convert: true }, controls })
    await settle()
    const [mono, opts] = h.a2m.mock.calls[0]
    expect(mono.length).toBe(22050)
    expect(mono[0]).toBeCloseTo(0.5) // channels averaged
    expect(opts).toEqual({ detail: 'tight', melody: true, drums: true, tempo: 0 })
    const out = await runNode(spec, { nodeId: 'a1', inputs: {}, controls })
    expect(out.get('notes')).toEqual([{ time: 0, duration: 0.5, note: 60, velocity: 0.8 }, { time: 0.5, duration: 0.5, note: 64, velocity: 0.7 }])
    expect(out.get('drums')).toEqual([{ time: 0, duration: 0.1, note: 36, velocity: 1, drum: 'kick' }])
    expect(out.get('bpm')).toBe(120)
    expect(out.get('file')).toBe('asset_mid')
    expect(out.get('done')).toBe(true)
    const uploaded = h.upload.mock.calls[0][0] as File
    expect([uploaded.name, uploaded.type]).toEqual(['audio-to-midi.mid', 'audio/midi'])
    expect(out.get('status')).toMatch(/2 notes and 1 drum hits at 120 BPM: audio-to-midi.mid added to your files/)
    expect(h.save).not.toHaveBeenCalled()
  })

  it('Listen for and Tempo reach the model; Save downloads the last file', async () => {
    const controls = { url: 'https://x.test/hum.wav', listen: 'notes', tempo: 90, toAssets: false, name: 'hum' }
    let out = await runNode(spec, { nodeId: 'a2', inputs: { save: true }, controls })
    expect(out.get('status')).toMatch(/Convert something first/)
    await runNode(spec, { nodeId: 'a2', inputs: { convert: true }, controls })
    await settle()
    expect(h.a2m.mock.calls[0][1]).toEqual({ detail: 'normal', melody: true, drums: false, tempo: 90 })
    out = await runNode(spec, { nodeId: 'a2', inputs: {}, controls })
    expect(h.upload).not.toHaveBeenCalled()
    expect(out.get('file')).toBe('')
    expect(out.get('status')).toMatch(/press Save/)
    await runNode(spec, { nodeId: 'a2', inputs: { save: true }, controls })
    expect(h.save.mock.calls[0][1]).toBe('hum.mid')
    audioToMidiStates.delete('a2')
  })

  it('says why it couldn\'t', async () => {
    let out = await runNode(spec, { nodeId: 'a3', inputs: { convert: true }, controls: {} })
    expect(out.get('status')).toMatch(/Choose a recording/)
    h.a2m.mockRejectedValueOnce(new Error("Basic Pitch didn't download (404)"))
    await runNode(spec, { nodeId: 'a4', inputs: { convert: true }, controls: { file: 'asset_rec' } })
    await settle()
    out = await runNode(spec, { nodeId: 'a4', inputs: {}, controls: {} })
    expect(out.get('status')).toMatch(/Couldn't convert it: Basic Pitch didn't download/)
  })

  it('stopped while adding to your files: no download, and no File afterwards', async () => {
    let finish!: (a: { id: string }) => void
    h.upload.mockImplementationOnce(() => new Promise((r) => (finish = r)))
    const controls = { file: 'asset_rec', autoDownload: true }
    await runNode(spec, { nodeId: 'a5', inputs: { convert: true }, controls })
    await settle()
    audioToMidiStates.delete('a5') // Stop
    finish({ id: 'asset_late' })
    await settle()
    expect(h.save).not.toHaveBeenCalled()
  })
})

describe('Audio to MIDI sources', () => {
  it('an empty wired URL leaves the typed one, not the file picked underneath', async () => {
    const controls = { file: 'asset_rec', url: 'https://x.test/typed.wav', listen: 'both', detail: 'tight', tempo: 0 }
    await runNode(spec, { nodeId: 'a9', inputs: { convert: true, url: '' }, controls })
    await settle()
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toEqual(['https://x.test/typed.wav'])
  })
})
