import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useNodesStore } from '@/stores/nodes'
import { getExecutionEngine } from '@/services/engine'
import { getCustomNodeLoader } from '@/services/customNodes/CustomNodeLoader'
import { validateSpecExtras, ValidationError } from '@/services/customNodes/validator'

/**
 * Workstream C (safe slice): a custom (user) node now flows through the SAME `defineNode` assembly
 * as a built-in, so it can declare the optional NodeSpec-level fields (`models`, `deferred`)
 * and tap the declarative `models:` subsystem — while the trust boundary is unchanged (trust stamped
 * by origin, `component` still stripped, custom `ui` still Tier-A).
 */

// A minimal, valid custom-node definition (all required NodeDefinition fields).
function baseDef(extra: Record<string, unknown> = {}) {
  return {
    id: 'user-thing',
    name: 'User Thing',
    version: '1.0.0',
    category: 'custom',
    description: 'a user node',
    icon: 'box',
    platforms: ['web'],
    inputs: [{ id: 'in', type: 'number', label: 'In' }],
    outputs: [{ id: 'out', type: 'number', label: 'Out' }],
    controls: [],
    ...extra,
  }
}
const CODE = 'export default (ctx) => new Map([["out", 42]])'

describe('validateSpecExtras', () => {
  it('returns empty for a definition with no spec-level fields', () => {
    expect(validateSpecExtras(baseDef())).toEqual({})
  })

  it('coerces deferred to a boolean, validates models, and ignores an old file\'s pure', () => {
    const extras = validateSpecExtras(baseDef({ pure: true, deferred: 1, models: [{ task: 'object-detection' }] }))
    expect('pure' in extras).toBe(false)
    expect(extras.deferred).toBe(true)
    expect(extras.models).toEqual([{ task: 'object-detection' }])
  })

  it('accepts a models entry with selectable and rejects a malformed one', () => {
    expect(validateSpecExtras(baseDef({ models: [{ task: 't', selectable: false }] })).models)
      .toEqual([{ task: 't', selectable: false }])
    expect(() => validateSpecExtras(baseDef({ models: [{}] }))).toThrow(ValidationError)
    expect(() => validateSpecExtras(baseDef({ models: 'nope' }))).toThrow(ValidationError)
    expect(() => validateSpecExtras(baseDef({ models: [{ task: 't', selectable: 'yes' }] }))).toThrow(ValidationError)
  })
})

vi.mock('@/services/database', async (original) => ({
  ...await original<object>(),
  customNodeStorage: { all: async () => [], ids: async () => [], save: async () => {} },
}))

describe('CustomNodeLoader convergence on defineNode', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    await getCustomNodeLoader().initialize()
  })
  const add = (definition: { id: string }) =>
    getCustomNodeLoader().add({ definition, checked: definition as never, executor: { file: 'executor.js', source: CODE }, uses: [], elsewhere: false })

  it('routes a models-declaring custom node through defineNode → derived standardized outputs', async () => {
    await add(baseDef({ models: [{ task: 'object-detection' }] }))

    const def = useNodesStore().getDefinition('user-thing')
    expect(def).toBeTruthy()
    const outIds = def!.outputs.map((p) => p.id)
    // the declared output plus the model-derived standardized outputs
    expect(outIds).toContain('out')
    expect(outIds).toEqual(expect.arrayContaining(['loading', 'progress', 'done', 'error']))
    // trust is stamped by origin (web import → community), never from author input
    expect(def!.trust).toBe('community')
  })

  it('leaves a plain custom node (no spec extras) behaviorally unchanged', async () => {
    await add(baseDef())

    const def = useNodesStore().getDefinition('user-thing')
    expect(def!.outputs.map((p) => p.id)).toEqual(['out']) // no derived outputs appended
    expect(def!.trust).toBe('community')
  })

  it('threads the deferred hint into engine.registerExecutor (the load-bearing wiring)', async () => {
    const spy = vi.spyOn(getExecutionEngine(), 'registerExecutor')

    // an old file that still declares pure loads, and pure is dropped
    await add(baseDef({ pure: true, deferred: true }))
    expect(spy).toHaveBeenLastCalledWith('user-thing', expect.any(Function), { deferred: true })

    // a plain node doesn't opt in (falsy → the engine clears any prior opt-in)
    await add(baseDef())
    expect(spy).toHaveBeenLastCalledWith('user-thing', expect.any(Function), { deferred: undefined })

    spy.mockRestore()
  })
})
