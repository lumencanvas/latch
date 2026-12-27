/**
 * June roadmap Phase 5: audio effects' mix and character as input ports (wet, feedback, ratio, Q),
 * so an LFO or a fader can move them. Wired values override the control and are clamped to what
 * the effect can take (feedback stays below 1, or the delay never dies away).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeContext } from '../../_helpers/executionContext'

const { made } = vi.hoisted(() => ({ made: [] as Array<Record<string, { value: number }>> }))

vi.mock('tone', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const params = ['wet', 'feedback', 'delayTime', 'ratio', 'threshold', 'attack', 'release', 'knee', 'bits', 'Q', 'frequency']
  class FakeFx {
    [k: string]: unknown
    constructor() {
      for (const p of params) this[p] = { value: NaN }
      made.push(this as unknown as Record<string, { value: number }>)
    }
    connect() { return this }
    disconnect() { return this }
    dispose() {}
  }
  return {
    ...actual,
    FeedbackDelay: class extends FakeFx {},
    BitCrusher: class extends FakeFx {},
    Distortion: class extends FakeFx {},
    Reverb: class extends FakeFx {},
    Filter: class extends FakeFx {},
    Compressor: class extends FakeFx {},
  }
})

import { disposeAllAudioNodes } from '@latch/engine-ts/shared/audio/shared'
import delay from '@latch/engine-ts/nodes/audio/audio-delay'
import crusher from '@latch/engine-ts/nodes/audio/audio-bitcrusher'
import distortion from '@latch/engine-ts/nodes/audio/audio-distortion'
import reverb from '@latch/engine-ts/nodes/audio/reverb'
import filter from '@latch/engine-ts/nodes/audio/filter'
import compressor from '@latch/engine-ts/nodes/audio/audio-compressor'

const source = { connect() {}, disconnect() {} }
beforeEach(() => {
  disposeAllAudioNodes()
  made.length = 0
})

async function run(spec: typeof delay, inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) {
  await spec.executor(makeContext({ audio: source, ...inputs }, controls))
  return made.at(-1)!
}

describe('audio modulation ports', () => {
  it('every new port is declared, so it can be wired', () => {
    const ports = (s: typeof delay) => s.definition.inputs.map((p) => p.id)
    expect(ports(delay)).toEqual(expect.arrayContaining(['feedback', 'wet']))
    expect(ports(crusher)).toContain('wet')
    expect(ports(distortion)).toContain('wet')
    expect(ports(reverb)).toContain('wet')
    expect(ports(filter)).toContain('Q')
    expect(ports(compressor)).toContain('ratio')
  })

  it('a wired value overrides the control, clamped to what the effect can take', async () => {
    let fx = await run(delay, { feedback: 0.3, wet: 0.2 }, { feedback: 0.9, wet: 0.9 })
    expect([fx.feedback.value, fx.wet.value]).toEqual([0.3, 0.2])
    fx = await run(delay, { feedback: 1.4, wet: -1 })
    expect([fx.feedback.value, fx.wet.value]).toEqual([0.95, 0]) // never a runaway delay
    expect((await run(crusher, { wet: 2 })).wet.value).toBe(1)
    expect((await run(distortion, { wet: 0.25 })).wet.value).toBe(0.25)
    expect((await run(reverb, { wet: 0.7 })).wet.value).toBe(0.7)
    expect((await run(filter, { Q: 0 })).Q.value).toBe(0.0001)
    expect((await run(filter, { Q: 12 })).Q.value).toBe(12)
    expect((await run(compressor, { ratio: 50 })).ratio.value).toBe(20)
  })

  it('unwired, the control is used as before', async () => {
    const fx = await run(delay, {}, { feedback: 0.4, wet: 0.6 })
    expect([fx.feedback.value, fx.wet.value]).toEqual([0.4, 0.6])
    expect((await run(compressor, {}, { ratio: 8 })).ratio.value).toBe(8)
  })
})
