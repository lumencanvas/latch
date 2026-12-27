/**
 * Subflow boundary nodes (subflow runtime): pass-through. Inside an instance the wire into a port
 * reaches its Subflow Input as `value`; a Subflow Output's `value` leaves through the port
 * (engine/expandGraph.ts; the engine-level tests are in tests/unit/engine/subflow-runtime.test.ts).
 */
import { describe, it, expect } from 'vitest'
import { subflowInputExecutor } from '@/registry/subflows/subflow-input/node'
import { subflowDefault } from '@/utils/subflowDefault'
import { subflowOutputExecutor } from '@/registry/subflows/subflow-output/node'
import subflowSpec from '@/registry/subflows/subflow/node'
import { runNode } from '../../helpers/testNode'
import inputSpec from '@/registry/subflows/subflow-input/node'
import outputSpec from '@/registry/subflows/subflow-output/node'

describe('subflow boundary nodes', () => {
  it('Subflow Input passes the wired value through, else its Default as the port type, else nothing', async () => {
    expect((await runNode(inputSpec, { inputs: { value: 440 } })).get('value')).toBe(440)
    expect((await runNode(inputSpec, { inputs: { value: 0 }, controls: { defaultValue: '5', portType: 'number' } })).get('value')).toBe(0) // wired 0 wins
    expect((await runNode(inputSpec, { controls: { defaultValue: '5', portType: 'number' } })).get('value')).toBe(5)
    expect((await runNode(inputSpec, { controls: { defaultValue: '' } })).has('value')).toBe(false)
    expect([subflowDefault('true', 'boolean'), subflowDefault('x', 'number'), subflowDefault('hi', 'string'), subflowDefault('1', 'trigger')]).toEqual([true, undefined, 'hi', undefined])
    expect(typeof subflowInputExecutor).toBe('function')
  })

  it('Subflow Output passes its input out as value', async () => {
    expect((await runNode(outputSpec, { inputs: { value: 'out' } })).get('value')).toBe('out')
    expect((await runNode(outputSpec, {})).size).toBe(0)
    expect(typeof subflowOutputExecutor).toBe('function')
  })

  it('a Subflow node that could not be expanded says why', async () => {
    expect((await runNode(subflowSpec, { controls: { _expandError: "A subflow can't contain itself" } })).get('_error')).toBe("A subflow can't contain itself")
  })
})
