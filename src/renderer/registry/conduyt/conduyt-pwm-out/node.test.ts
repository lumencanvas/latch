import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/conduyt/conduyt-pwm-out'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => resetNodeState())

describe('conduyt-pwm-out', () => {
  it('scales 0–1 to 0–255, or passes 0–255 through, and clamps', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 9 } }], 'n1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, value: 0.5 } }], 'n1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, value: 300 }, controls: { range: 'byte' } }], 'n1')
    await board.flush()
    expect(board.log).toEqual(['mode 9 pwm', 'write 9 128', 'write 9 255'])
  })

  it('sets the new pin up when the pin changes', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 9 } }], 'n1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 10 } }], 'n1')
    await board.flush()
    expect(board.log.filter((l) => l.startsWith('mode'))).toEqual(['mode 9 pwm', 'mode 10 pwm'])
  })
})
