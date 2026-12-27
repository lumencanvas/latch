import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ codes: [] as string[], params: {} as Record<string, number>, inputs: [] as unknown[], disposed: 0, error: null as string | null }))
vi.mock('@/services/audio/audioCode', () => ({
  AUDIO_CODE_PARAMS: ['p1', 'p2', 'p3', 'p4'],
  createAudioCode: async () => ({
    output: { id: 'out' },
    error: () => h.error,
    setCode: (c: string) => h.codes.push(c),
    setInput: (n: unknown) => h.inputs.push(n),
    setParam: (n: string, v: number) => { h.params[n] = v },
    dispose: () => { h.disposed++ },
  }),
}))
vi.mock('./AudioCodeNode.vue', () => ({ default: {} }))

// Its engine (services/audio/audioCode.ts) is a mock of its own, not the scripted network's audio: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

import spec from '@latch/engine-ts/nodes/audio/audio-code'
import { AUDIO_CODE_STARTER } from './node'
import { CODE_DISABLED_MESSAGE } from '@latch/engine-ts/executors/code'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  resetNodeState()
  await flush()
  Object.assign(h, { codes: [], params: {}, inputs: [], disposed: 0, error: null })
})

describe('audio-code (Audio Code)', () => {
  it('sends its code once, follows edits, feeds input and params, and frees on Stop', async () => {
    const mic = {}
    await runFrames(spec, [{}], 'a1')
    await flush()
    const [out] = await runFrames(spec, [{ inputs: { audio: mic, p1: 0.5 } }, { inputs: { audio: mic, p1: 0.5 } }], 'a1')
    expect(h.codes).toEqual([AUDIO_CODE_STARTER])
    expect([h.inputs.at(-1), h.params.p1, out.get('audio')]).toEqual([mic, 0.5, { id: 'out' }])
    await runFrames(spec, [{ controls: { code: 'function process(i, o) {}' } }], 'a1')
    expect(h.codes.at(-1)).toBe('function process(i, o) {}')
    h.error = 'boom is not defined'
    const [bad] = await runFrames(spec, [{ controls: { code: 'function process(i, o) {}' } }], 'a1')
    expect(bad.get('error')).toBe('boom is not defined')
    resetNodeState()
    expect(h.disposed).toBe(1)
  })

  it('never runs the code of a node imported with its code disabled', async () => {
    await runFrames(spec, [{ controls: { _codeDisabled: true, code: 'function process() { steal() }' } }], 'a2')
    await flush()
    const [out] = await runFrames(spec, [{ controls: { _codeDisabled: true, code: 'function process() { steal() }' } }], 'a2')
    expect(h.codes).toEqual([''])
    expect(out.get('error')).toBe(CODE_DISABLED_MESSAGE)
  })
})
