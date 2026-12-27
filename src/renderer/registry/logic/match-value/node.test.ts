import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/match-value'
import { runNode } from '../../../../../tests/helpers/testNode'

const match = (value: unknown, target: string, type = 'auto') => runNode(spec, { inputs: { value }, controls: { target, type } })
const matches = async (...args: Parameters<typeof match>) => (await match(...args)).get('result')

describe('match-value (Match Value)', () => {
  it('Auto reads the target as a number, true or false, or text', async () => {
    expect(await matches('5', '5')).toBe(1)
    expect(await matches(true, 'true')).toBe(1)
    expect(await matches('go', 'go')).toBe(1)
    expect(await matches('go', 'stop')).toBe(0)
  })

  it('as text, 5 and 5.0 differ', async () => {
    expect(await matches('5.0', '5', 'string')).toBe(0)
    expect(await matches('5.0', '5', 'number')).toBe(1)
  })

  it('the text "false" is false, and nothing at all is not 0', async () => {
    expect(await matches('false', 'true')).toBe(0)
    expect(await matches('false', 'false', 'boolean')).toBe(1)
    expect(await matches(null, '0')).toBe(0)
    expect(await matches('', '0', 'number')).toBe(0)
  })

  it('always passes the value on, and an empty target matches nothing', async () => {
    const out = await match('x', '')
    expect([out.get('result'), out.get('value')]).toEqual([0, 'x'])
  })
})
