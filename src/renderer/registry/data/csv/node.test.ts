import { describe, it, expect, beforeAll } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/csv'
import { loadFormat } from '@/services/data/formats'
import { runFrames } from '../../../../../tests/helpers/testNode'

beforeAll(() => loadFormat('csv'))

describe('csv (CSV)', () => {
  it('reads pasted or wired text into rows and writes rows as CSV', async () => {
    const [read] = await runFrames(spec, [{ controls: { text: 'x,y\n1,2\n3,4' } }], 'c1')
    expect([read.get('rows'), read.get('columns'), read.get('count'), read.get('error')]).toEqual([[{ x: 1, y: 2 }, { x: 3, y: 4 }], ['x', 'y'], 2, ''])
    const [write] = await runFrames(spec, [{ inputs: { data: [{ a: 1 }] } }], 'c2')
    expect(write.get('text')).toBe('a\r\n1')
  })
})
