import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/data/router'
import { runNode } from '../../../../../tests/helpers/testNode'

const routed = async (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  [...(await runNode(spec, { inputs: { value: 'x', ...inputs }, controls: { route: 0, ...controls } }))]

describe('router (Router)', () => {
  it('sends the value out of one output', async () => {
    expect(await routed({ route: 0 })).toEqual([['out0', 'x']])
    expect(await routed({ route: 2.9 })).toEqual([['out2', 'x']])
  })

  it('stays within the four it has', async () => {
    expect(await routed({ route: 10 })).toEqual([['out3', 'x']])
    expect(await routed({ route: -5 })).toEqual([['out0', 'x']])
  })

  it('goes by its Route control when nothing usable is wired', async () => {
    expect(await routed({}, { route: 1 })).toEqual([['out1', 'x']])
    expect(await routed({ route: NaN }, { route: 1 })).toEqual([['out1', 'x']])
  })
})
