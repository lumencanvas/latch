import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[] }))
vi.mock('conduyt-js/modules/dht', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytDHT: fakeModule('dht', h.log) }
})

import spec from '@latch/engine-ts/nodes/conduyt/conduyt-dht'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => { resetNodeState(); h.log.length = 0 })

describe('conduyt-dht', () => {
  it('reads at most every 2 s and holds the reading', async () => {
    const board = fakeBoard()
    // Firmware 1.0 replies [module id, temperature float32, humidity float32].
    const reply = new Uint8Array(9)
    new DataView(reply.buffer).setFloat32(1, 20, true)
    new DataView(reply.buffer).setFloat32(5, 55, true)
    board.moduleReplies.set('dht:2', reply)
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 4, type: 11 } }], 'd1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 4, type: 11 } }, { inputs: { board }, controls: { pin: 4, type: 11 } }], 'd1')
    await board.flush()
    const out = await runFrames(spec, [{ inputs: { board }, controls: { pin: 4, type: 11 } }], 'd1')
    expect(h.log).toEqual(['dht.begin 4 11'])
    expect(board.log.filter((l) => l.startsWith('module'))).toEqual(['module dht 2'])
    expect(out.at(-1)?.get('temperature')).toBe(20)
    expect(out.at(-1)?.get('fahrenheit')).toBe(68)
    expect(out.at(-1)?.get('humidity')).toBe(55)
  })
})
