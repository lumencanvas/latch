import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/split'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

const items = (outs: Array<Map<string, unknown>>) => outs.map((o) => (o.get('trigger') ? `${o.get('index')}:${o.get('item')}${o.get('done') ? '!' : ''}` : '-'))

describe('split (Split)', () => {
  it('hands out one item per frame, flags the last, then holds', async () => {
    const list = ['a', 'b', 'c']
    const outs = await runFrames(spec, Array.from({ length: 4 }, () => ({ inputs: { array: list } })), 's1')
    expect(items(outs)).toEqual(['0:a', '1:b', '2:c!', '-'])
    expect(outs[3].get('item')).toBe('c')
  })

  it('steps on Next when it is wired, loops, and starts over on a new list or Reset', async () => {
    const frames = [1, 0, 1, 0, 1, 0, 1].map((next) => ({ inputs: { array: ['x', 'y'], next }, controls: { loop: true } }))
    expect(items(await runFrames(spec, frames, 's2'))).toEqual(['0:x', '-', '1:y!', '-', '0:x', '-', '1:y!'])
    // A rebuilt but equal list is the same list; a different one starts over.
    expect(items(await runFrames(spec, [{ inputs: { array: ['p', 'q'], next: 1 } }, { inputs: { array: ['p', 'q'], next: 0 } }, { inputs: { array: ['p', 'q'], next: 1 } }], 's3'))).toEqual(['0:p', '-', '1:q!'])
    expect(items(await runFrames(spec, [{ inputs: { array: ['p', 'q'], next: 0, reset: 1 } }, { inputs: { array: ['p', 'q'], next: 1 } }], 's3'))).toEqual(['-', '0:p'])
  })
})
