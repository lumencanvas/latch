import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/conduyt/conduyt-analog-in'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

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

  it("shows why its pin can't be read", async () => {
    const board = fakeBoard()
    board.readErrors.set('n2', "A0 is read as pin 0, which can't read analog on this board: type the pin's number instead (analog pins: 14–19)")
    const out = await runFrames(spec, [{ inputs: { board } }], 'n2')
    expect(out.at(-1)?.get('error')).toMatch(/^A0 is read as pin 0/)
  })

  it('reads a 12-bit board right', async () => {
    const board = fakeBoard()
    board.pinValues.set('A0', 4095)
    const out = await runFrames(spec, [{ inputs: { board }, controls: { resolution: 4095, smoothing: 0 } }], 'n1')
    expect(out.at(-1)?.get('value')).toBe(1)
  })
})
