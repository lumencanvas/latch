import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/timing/ramp'
import { TRIGGER } from '@/engine/trigger'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())
const run = (frames: Array<{ controls?: Record<string, unknown>; inputs?: Record<string, unknown>; deltaTime?: number }>) => runFrames(spec, frames, 'ramp')

describe('ramp (Ramp)', () => {
  it('Loop climbs 0 → 1 at the rate and wraps, firing Wrap once a cycle', async () => {
    const c = { mode: 'loop', rate: 2 } // half a second a cycle
    const out = await run([0.1, 0.1, 0.1, 0.1, 0.1, 0.1].map((dt) => ({ controls: c, deltaTime: dt })))
    expect(out.map((o) => Number((o.get('phase') as number).toFixed(2)))).toEqual([0.2, 0.4, 0.6, 0.8, 0, 0.2])
    expect(out.map((o) => o.get('wrap'))).toEqual([0, 0, 0, 0, TRIGGER, 0])
    expect(out[0].get('running')).toBe(true)
  })

  it('changing the rate never jumps the phase; Start restarts it; From/To scale it', async () => {
    const out = await run([
      { controls: { rate: 1, from: 10, to: 20 }, deltaTime: 0.25 },
      { controls: { rate: 4, from: 10, to: 20 }, deltaTime: 0.05 },
      { controls: { rate: 4, from: 10, to: 20 }, inputs: { start: TRIGGER }, deltaTime: 0.05 },
    ])
    expect(out[0].get('value')).toBeCloseTo(12.5)
    expect(out[1].get('phase')).toBeCloseTo(0.45) // 0.25 + 0.05 × 4
    expect(out[2].get('phase')).toBe(0)
  })

  it('Once waits for Start, climbs over the duration, holds at To and fires Done once', async () => {
    const c = { mode: 'once', duration: 0.5, from: 0, to: 100 }
    const out = await run([
      { controls: c, deltaTime: 0.1 },
      { controls: c, inputs: { start: TRIGGER }, deltaTime: 0.1 },
      ...[0.2, 0.2, 0.2, 0.2].map((dt) => ({ controls: c, inputs: { start: 0 }, deltaTime: dt })),
    ])
    expect(out.map((o) => Math.round(o.get('value') as number))).toEqual([0, 0, 40, 80, 100, 100])
    expect(out.map((o) => o.get('wrap'))).toEqual([0, 0, 0, 0, TRIGGER, 0])
    expect(out.map((o) => o.get('running'))).toEqual([false, true, true, true, false, false])
  })

  it('Once can start on Play, and Reset goes back to From', async () => {
    const c = { mode: 'once', duration: 1, autoStart: true }
    const out = await run([
      { controls: c, deltaTime: 0.1 },
      { controls: c, deltaTime: 0.5 },
      { controls: c, inputs: { reset: TRIGGER }, deltaTime: 0.1 },
      { controls: c, inputs: { reset: 0 }, deltaTime: 0.1 },
    ])
    expect(out.map((o) => o.get('phase'))).toEqual([0, 0.5, 0, 0])
    expect(out[3].get('running')).toBe(false)
  })
})
