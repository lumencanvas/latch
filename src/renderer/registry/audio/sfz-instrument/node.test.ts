import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ notes: [] as unknown[], held: [] as string[], disposed: 0, loadedPaths: [] as string[] }))
vi.mock('bellowsjs', () => ({
  parseSfz: async (text: string) => ({ regions: text.includes('<region>') ? [{ sample: 'samples/c4.wav' }] : [] }),
  samplerBankFromSfz: async (regions: Array<{ sample: string }>, load: (p: string) => Promise<unknown>) => {
    for (const r of regions) {
      h.loadedPaths.push(r.sample)
      await load(r.sample)
    }
    return { zones: ['z'] }
  },
}))
vi.mock('tone', () => ({ getContext: () => ({ rawContext: { decodeAudioData: async () => ({ length: 4, numberOfChannels: 1, sampleRate: 44100, getChannelData: () => new Float32Array(4) }) } }) }))
vi.mock('@/registry/audio/bellows-instrument/bellowsManager', () => {
  const inst = { note: (n: number) => h.notes.push(n), on: (n: number) => { h.held.push(`on${n}`); return n }, off: (id: number) => h.held.push(`off${id}`), gain: vi.fn(), pan: vi.fn(), dispose: () => { h.disposed++ } }
  const b = { samplerInstrument: async () => inst, voice: () => inst }
  return {
    acquireBellows: async () => b, currentBellows: () => b, kernelGeneration: () => 1, isStaleKernelError: () => false,
    registerKernelClient: vi.fn(), releaseDirectPorts: vi.fn(), releaseKernelIfIdle: vi.fn(), routeChannel: () => ({ id: 'port' }),
  }
})

import spec from './node'
import { addFolder, joinPath, setPickedFolder } from './sfzManager'
import { collectedLifecycles } from '@/engine/nodeState'
import { runFrames } from '../../../../../tests/helpers/testNode'

// It mocks bellows, Tone and the manager's kernel, so its runs aren't the app's: the stories' are
// what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) }
const file = (path: string, body: string) => Object.assign(new File([body], path.split('/').pop()!), { webkitRelativePath: path })

beforeEach(() => {
  Object.assign(h, { notes: [], held: [], disposed: 0, loadedPaths: [] })
})

describe('sfz paths', () => {
  it('resolves sample paths against the .sfz', () => {
    expect(joinPath('piano/Piano.sfz', 'samples/c4.wav')).toBe('piano/samples/c4.wav')
    expect(joinPath('a/b/x.sfz', '../s\\y.wav')).toBe('a/s/y.wav')
  })

  it('indexes a picked folder without its own name and finds the .sfz files', () => {
    const f = addFolder([file('Kit/kit.sfz', '<region>'), file('Kit/samples/c4.wav', 'x')])
    expect(f.sfz).toEqual(['kit.sfz'])
  })
})

describe('sfz-instrument (SFZ Instrument)', () => {
  it('loads a picked folder, plays notes and chords, and frees its channel when deleted', async () => {
    setPickedFolder('s1', addFolder([file('Kit/kit.sfz', '<region>'), file('Kit/samples/c4.wav', 'x')]))
    for (let i = 0; i < 4; i++) {
      await runFrames(spec, [{}], 's1')
      await flush()
    }
    expect(h.loadedPaths).toEqual(['samples/c4.wav'])
    const [out] = await runFrames(spec, [{ inputs: { note: 64, trigger: 1 } }], 's1')
    expect(h.notes).toEqual([64])
    expect([out.get('regions'), out.get('audio'), out.get('error')]).toEqual([1, { id: 'port' }, ''])
    await runFrames(spec, [{ inputs: { notes: [60, 64], gate: 1 } }, { inputs: { notes: [60, 64], gate: 0 } }], 's1')
    expect(h.held).toEqual(['on60', 'on64', 'off60', 'off64'])
    for (const l of collectedLifecycles()) l.gc(new Set())
    expect(h.disposed).toBe(1)
  })

  it('asks for a source, and reports a folder with no regions', async () => {
    const [none] = await runFrames(spec, [{}], 's2')
    expect(none.get('error')).toMatch(/choose a folder/)
    setPickedFolder('s3', addFolder([file('E/empty.sfz', '// nothing')]))
    await runFrames(spec, [{}], 's3')
    await flush()
    const [out] = await runFrames(spec, [{}], 's3')
    expect(out.get('error')).toMatch(/no regions/)
  })
})
