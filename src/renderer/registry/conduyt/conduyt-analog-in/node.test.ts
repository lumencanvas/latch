import { describe, it, expect, beforeEach } from 'vitest'
import spec from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

beforeEach(() => resetNodeState())

describe('conduyt-analog-in', () => {
  it('gives 0–1 for the board ADC, smoothed', async () => {
    const board = fakeBoard()
    board.pinValues.set('A0', 1023)
    let out = await runFrames(spec, [{ inputs: { board }, controls: { smoothing: 0 } }], 'n1')
    expect(out.at(-1)?.get('value')).toBe(1)
    board.pinValues.set('A0', 0)
    out = await runFrames(spec, [{ inputs: { board }, controls: { smoothing: 0.5 } }], 'n1')
    expect(out.at(-1)?.get('value')).toBe(0.5)
    expect(out.at(-1)?.get('raw')).toBe(0)
  })

  it('reads a 12-bit board right', async () => {
    const board = fakeBoard()
    board.pinValues.set('A0', 4095)
    const out = await runFrames(spec, [{ inputs: { board }, controls: { resolution: 4095, smoothing: 0 } }], 'n1')
    expect(out.at(-1)?.get('value')).toBe(1)
  })
})
