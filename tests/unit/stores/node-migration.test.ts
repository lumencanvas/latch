import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const db = new Map<string, { id: string } & Record<string, unknown>>()
vi.mock('@/services/database', () => ({
  flowStorage: {
    getAll: async () => [...db.values()].map((f) => JSON.parse(JSON.stringify(f))),
    getById: async (id: string) => db.get(id),
    save: async (flow: { id: string }) => { db.set(flow.id, JSON.parse(JSON.stringify(flow))) },
    delete: async (id: string) => { db.delete(id) },
  },
  settingsStorage: { get: async () => undefined, save: async () => {}, getDefaults: () => ({}) },
  initializeDatabase: async () => {},
}))

import { useFlowsStore, migrateStoredNode } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { usePersistence } from '@/composables/usePersistence'
import { setNodeMigrationSource } from '@/services/nodeMigrations'

// A node at data version 2: version 1 called its control `old`, version 2 calls it `speed`.
const def = {
  id: 'mig-probe', name: 'Probe', version: '1', category: 'debug', description: '', icon: 'x', platforms: ['web'],
  inputs: [], outputs: [], controls: [{ id: 'speed', type: 'number', label: 'Speed', default: 1 }],
} as unknown as NodeDefinition
const migrate = vi.fn((data: Record<string, unknown>, from: number) => {
  if (from < 2 && 'old' in data) { const { old, ...rest } = data; return { ...rest, speed: old } }
  return data
})

const v1Doc = (version?: number) => ({
  format: 'latch-flow', formatVersion: 2,
  flow: {
    id: 'F1', name: 'Old', kind: 'main', edges: [],
    nodes: [
      { id: 'n1', type: 'mig-probe', ...(version ? { version } : {}), controls: { old: 7 } },
      { id: 'n2', type: 'gone-plugin', version: 3, controls: { a: 1 } },
    ],
  },
  layout: { nodes: { n1: { x: 0, y: 0 }, n2: { x: 0, y: 0 } } },
})

let flows: ReturnType<typeof useFlowsStore>
beforeEach(() => {
  db.clear()
  migrate.mockClear()
  setActivePinia(createPinia())
  useNodesStore().register(def)
  setNodeMigrationSource((t) => (t === 'mig-probe' ? { version: 2, migrate } : undefined))
  flows = useFlowsStore()
})
afterEach(() => setNodeMigrationSource(null))

const nodeData = (flowId: string, id: string) => flows.getFlowById(flowId)!.nodes.find((n) => n.id === id)!.data as Record<string, unknown>

describe('per-node migration, from a file', () => {
  it('upgrades old node data on import and saves it at the current version', () => {
    const report = flows.importFlows(JSON.stringify(v1Doc(1)), { codePolicy: 'trust' })
    expect(report.migrated).toBe(1)
    const id = report.flowIds![0]
    expect(nodeData(id, 'n1')).toMatchObject({ speed: 7 })
    expect(nodeData(id, 'n1')).not.toHaveProperty('old')
    expect(migrate).toHaveBeenCalledWith({ old: 7 }, 1)

    const out = JSON.parse(flows.exportFlow(id))
    const n1 = out.flow.nodes.find((n: { id: string }) => n.id === 'n1')
    expect([n1.version, n1.controls]).toEqual([2, { speed: 7 }])
  })

  it('treats a node with no version as version 1, and leaves current data alone', () => {
    const a = flows.importFlows(JSON.stringify(v1Doc()), { codePolicy: 'trust' })
    expect(nodeData(a.flowIds![0], 'n1')).toMatchObject({ speed: 7 })
    migrate.mockClear()
    const current = v1Doc(2)
    current.flow.nodes[0].controls = { speed: 3 } as never
    const b = flows.importFlows(JSON.stringify(current), { codePolicy: 'trust' })
    expect(b.migrated).toBe(0)
    expect(migrate).not.toHaveBeenCalled()
  })

  it("keeps an unknown type's saved version through a round trip (it migrates from there once known)", () => {
    const id = flows.importFlows(JSON.stringify(v1Doc(1)), { codePolicy: 'trust' }).flowIds![0]
    const n2 = JSON.parse(flows.exportFlow(id)).flow.nodes.find((n: { id: string }) => n.id === 'n2')
    expect([n2.version, n2.controls]).toEqual([3, { a: 1 }])
  })
})

