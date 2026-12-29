import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[] }))
vi.mock('conduyt-js/modules/encoder', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytEncoder: fakeModule('enc', h.log) }
})

import spec from '@latch/engine-ts/nodes/conduyt/conduyt-encoder'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => { resetNodeState(); h.log.length = 0 })

const later = () => new Promise((r) => setTimeout(r, 40))

describe('conduyt-encoder', () => {
  // Firmware 1.0 replies [module id, count int32 LE]; the SDK's read() took the id as the low byte.
  const reply = (n: number) => { const b = new Uint8Array(5); new DataView(b.buffer).setInt32(1, n, true); return b }

  it('counts, gives the change per frame, and resets on a trigger', async () => {
    const board = fakeBoard()
    board.moduleReplies.set('encoder:2', reply(0))
    await runFrames(spec, [{ inputs: { board } }], 'e1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board } }], 'e1')
    await board.flush()
    board.moduleReplies.set('encoder:2', reply(3))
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
