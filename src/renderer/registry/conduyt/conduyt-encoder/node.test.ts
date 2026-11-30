import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[], count: 0 }))
vi.mock('conduyt-js/modules/encoder', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytEncoder: fakeModule('enc', h.log, { read: () => h.count }) }
})

import spec from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

beforeEach(() => { resetNodeState(); h.log.length = 0; h.count = 0 })

const later = () => new Promise((r) => setTimeout(r, 40))

describe('conduyt-encoder', () => {
  it('counts, gives the change per frame, and resets on a trigger', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board } }], 'e1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board } }], 'e1')
    await board.flush()
    h.count = 3
    await later()
    await runFrames(spec, [{ inputs: { board } }], 'e1')
    await board.flush()
    const out = await runFrames(spec, [{ inputs: { board } }], 'e1')
    expect(out.at(-1)?.get('count')).toBe(3)
    expect(out.at(-1)?.get('delta')).toBe(3)
    expect(out.at(-1)?.get('turned')).toBe(1)
    await runFrames(spec, [{ inputs: { board, reset: 1 } }], 'e1')
    await board.flush()
    expect(h.log).toContain('enc.reset')
    expect(h.log[0]).toBe('enc.attach 2 3')
  })
})
