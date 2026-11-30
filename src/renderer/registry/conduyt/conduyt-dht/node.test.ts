import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[] }))
vi.mock('conduyt-js/modules/dht', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytDHT: fakeModule('dht', h.log, { read: { temperature: 20, humidity: 55 } }) }
})

import spec from './node'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

beforeEach(() => { resetNodeState(); h.log.length = 0 })

describe('conduyt-dht', () => {
  it('reads at most every 2 s and holds the reading', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 4, type: 11 } }], 'd1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 4, type: 11 } }, { inputs: { board }, controls: { pin: 4, type: 11 } }], 'd1')
    await board.flush()
    const out = await runFrames(spec, [{ inputs: { board }, controls: { pin: 4, type: 11 } }], 'd1')
    expect(h.log).toEqual(['dht.begin 4 11', 'dht.read'])
    expect(out.at(-1)?.get('temperature')).toBe(20)
    expect(out.at(-1)?.get('fahrenheit')).toBe(68)
    expect(out.at(-1)?.get('humidity')).toBe(55)
  })
})
