import { describe, it, expect } from 'vitest'
import { nodeSpecs } from '@/registry/nodeRegistry'
import { getNodeActionIds } from '@/engine/nodeActions'

/** E5 guard: every `button` widget runs an action its node declares (and that the registry wired). */
describe('node action buttons', () => {
  it('bind only to declared actions', () => {
    const problems: string[] = []
    for (const [id, spec] of Object.entries(nodeSpecs)) {
      for (const row of spec.definition.ui?.rows ?? []) {
        for (const w of row.widgets) {
          if (w.type !== 'button') continue
          if (!spec.actions?.[w.bind]) problems.push(`${id}: button "${w.bind}" has no action`)
          else if (!getNodeActionIds(id).includes(w.bind)) problems.push(`${id}: action "${w.bind}" not registered`)
        }
      }
    }
    expect(problems).toEqual([])
  })
})
