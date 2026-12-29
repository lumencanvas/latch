import { describe, it, expect } from 'vitest'
import { globSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { colocatedNodeIds } from '@/registry/nodeRegistry'
import { allNodes } from '@/registry'

/**
 * The registry is every `registry/<cat>/<id>/node.ts` (or a family's `nodes.ts`). A file with no valid
 * default export, or an id used twice, throws as it loads (see collectSpecs' own tests), so getting
 * here is the test of that.
 */
describe('the node registry', () => {
  it('has a node for every node.ts, each id once', () => {
    const folders = globSync('src/renderer/registry/*/*/node.ts', { cwd: resolve(__dirname, '../../..') }).map((f) => basename(dirname(f)))
    const ids = new Set(colocatedNodeIds)
    expect(folders.length).toBeGreaterThan(300)
    expect(folders.filter((id) => !ids.has(id))).toEqual([]) // a folder is named after its node
    expect(allNodes.map((d) => d.id)).toEqual([...ids])
  })
})
