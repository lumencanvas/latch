import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/conduyt/conduyt-digital-out'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => resetNodeState())

describe('conduyt-digital-out', () => {
  it('sets the pin to output once, then writes only changes (inverted when asked)', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 13 } }], 'n1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, value: true } }, { inputs: { board, value: 1 } }, { inputs: { board, value: false }, controls: { invert: true } }], 'n1')
    await board.flush()
    // true and 1 are the same value; inverted false is on too: one write
    expect(board.log).toEqual(['mode 13 output', 'write 13 1'])
  })

  it('asks for a board when none is wired, and shows a refused write', async () => {
    let out = await runFrames(spec, [{ inputs: {} }], 'n1')
    expect(out.at(-1)?.get('error')).toBe('wire a CONDUYT Board into Board')
    out = await runFrames(spec, [{ inputs: { board: null } }], 'n0')
    expect(out.at(-1)?.get('error')).toMatch(/not connected yet/)
    const board = fakeBoard()
    board.fail.set('write:7', 'that pin does not exist on this board')
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 7 } }], 'n1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, value: true }, controls: { pin: 7 } }], 'n1')
    await board.flush()
    out = await runFrames(spec, [{ inputs: { board, value: true }, controls: { pin: 7 } }], 'n1')
    expect(out.at(-1)?.get('error')).toBe('that pin does not exist on this board')
  })
})
