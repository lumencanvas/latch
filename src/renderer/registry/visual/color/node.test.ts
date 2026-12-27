import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/visual/color'
import { runNode } from '../../../../../tests/helpers/testNode'

describe('color (Color)', () => {
  it('outputs its sliders as an RGBA list and as channels', async () => {
    const out = await runNode(spec, { controls: { r: 1, g: 0.5, b: 0.25, a: 0.8 } })
    expect(out.get('color')).toEqual([1, 0.5, 0.25, 0.8])
    expect([out.get('r'), out.get('g'), out.get('b'), out.get('a')]).toEqual([1, 0.5, 0.25, 0.8])
  })

  it('a wired channel wins over its slider; an unset one is 1 (white, opaque)', async () => {
    const out = await runNode(spec, { inputs: { g: 0 }, controls: { r: 0.2, g: 0.9 } })
    expect(out.get('color')).toEqual([0.2, 0, 1, 1])
  })
})
