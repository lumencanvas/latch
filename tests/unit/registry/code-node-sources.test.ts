import { describe, it, expect } from 'vitest'
import '@/registry/components'
import { allNodes } from '@/registry'
import { CODE_NODE_TYPES } from '@/services/security/flowTrust'
import { isPresettable } from '@/utils/presets'

// Every code node's source must be a real control of that node (so the import trust prompt, the
// `_codeDisabled` flag and the preset/scene filter all look at the right key), and presets and
// scenes must never hold it.
describe('code node sources', () => {
  for (const [type, { codeKey }] of Object.entries(CODE_NODE_TYPES)) {
    it(`${type}: "${codeKey}" is its source and is never presettable`, () => {
      const def = allNodes.find((d) => d.id === type)
      expect(def, `${type} is registered`).toBeDefined()
      const control = def!.controls.find((c) => c.id === codeKey)
      expect(control, `${type} has a "${codeKey}" control`).toBeDefined()
      expect(isPresettable(control!, type)).toBe(false)
    })
  }
})
