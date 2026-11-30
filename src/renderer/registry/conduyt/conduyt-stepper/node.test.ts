import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[], done: null as null | ((p: number) => void) }))
vi.mock('conduyt-js/modules/stepper', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytStepper: fakeModule('step', h.log, { onDone: (fn: (p: number) => void) => { h.done = fn } }) }
})

import spec from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

beforeEach(() => { resetNodeState(); h.log.length = 0; h.done = null })

describe('conduyt-stepper', () => {
  it('moves to a position in turns, reports arrival, and stops on delete while moving', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    await board.flush()
    let out = await runFrames(spec, [{ inputs: { board, position: 2 }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    await board.flush()
    expect(out.at(-1)?.get('moving')).toBe(true)
    h.done?.(400)
    out = await runFrames(spec, [{ inputs: { board, position: 2 }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    expect(out.at(-1)?.get('done')).toBe(1)
    expect(out.at(-1)?.get('position')).toBe(400)
    await runFrames(spec, [{ inputs: { board, position: 3 }, controls: { units: 'turns', stepsPerRev: 200 } }], 'm1')
    resetNodeState()
    await board.flush()
    expect(h.log).toEqual(['step.config 2 5 8 200', 'step.onDone fn', 'step.moveTo 400 400', 'step.moveTo 600 400', 'step.stop'])
  })
})
