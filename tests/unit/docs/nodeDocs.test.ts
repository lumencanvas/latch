import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'
import { nodeSpecs } from '@/registry/nodeRegistry'
import { categoryMeta } from '@/stores/nodes'
import { generateNodeDocs } from '@/utils/nodeDocs'

/**
 * docs/nodes is generated from the node definitions (node parity plan, E6). A failure here means
 * a definition changed without the docs: run `npm run docs:nodes` (this file with `-u`) and
 * commit the result. Hand-written intros, outros and `notes:` blocks are kept.
 */
const DOCS = resolve(__dirname, '../../../docs/nodes')

const files = Object.fromEntries(
  readdirSync(DOCS).filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(resolve(DOCS, f), 'utf8')]),
)

const { files: generated, warnings } = generateNodeDocs({
  nodes: allNodes.map((definition) => ({
    definition,
    pure: nodeSpecs[definition.id]?.pure,
    deferred: nodeSpecs[definition.id]?.deferred,
  })),
  categories: Object.entries(categoryMeta).map(([id, m]) => ({ id, label: m.label, icon: String(m.icon), color: m.color })),
  files,
})

describe('docs/nodes is up to date with the node definitions (npm run docs:nodes)', () => {
  it('drops no hand-written notes', () => {
    expect(warnings).toEqual([])
  })

  it('documents every node exactly once', () => {
    const ids = Object.entries(generated)
      .filter(([f]) => f !== 'README.md')
      .flatMap(([, text]) => [...text.matchAll(/^\| \*\*ID\*\* \| `([^`]+)` \|$/gm)].map((m) => m[1]))
    expect(ids.sort()).toEqual(allNodes.map((n) => n.id).sort())
  })

  for (const [file, text] of Object.entries(generated)) {
    it(`${file}${existsSync(resolve(DOCS, file)) ? '' : ' (new)'}`, async () => {
      await expect(text).toMatchFileSnapshot(resolve(DOCS, file))
    })
  }
})
