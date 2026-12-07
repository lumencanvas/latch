import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'
import { nodeSpecs } from '@/registry/nodeRegistry'
import { categoryMeta, type DataType, type NodeDefinition } from '@/stores/nodes'
import { flowSnippets } from '@/data/flow-snippets'
import { areTypesCompatible } from '@/utils/connections'
import { NODE_REQUIREMENT_IDS } from '@/utils/platform'
import { FORMAT_VERSION, parseEndpoint, validateDocument, type LatchFlowDoc } from '@/services/fileFormat'
import { REQUIREMENT_TEXT, generateLlmReference, generateLlmsIndex, snippetToDoc } from '@/utils/llmReference'

/**
 * The public LLM reference (node parity plan, 1.5) is generated from the node definitions. A
 * failure here means a definition changed without the reference: run `npm run docs:llm` (this
 * file with `-u`) and commit the result. The examples in it must load in LATCH exactly as written.
 */
const ROOT = resolve(__dirname, '../../..')

/** Small, varied, complete flows from the gallery; no long GLSL. */
const EXAMPLE_IDS = ['lfo-scope', 'value-threshold', 'neon-static', 'light-painter', 'restless-shapes', 'endless-melody', 'audio-reactive', 'spinning-torus-3d']

const DATA_TYPES: DataType[] = ['trigger', 'number', 'string', 'boolean', 'audio', 'video', 'texture', 'data', 'array', 'any', 'scene3d', 'object3d', 'geometry3d', 'material3d', 'camera3d', 'light3d', 'transform3d', 'device', 'physics']

const byId = new Map<string, NodeDefinition>(allNodes.map((d) => [d.id, d]))
const examples = EXAMPLE_IDS.map((id) => {
  const s = flowSnippets.find((x) => x.id === id)
  if (!s) throw new Error(`example snippet "${id}" is gone: pick another for the LLM reference`)
  return { id, title: s.name, description: s.description, doc: snippetToDoc(s, FORMAT_VERSION, (t) => nodeSpecs[t]?.version ?? 1) }
})

const input = {
  nodes: allNodes.map((definition) => ({ definition, requires: nodeSpecs[definition.id]?.requires as string[] | undefined, version: nodeSpecs[definition.id]?.version })),
  categories: Object.entries(categoryMeta).map(([id, m]) => ({ id, label: m.label })),
  dataTypes: DATA_TYPES,
  compatible: (a: string, b: string) => areTypesCompatible(a as DataType, b as DataType),
  requirements: REQUIREMENT_TEXT,
  examples,
  formatVersion: FORMAT_VERSION,
  siteUrl: 'https://latch.design',
}
const full = generateLlmReference(input)

/** Loads as LATCH would: known types, real ports at both ends, compatible types. */
function checkLoads(doc: LatchFlowDoc, label: string) {
  const dynamic = (nodeId: string) => (doc.flow.nodes.find((n) => n.id === nodeId)?.controls._dynamicInputs ?? []) as Array<{ id: string; type: string }>
  const report = validateDocument(doc, {
    isKnownType: (t) => byId.has(t),
    hasPort: (t, port, dir) => !!(dir === 'in' ? byId.get(t)!.inputs : byId.get(t)!.outputs).some((p) => p.id === port),
  })
  expect(report.errors, label).toEqual([])
  expect(report.unknownNodeIds, label).toEqual([])
  // Dynamic shader inputs aren't in the definition; everything else must resolve.
  const dropped = report.droppedEdgeIds.filter((id) => {
    const e = doc.flow.edges.find((x) => x.id === id)!
    const to = parseEndpoint(e.to)
    return !dynamic(to.node).some((p) => p.id === to.port)
  })
  expect(dropped, label).toEqual([])
  for (const e of doc.flow.edges) {
    const from = parseEndpoint(e.from)
    const to = parseEndpoint(e.to)
    const fromType = byId.get(doc.flow.nodes.find((n) => n.id === from.node)!.type)!.outputs.find((p) => p.id === from.port)?.type
    const toNode = doc.flow.nodes.find((n) => n.id === to.node)!
    const toType = byId.get(toNode.type)!.inputs.find((p) => p.id === to.port)?.type ?? dynamic(to.node).find((p) => p.id === to.port)?.type
    expect(areTypesCompatible(fromType as DataType, toType as DataType), `${label} ${e.from} → ${e.to}`).toBe(true)
  }
}

describe('LLM reference (npm run docs:llm)', () => {
  it('every example loads as written', () => {
    for (const e of examples) checkLoads(e.doc as unknown as LatchFlowDoc, e.id)
  })

  it('the format example in the intro loads as written', () => {
    const json = full.match(/```json\n([\s\S]*?)\n```/)![1]
    checkLoads(JSON.parse(json), 'intro example')
  })

  it('documents every node and every capability requirement', () => {
    for (const d of allNodes) expect(full, d.id).toContain(`### \`${d.id}\` (`)
    for (const r of NODE_REQUIREMENT_IDS) expect(REQUIREMENT_TEXT[r], r).toBeTruthy()
  })

  it('gives the data version of nodes past version 1 (a lower one would migrate their controls)', () => {
    const past1 = Object.values(nodeSpecs).filter((s) => (s.version ?? 1) > 1)
    expect(past1.length).toBeGreaterThan(0)
    for (const s of past1) {
      const block = full.slice(full.indexOf(`### \`${s.definition.id}\``)).split('\n### ')[0]
      expect(block).toContain(`Data version ${s.version}`)
    }
  })

  it('the README states the current node count', () => {
    const readme = readFileSync(resolve(ROOT, 'README.md'), 'utf8')
    expect(readme, 'update the counts in README.md').toContain(`${allNodes.length} built-in nodes`)
  })

  it('docs/LLM_REFERENCE.md', async () => {
    await expect(full).toMatchFileSnapshot(resolve(ROOT, 'docs/LLM_REFERENCE.md'))
  })

  it('public/llms-full.txt (served at /llms-full.txt)', async () => {
    await expect(full).toMatchFileSnapshot(resolve(ROOT, 'public/llms-full.txt'))
  })

  it('public/llms.txt (served at /llms.txt)', async () => {
    await expect(generateLlmsIndex(input)).toMatchFileSnapshot(resolve(ROOT, 'public/llms.txt'))
  })
})
