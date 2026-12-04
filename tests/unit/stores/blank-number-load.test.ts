/**
 * A number control saved blank (`''`) loads unset, from a file and from the browser store, so the
 * node shows and runs its default and a scene takes the default: files and player links from
 * 1.9–1.10.1 blanked the LLM nodes' Max Tokens as a "secret". A blank text stays blank.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const db = vi.hoisted(() => new Map<string, Record<string, unknown>>())
vi.mock('@/services/database', () => ({
  flowStorage: {
    getAll: async () => [...db.values()].map((f) => JSON.parse(JSON.stringify(f))),
    getById: async (id: string) => (db.has(id) ? JSON.parse(JSON.stringify(db.get(id))) : undefined),
    save: async (flow: { id: string }) => { db.set(flow.id, JSON.parse(JSON.stringify(flow))) },
    delete: async (id: string) => { db.delete(id) },
  },
  settingsStorage: { get: async () => undefined, save: async () => {}, getDefaults: () => ({}) },
  initializeDatabase: async () => {},
}))

import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { usePersistence } from '@/composables/usePersistence'

beforeEach(() => {
  db.clear()
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
})

const llm = { maxTokens: '', temperature: 0.7, system: '' }

describe('a number saved blank loads unset', () => {
  it('from a file', () => {
    const flows = useFlowsStore()
    const file = { format: 'latch-flow', formatVersion: 2, flow: { id: 'F', name: 'Chat', nodes: [{ id: 'l', type: 'llm', version: 1, controls: llm }], edges: [] } }
    const flow = flows.importFlow(JSON.stringify(file))!
    const data = flow.nodes[0].data
    expect('maxTokens' in data).toBe(false)
    expect(data).toMatchObject({ temperature: 0.7, system: '' })
  })

  it('from the browser store', async () => {
    db.set('F', {
      id: 'F', name: 'Chat', description: '', edges: [], createdAt: new Date(), updatedAt: new Date(), open: true,
      nodes: [{ id: 'l', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'llm', ...llm }, nodeVersion: 1 }],
    })
    await usePersistence().initialize()
    const data = useFlowsStore().getFlowById('F')!.nodes[0].data
    expect('maxTokens' in data).toBe(false)
    expect(data).toMatchObject({ temperature: 0.7, system: '' })
  })
})