describe('per-node migration, in the browser store', () => {
  it('stamps each saved node with its data version', async () => {
    const { saveFlow } = usePersistence()
    const flow = flows.createFlow('Stamped')
    flows.addNode('mig-probe', { x: 0, y: 0 }, { speed: 2 })
    await saveFlow(flow.id)
    expect((db.get(flow.id)!.nodes as Array<{ nodeVersion: number }>)[0].nodeVersion).toBe(2)
  })

  it('upgrades nodes saved before (no stamp = version 1) when flows load', async () => {
    db.set('old', {
      id: 'old', name: 'Saved in 1.7', description: '', edges: [], createdAt: new Date(), updatedAt: new Date(),
      nodes: [{ id: 'n1', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'mig-probe', label: 'Probe', old: 9 } }],
    })
    await usePersistence().loadFlows()
    expect(nodeData('old', 'n1')).toMatchObject({ nodeType: 'mig-probe', label: 'Probe', speed: 9 })
    expect(nodeData('old', 'n1')).not.toHaveProperty('old')
  })

  it("doesn't migrate twice, or touch placeholders and reserved keys", () => {
    const current = { data: { nodeType: 'mig-probe', speed: 1 }, nodeVersion: 2 }
    expect(migrateStoredNode(current)).toBe(current)
    const placeholder = { data: { nodeType: 'mig-probe', _unknownType: true, old: 1 } }
    expect(migrateStoredNode(placeholder)).toBe(placeholder)
    const sneaky = vi.fn(() => ({ nodeType: 'function', label: 'x', speed: 1 }))
    setNodeMigrationSource(() => ({ version: 2, migrate: sneaky }))
    expect(migrateStoredNode({ data: { nodeType: 'mig-probe', label: 'Probe', old: 1 } }).data).toEqual({ nodeType: 'mig-probe', label: 'Probe', speed: 1 })
  })
})

describe('per-node migration, edge cases (1.8.0 audit item 6)', () => {
  const stored = (nodes: unknown[]) => db.set('S', { id: 'S', name: 'Stored', description: '', edges: [], createdAt: new Date(), updatedAt: new Date(), nodes })

  it('turns a stored placeholder back into its node once the type exists, migrating from its saved version', async () => {
    stored([{
      id: 'n1', type: 'custom', position: { x: 0, y: 0 }, nodeVersion: 1,
      data: { nodeType: 'mig-probe', label: 'Unknown: mig-probe', _unknownType: true, _savedVersion: 1, _dynamicInputs: [{ id: 'x', type: 'any', label: 'x' }], old: 5 },
    }])
    await usePersistence().loadFlows()
    expect(nodeData('S', 'n1')).toEqual({ nodeType: 'mig-probe', label: 'Probe', speed: 5 })
    await usePersistence().saveFlow('S')
    expect((db.get('S')!.nodes as Array<{ nodeVersion: number }>)[0].nodeVersion).toBe(2)
  })

  it('gives a stored node whose type has gone ports for its wires, and keeps its version', async () => {
    db.set('S', {
      id: 'S', name: 'Stored', description: '', createdAt: new Date(), updatedAt: new Date(),
      nodes: [{ id: 'n1', type: 'custom', position: { x: 0, y: 0 }, nodeVersion: 3, data: { nodeType: 'was-custom', label: 'Mine', speed: 5 } }],
      edges: [{ id: 'e1', source: 'n1', sourceHandle: 'out', target: 'n1', targetHandle: 'in' }],
    })
    await usePersistence().loadFlows()
    const port = (id: string) => [{ id, type: 'any', label: id }]
    expect(nodeData('S', 'n1')).toEqual({
      nodeType: 'was-custom', label: 'Mine', speed: 5, _unknownType: true, _savedVersion: 3, _dynamicInputs: port('in'), _dynamicOutputs: port('out'),
    })
  })

  it('migrates a stored node that has only node.type (no data.nodeType)', async () => {
    stored([{ id: 'n1', type: 'mig-probe', position: { x: 0, y: 0 }, data: { label: 'Probe', old: 4 } }])
    await usePersistence().loadFlows()
    expect(nodeData('S', 'n1')).toMatchObject({ nodeType: 'mig-probe', speed: 4 })
    expect(nodeData('S', 'n1')).not.toHaveProperty('old')
  })

  it('keeps the version of data saved by a newer LATCH, in the store and in files', async () => {
    stored([{ id: 'n1', type: 'custom', position: { x: 0, y: 0 }, nodeVersion: 3, data: { nodeType: 'mig-probe', label: 'Probe', speed: 2, fromTheFuture: true } }])
    await usePersistence().loadFlows()
    expect(migrate).not.toHaveBeenCalled()
    flows.getFlowById('S')!.dirty = true
    await usePersistence().saveFlow('S')
    expect((db.get('S')!.nodes as Array<{ nodeVersion: number }>)[0].nodeVersion).toBe(3)
    const n1 = JSON.parse(flows.exportFlow('S')).flow.nodes[0]
    expect(n1.version).toBe(3)
    expect(n1.controls).toEqual({ speed: 2, fromTheFuture: true }) // the version mark isn't a control

    // `n1` is open (flow S), so the imported copy's node has a new id: find it by type.
    const id = flows.importFlows(JSON.stringify(v1Doc(3)), { codePolicy: 'trust' }).flowIds![0]
    expect(JSON.parse(flows.exportFlow(id)).flow.nodes.find((n: { type: string }) => n.type === 'mig-probe').version).toBe(3)
  })

  it("doesn't save a placeholder's \"Unknown: …\" label as a rename", () => {
    const id = flows.importFlows(JSON.stringify(v1Doc(1)), { codePolicy: 'trust' }).flowIds![0]
    expect(JSON.parse(flows.exportFlow(id)).layout.nodes.n2.label).toBeUndefined()
  })
})


