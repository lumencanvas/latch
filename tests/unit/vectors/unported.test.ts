/**
 * Every node is either native (`native/ported.json`) or listed in `native/unported.json` with what
 * it waits on, never both, so a node added to the app has to be sorted (the "done" of
 * docs/agents/plans/RUST_REMAINING_2026-12-15.md §2).
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const read = <T>(file: string): T => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as T
const registry = path.resolve('src/renderer/registry')
const nodeIds = fs.readdirSync(registry, { withFileTypes: true })
  .filter((c) => c.isDirectory())
  .flatMap((c) => fs.readdirSync(path.join(registry, c.name), { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(registry, c.name, d.name, 'node.ts')))
    .map((d) => d.name))

describe('native coverage list', () => {
  const ported = read<string[]>('native/ported.json')
  const unported = read<{ waits: Record<string, string>; nodes: Record<string, { waits: string; why: string }> }>('native/unported.json')

  it('sorts every node into ported or unported, once', () => {
    const listed = [...ported, ...Object.keys(unported.nodes)]
    expect(new Set(listed).size).toBe(listed.length)
    expect([...listed].sort()).toEqual([...nodeIds].sort())
  })

  it('gives each unported node a known reason', () => {
    for (const [id, n] of Object.entries(unported.nodes)) {
      expect(unported.waits, id).toHaveProperty(n.waits)
      expect(n.why.length, id).toBeGreaterThan(0)
    }
  })
})
