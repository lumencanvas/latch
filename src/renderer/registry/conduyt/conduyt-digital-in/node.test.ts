import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/conduyt/conduyt-digital-in'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => resetNodeState())

describe('conduyt-digital-in', () => {
  it('reads a pull-up button as pressed when low, with Down and Up on the edges', async () => {
    const board = fakeBoard()
    board.pinValues.set('2', 1)
    let out = await runFrames(spec, [{ inputs: { board } }], 'n1')
    expect(out.at(-1)?.get('pressed')).toBe(false)
    board.pinValues.set('2', 0)
    out = await runFrames(spec, [{ inputs: { board } }, { inputs: { board } }], 'n1')
    expect(out.map((o) => o.get('down'))).toEqual([1, 0])
    expect(out.at(-1)?.get('pressed')).toBe(true)
    board.pinValues.set('2', 1)
    out = await runFrames(spec, [{ inputs: { board } }], 'n1')
    expect(out.at(-1)?.get('up')).toBe(1)
  })

  it('stops reading the pin when deleted', async () => {
    const board = fakeBoard()
    board.pinValues.set('2', 1)
    await runFrames(spec, [{ inputs: { board } }], 'n1')
    expect(board.value('n1')).toBe(1)
    resetNodeState()
    expect(board.value('n1')).toBeNull()
  })
})