describe('initial data for new nodes', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => setNodeMigrationSource(null))

  it("starts a new node with its type's initial data, under what its creator passes", () => {
    setNodeMigrationSource((type) => (type === 'seeded' ? { initialData: () => ({ list: [1, 2], mode: 'a' }) } : undefined))
    const flows = useFlowsStore()
    flows.createFlow('Init')
    const a = flows.addNode('seeded', { x: 0, y: 0 }, { mode: 'b' })!
    expect(a.data).toMatchObject({ list: [1, 2], mode: 'b', nodeType: 'seeded' })
    const b = flows.addNode('seeded', { x: 0, y: 0 })!
    expect(b.data.list).not.toBe(a.data.list) // each node its own copy
    expect(flows.addNode('plain', { x: 0, y: 0 })!.data).toEqual({ nodeType: 'plain' })
  })
})

describe('a migrate() that throws', () => {
  beforeEach(() => {
    migrate.mockImplementation(() => { throw new Error('bug in migrate') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { vi.mocked(console.error).mockRestore(); migrate.mockReset() })

  it('keeps an imported node as saved, at its old version, and imports the rest', () => {
    const report = flows.importFlows(JSON.stringify(v1Doc(1)), { codePolicy: 'trust' })
    expect(report.success).toBe(true)
    const id = flows.flows[0].id
    expect(nodeData(id, 'n1').old).toBe(7) // as saved, not lost
    expect(nodeData(id, 'n1')._savedVersion).toBe(1) // migrates once the node's code is fixed
  })

  it('keeps a stored node as saved instead of stopping the load', () => {
    const node = { id: 'n1', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: 'mig-probe', old: 7 }, nodeVersion: 1 }
    const out = migrateStoredNode(node as never)
    expect((out.data as Record<string, unknown>).old).toBe(7)
    expect(out.nodeVersion).toBe(1)
  })

  it('saves such a node at its old version, so a fixed migrate() still runs', async () => {
    const { versionToSave } = await import('@/services/nodeMigrations')
    expect(versionToSave('mig-probe', { old: 7, _savedVersion: 1 })).toBe(1)
    expect(versionToSave('mig-probe', { speed: 7 })).toBe(2)
    expect(versionToSave('mig-probe', { speed: 7, _savedVersion: 5 })).toBe(5) // from a newer LATCH
  })
})

