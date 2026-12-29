/**
 * Where a built-in's executor is: in its node.ts, or in the TypeScript engine's package
 * (packages/engine-ts), never both and never neither.
 */
import { describe, expect, it } from 'vitest'
import { nodes } from '@latch/engine-ts'
import { nodeSpecs } from '@/registry/nodeRegistry'

describe('the TypeScript engine package', () => {
  it('has the executor of every built-in whose node.ts has none, and of no other', () => {
    const problems: string[] = []
    for (const [type, spec] of Object.entries(nodeSpecs)) {
      if (!spec.executor && !nodes[type]) problems.push(`${type}: no executor in its node.ts or in packages/engine-ts`)
      if (spec.executor && nodes[type]) problems.push(`${type}: an executor in its node.ts and one in packages/engine-ts`)
    }
    for (const type of Object.keys(nodes)) if (!nodeSpecs[type]) problems.push(`${type}: in packages/engine-ts, not in the registry`)
    expect(problems).toEqual([])
  })

  it("keeps the app's declaration of each node", () => {
    // Equal, not the same object: a node with `models` gets its model list in a copy.
    const other = Object.entries(nodes).filter(([type, n]) => JSON.stringify(n.definition) !== JSON.stringify(nodeSpecs[type]?.definition))
    expect(other.map(([type]) => type)).toEqual([])
  })

  it("mirrors the registry's folders", () => {
    const declared = new Set(Object.keys(import.meta.glob('/src/renderer/registry/*/*/node.ts')).map((f) => f.split('/registry/')[1].replace('/node.ts', '')))
    const kit = Object.keys(import.meta.glob('/packages/engine-ts/src/nodes/*/*.ts')).map((f) => f.split('/nodes/')[1].replace('.ts', ''))
    expect(kit.filter((f) => !declared.has(f))).toEqual([])
  })
})
