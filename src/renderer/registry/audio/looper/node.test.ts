import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ calls: [] as string[], mode: 'empty', inputs: [] as unknown[], disposed: 0 }))
vi.mock('@/services/audio/looper', () => ({
  createLooper: async () => ({
    output: { id: 'out' },
    status: () => ({ mode: h.mode, length: 2, position: 0.5 }),
    setInput: (n: unknown) => h.inputs.push(n),
    record: () => h.calls.push('record'), close: (b: number) => h.calls.push(`close:${b}`), overdub: () => h.calls.push('overdub'),
    play: () => h.calls.push('play'), stop: () => h.calls.push('stop'), clear: () => h.calls.push('clear'),
    dispose: () => { h.disposed++ },
  }),
}))

import spec from './node'
import { barSecondsFrom, nextAction } from './logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  resetNodeState()
  await flush()
  Object.assign(h, { calls: [], mode: 'empty', inputs: [], disposed: 0 })
})

describe('looper logic', () => {
  it('maps each trigger to an action for the current state', () => {
    expect(['empty', 'recording', 'playing', 'overdubbing', 'stopped'].map((m) => nextAction(m as never, 'record'))).toEqual(['record', 'close', 'overdub', 'play', 'overdub'])
    expect(['playing', 'overdubbing', 'stopped', 'empty'].map((m) => nextAction(m as never, 'play'))).toEqual(['stop', 'stop', 'play', null])
    expect([nextAction('playing', 'overdub'), nextAction('overdubbing', 'overdub'), nextAction('empty', 'clear')]).toEqual(['overdub', 'play', null])
    expect([barSecondsFrom(2000), barSecondsFrom(50), barSecondsFrom(20000)]).toEqual([2, 0, 0])
  })
})

describe('looper (Looper)', () => {
  it('starts the worklet, feeds it the input, and drives it from the triggers', async () => {
    const mic = {}
    await runFrames(spec, [{ inputs: { audio: mic } }], 'l1')
    await flush()
    await runFrames(spec, [{ inputs: { audio: mic, record: 1 } }], 'l1')
    h.mode = 'recording'
    await runFrames(spec, [{ inputs: { audio: mic, record: 0 } }, { inputs: { audio: mic, record: 1 } }], 'l1')
    expect(h.calls).toEqual(['record', 'close:0'])
    expect(h.inputs.at(-1)).toBe(mic)
    const [out] = await runFrames(spec, [{ inputs: { audio: mic } }], 'l1')
    expect([out.get('audio'), out.get('state'), out.get('length')]).toEqual([{ id: 'out' }, 'recording', 2])
  })

  it('snaps the first take to bars when a metronome is wired', async () => {
    let now = 1000
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    try {
      await runFrames(spec, [{}], 'l2')
      await flush()
      h.mode = 'recording'
      await runFrames(spec, [{ inputs: { bar: 1 } }], 'l2')
      now += 2000 // bars two seconds apart
      await runFrames(spec, [{ inputs: { bar: 0 } }, { inputs: { bar: 1 } }], 'l2')
      await runFrames(spec, [{ inputs: { record: 1 } }], 'l2')
      expect(h.calls.at(-1)).toBe('close:2')
    } finally {
      clock.mockRestore()
    }
  })

  it('frees the worklet on Stop', async () => {
    await runFrames(spec, [{}], 'l3')
    await flush()
    resetNodeState()
    expect(h.disposed).toBe(1)
  })
})
