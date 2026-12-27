import { describe, it, expect, beforeAll } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/xml'
import { loadFormat } from '@/services/data/formats'
import { runFrames } from '../../../../../tests/helpers/testNode'

beforeAll(() => loadFormat('xml'))

describe('xml (XML)', () => {
  it('reads XML into data, writes data as XML, and reports errors', async () => {
    const [read] = await runFrames(spec, [{ inputs: { text: '<a n="2">hi</a>' } }], 'x1')
    expect(read.get('data')).toEqual({ a: { '@n': 2, '#text': 'hi' } })
    const [write] = await runFrames(spec, [{ inputs: { data: { b: 1 } }, controls: { pretty: false } }], 'x2')
    expect(write.get('text')).toBe('<b>1</b>')
    const [bad] = await runFrames(spec, [{ inputs: { text: '<a>' } }], 'x3')
    expect(bad.get('error')).toMatch(/^line 1: /)
  })
})
