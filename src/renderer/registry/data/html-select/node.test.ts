import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/html-select'
import { runFrames } from '../../../../../tests/helpers/testNode'

describe('html-select (HTML Select)', () => {
  it('selects text and attributes from HTML', async () => {
    const html = '<ul><li><a href="/1">A</a></li><li><a href="/2">B</a></li></ul>'
    const [t] = await runFrames(spec, [{ inputs: { html }, controls: { selector: 'li a' } }], 'h1')
    expect([t.get('first'), t.get('all'), t.get('count')]).toEqual(['A', ['A', 'B'], 2])
    const [a] = await runFrames(spec, [{ inputs: { html }, controls: { selector: 'li a', attribute: 'href' } }], 'h2')
    expect(a.get('all')).toEqual(['/1', '/2'])
  })
})
