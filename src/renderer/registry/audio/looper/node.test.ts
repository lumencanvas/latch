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

// Its engine (services/audio/looper.ts) is a mock of its own, not the scripted network's audio: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

import spec from '@latch/engine-ts/nodes/audio/looper'
import { barLength, barSecondsFrom, countBar, newBarClock, nextAction } from '@latch/engine-ts/nodes/audio/looper/logic'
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

  it('averages bar intervals, restarts on a tempo change, and forgets an unplugged metronome', () => {
    let c = newBarClock()
    for (const t of [10, 12.016, 13.999, 16.017, 18]) c = countBar(c, t)
    expect(c.seconds).toBe(2)
    c = countBar(c, 19) // 1 s: the tempo doubled
    expect([c.seconds, c.bars]).toEqual([1, 1])
    expect(barLength(c, 20)).toBe(1)
    expect(barLength(c, 23.5)).toBe(0) // no bar for over four bars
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

  it('snaps the first take to bars measured on the engine clock', async () => {
    await runFrames(spec, [{ totalTime: 0 }], 'l2')
    await flush()
    h.mode = 'recording'
    // Bar triggers land on frames: 2 s bars seen as 2.000, 4.017, 5.999, 8.016 (±1 frame).
    for (const t of [0.0, 2.017, 3.999, 6.016, 8.0]) await runFrames(spec, [{ inputs: { bar: 1 }, totalTime: t }, { inputs: { bar: 0 }, totalTime: t + 0.016 }], 'l2')
    await runFrames(spec, [{ inputs: { record: 1 }, totalTime: 8.5 }], 'l2')
    expect(h.calls.at(-1)).toBe('close:2') // the average of four bars, not the last interval (1.984)
  })

  it('keeps a Record pressed while the worklet is still starting', async () => {
    await runFrames(spec, [{ inputs: { record: 1 } }], 'l4') // first frame: starting
    await flush()
    await runFrames(spec, [{ inputs: { record: 0 } }], 'l4')
    expect(h.calls).toEqual(['record'])
  })

  it('frees the worklet on Stop', async () => {
    await runFrames(spec, [{}], 'l3')
    await flush()
    resetNodeState()
    expect(h.disposed).toBe(1)
  })
})
