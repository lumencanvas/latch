import { describe, it, expect, beforeEach } from 'vitest'
import spec from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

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
