/** codeKeyOf: the one answer to "which control holds this node's code" (REFACTOR_PLAN §2). */
import { describe, it, expect } from 'vitest'
import { CODE_NODE_TYPES, codeKeyOf, safeDynamicControls } from '@/services/security/flowTrust'
import { isPresettable } from '@/utils/presets'
import { codeKeyFor } from '@/services/agentTools/helpers'

describe('codeKeyOf', () => {
  it('names the source control of every code node, and nothing for other types', () => {
    for (const [type, { codeKey }] of Object.entries(CODE_NODE_TYPES)) {
      expect(codeKeyOf(type)).toBe(codeKey)
      expect(codeKeyFor(type)).toBe(codeKey)
    }
    for (const t of ['slider', 'constructor', '__proto__', 'toString', '', undefined, null, 3]) {
      expect(codeKeyOf(t)).toBeUndefined()
    }
    expect(codeKeyFor('slider')).toBeNull()
  })

  it('keeps code out of dynamic controls and presets as before', () => {
    expect(safeDynamicControls('function', [{ id: 'code' }, { id: 'gain' }])).toEqual([{ id: 'gain' }])
    expect(safeDynamicControls('slider', [{ id: 'code' }])).toEqual([{ id: 'code' }])
    expect(isPresettable({ id: 'expression', type: 'text' }, 'expression')).toBe(false)
    expect(isPresettable({ id: 'expression', type: 'text' }, 'slider')).toBe(true)
    expect(isPresettable({ id: 'expression', type: 'text' }, undefined)).toBe(true)
  })
})
