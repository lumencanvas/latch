import { describe, expect, it } from 'vitest'
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flowSnippets } from '@/data/flow-snippets'
import { allNodes } from '@/registry'

/** Each tutorial in docs/tutorials/ ends in a flow the app has, and names nodes as the app does. */
const ROOT = resolve(__dirname, '../../..')
const pages = globSync('docs/tutorials/*.md', { cwd: ROOT }).filter((f) => !f.endsWith('README.md')).sort()
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')
const linked = (text: string) => [...text.matchAll(/latch\.design\/\?example=([\w-]+)/g)].map(([, id]) => id)
const flow = new Map(flowSnippets.map((s) => [s.id, s]))
const nameOf = new Map(allNodes.map((d) => [d.id, d.name]))

describe('tutorials', () => {
  it.each(pages)('%s links to its finished flow, and puts down every node in it', (page) => {
    const text = read(page)
    const ids = linked(text)
    expect(ids.length).toBeGreaterThan(0)
    expect(ids.filter((id) => !flow.has(id))).toEqual([])
    const nodes = new Set(ids.flatMap((id) => flow.get(id)!.nodes.map((n) => nameOf.get(n.type) ?? n.type)))
    // Part 2 of the 3D ones carries on from part 1, whose nodes are down already.
    const said = page.includes('3d-2') ? text + read('docs/tutorials/3d-1-shape.md') : text
    expect([...nodes].filter((name) => !said.replaceAll('\n   ', ' ').includes(`**${name}**`))).toEqual([])
  })

  it('has a page for every tutorial flow', () => {
    const all = new Set(pages.flatMap((page) => linked(read(page))))
    expect(flowSnippets.filter((s) => s.persona === 'Tutorials' && !all.has(s.id)).map((s) => s.id)).toEqual([])
  })
})
