import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[] }))
vi.mock('conduyt-js/modules/stepper', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytStepper: fakeModule('step', h.log) }
})

import spec from '@latch/engine-ts/nodes/conduyt/conduyt-stepper'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => { resetNodeState(); h.log.length = 0 })

describe('conduyt-stepper', () => {
  it('moves to a position in turns, reports arrival, and stops on delete while moving', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    await board.flush()
    let out = await runFrames(spec, [{ inputs: { board, position: 2 }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    await board.flush()
    expect(out.at(-1)?.get('moving')).toBe(true)
    board.stepperDone = { count: 1, position: 400 } // the board saw the firmware's arrival event
    out = await runFrames(spec, [{ inputs: { board, position: 2 }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    expect(out.at(-1)?.get('done')).toBe(1)
    expect(out.at(-1)?.get('position')).toBe(400)
    await runFrames(spec, [{ inputs: { board, position: 3 }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    resetNodeState()
    await board.flush()
    expect(h.log).toEqual(['step.config 2 5 8 200', 'step.moveTo 400 400', 'step.moveTo 600 400', 'step.stop'])
  })
})
