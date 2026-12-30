import { describe, expect, it } from 'vitest'
import { globSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { flowSnippets } from '@/data/flow-snippets'
import { allNodes } from '@/registry'

/** Each tutorial in docs/tutorials/ ends in a flow the app has, and names nodes as the app does. */
const ROOT = resolve(__dirname, '../../..')
const pages = globSync('docs/tutorials/*.md', { cwd: ROOT }).filter((f) => !f.endsWith('README.md')).sort()
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')
const linked = (text: string) => [...text.matchAll(/latch\.design\/\?example=([\w-]+)/g)].map(([, id]) => id)
const flow = new Map(flowSnippets.map((s) => [s.id, s]))
/** A lesson that carries on from another, whose nodes are down already. */
const CARRIES_ON: Record<string, string> = { 'make-it-move': 'first-picture', synth: 'first-sound', '3d-2-light': '3d-1-shape' }
const nameOf = new Map(allNodes.map((d) => [d.id, d.name]))

describe('tutorials', () => {
  it.each(pages)('%s links to its finished flow, and puts down every node in it', (page) => {
    const text = read(page)
    const ids = linked(text)
    expect(ids.length).toBeGreaterThan(0)
    expect(ids.filter((id) => !flow.has(id))).toEqual([])
    const nodes = new Set(ids.flatMap((id) => flow.get(id)!.nodes.map((n) => nameOf.get(n.type) ?? n.type)))
    const before = CARRIES_ON[basename(page, '.md')]
    const said = before ? text + read(`docs/tutorials/${before}.md`) : text
    expect([...nodes].filter((name) => !said.replaceAll('\n   ', ' ').includes(`**${name}**`))).toEqual([])
  })

  it('has a page for every tutorial flow', () => {
    const all = new Set(pages.flatMap((page) => linked(read(page))))
    expect(flowSnippets.filter((s) => s.persona === 'Tutorials' && !all.has(s.id)).map((s) => s.id)).toEqual([])
  })
})
