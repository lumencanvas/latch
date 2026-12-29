import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[] }))
vi.mock('conduyt-js/modules/servo', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytServo: fakeModule('servo', h.log) }
})

import spec from '@latch/engine-ts/nodes/conduyt/conduyt-servo'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => { resetNodeState(); h.log.length = 0 })

describe('conduyt-servo', () => {
  it('attaches once, writes changed angles (clamped), detaches on delete', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 9 } }], 's1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, angle: 45 } }, { inputs: { board, angle: 45 } }, { inputs: { board, angle: 400 } }], 's1')
    await board.flush()
    resetNodeState()
    await board.flush()
    expect(h.log).toEqual(['servo.attach 9 544 2400', 'servo.write 45', 'servo.write 180', 'servo.detach'])
  })

  it('refuses a second servo on the same board (the firmware drives one)', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board } }], 's1')
    const out = await runFrames(spec, [{ inputs: { board } }], 's2')
    expect(out.at(-1)?.get('error')).toMatch(/another node already drives/)
  })

  it('lets a deleted servo node hand the module to another', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board } }], 's1')
    resetNodeState()
    const out = await runFrames(spec, [{ inputs: { board } }], 's2')
    expect(out.at(-1)?.get('error')).toBe('')
  })
})
