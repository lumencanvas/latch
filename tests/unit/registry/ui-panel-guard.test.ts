import { describe, it, expect } from 'vitest'
import { nodeSpecs } from '@/registry/nodeRegistry'

/**
 * A node with a `ui` schema shows only its rows in the Properties panel (NodeView replaces the
 * control list), so a control no panel row binds can't be set at all: Physics Body's Mass, Record
 * Audio's File Name and Schedule's latitude shipped that way. Every control needs a widget on the
 * panel, bound directly or as one of an editor's `props.fields`. A `ui` without the panel among its
 * `surfaces` still replaces the list (with nothing), so it binds nothing there.
 */
describe('ui nodes', () => {
  it('put every control on the Properties panel', () => {
    const problems: string[] = []
    for (const [id, spec] of Object.entries(nodeSpecs)) {
      const ui = spec.definition.ui
      if (!ui) continue
      const bound = new Set<string>()
      const onPanel = (ui.surfaces ?? ['node', 'panel']).includes('panel')
      for (const row of onPanel ? ui.rows : []) {
        if (row.surfaces && !row.surfaces.includes('panel')) continue
        for (const w of row.widgets) {
          if (w.source === 'output') continue
          bound.add(w.bind)
          const fields = w.props?.fields
          if (Array.isArray(fields)) for (const f of fields) bound.add(String(f))
        }
      }
      for (const c of spec.definition.controls) if (!bound.has(c.id)) problems.push(`${id}: ${c.id}`)
    }
    expect(problems).toEqual([])
  })

  it('give each bound widget a control or an action to work on', () => {
    const problems: string[] = []
    for (const [id, spec] of Object.entries(nodeSpecs)) {
      for (const row of spec.definition.ui?.rows ?? []) {
        for (const w of row.widgets) {
          if (w.source === 'output' || !w.bind) continue
          if (w.type === 'button') {
            if (!spec.actions?.[w.bind]) problems.push(`${id}: button "${w.bind}" has no action`)
          } else if (!spec.definition.controls.some((c) => c.id === w.bind)) problems.push(`${id}: ${w.type} "${w.bind}" has no control`)
        }
      }
    }
    expect(problems).toEqual([])
  })
})
