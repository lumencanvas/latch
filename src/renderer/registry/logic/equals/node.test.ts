import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/equals'
import { runNode } from '../../../../../tests/helpers/testNode'

const equal = async (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  (await runNode(spec, { inputs, controls: { a: '', b: '', strict: true, ...controls } })).get('result')

describe('equals (Equals)', () => {
  it('compares values by type and content', async () => {
    expect(await equal({ a: 'hello', b: 'hello' })).toBe(1)
    expect(await equal({ a: 5, b: 6 })).toBe(0)
    expect(await equal({ a: 5, b: '5' })).toBe(0)
    expect(await equal({ a: NaN, b: NaN })).toBe(1)
  })

  it('compares objects and lists by what they hold, whatever order the keys are in', async () => {
    expect(await equal({ a: { x: 1, y: [2] }, b: { y: [2], x: 1 } })).toBe(1)
    expect(await equal({ a: [1, 2, 3], b: [1, 2, 4] })).toBe(0)
  })

  it('without Strict, 5 is "5"', async () => {
    expect(await equal({ a: 5, b: '5' }, { strict: false })).toBe(1)
  })

  it('a typed side is a number against a wired number, and text against wired text', async () => {
    expect(await equal({ a: 5 }, { b: '5' })).toBe(1)
    expect(await equal({ a: '42' }, { b: '42' })).toBe(1)
  })
})
