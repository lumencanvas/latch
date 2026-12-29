import { describe, it, expect } from 'vitest'
import spec from '@latch/engine-ts/nodes/logic/or'
import { runNode } from '../../../../../tests/helpers/testNode'

const or = async (inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  (await runNode(spec, { inputs, controls })).get('result')

describe('or (Or)', () => {
  it('is 1 when either side is true', async () => {
    expect(await or({ a: false, b: false })).toBe(0)
    expect(await or({ a: true, b: false })).toBe(1)
    expect(await or({ a: false, b: true })).toBe(1)
    expect(await or({ a: true, b: true })).toBe(1)
  })

  it('takes the A and B toggles when nothing is wired', async () => {
    expect(await or({}, { a: false, b: true })).toBe(1)
    expect(await or({}, {})).toBe(0)
    expect(await or({ a: false }, { a: true })).toBe(0) // a wire wins over its toggle
  })

  it('reads the text "false" as false (Boolean("false") would be true)', async () => {
    expect(await or({ a: 'false', b: '0' })).toBe(0)
  })
})
