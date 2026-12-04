/**
 * Saving in the order things really happen (W3 item 3; sweep #18): each flow keeps its own
 * connections whichever flow is open, a quick switch loads only the flow it lands on, another tab's
 * save arriving mid-save leaves memory as stored, and a delete isn't undone by a save already on
 * its way. The fake IndexedDB below can hold any read, write or delete until the test lets it go,
 * so each test forces the order it is about.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'

type Row = { id: string; name: string; connections?: unknown[] } & Record<string, unknown>
const io = vi.hoisted(() => {
  const db = new Map<string, Row>()
  const held = { get: new Set<string>(), save: new Set<string>(), del: new Set<string>() }
  const waiting: Array<{ kind: keyof typeof held; id: string; go: () => void }> = []
  const gate = (kind: keyof typeof held, id: string) =>
    held[kind].has(id) ? new Promise<void>((go) => waiting.push({ kind, id, go })) : Promise.resolve()
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
  return { db, held, waiting, gate, clone }
})
vi.mock('@/services/database', () => ({
  flowStorage: {
    getAll: async () => [...io.db.values()].map(io.clone),
    getById: async (id: string) => { await io.gate('get', id); return io.db.has(id) ? io.clone(io.db.get(id)) : undefined },
    save: async (flow: Row) => { const row = io.clone(flow); await io.gate('save', flow.id); io.db.set(flow.id, row) },
    delete: async (id: string) => { await io.gate('del', id); io.db.delete(id) },
  },
  settingsStorage: { get: async () => undefined, save: async () => {}, getDefaults: () => ({}) },
  initializeDatabase: async () => {},
}))
// The live connections: the open flow's MQTT brokers, CLASP routers and so on.
const conns = vi.hoisted(() => ({
  list: [] as unknown[],
  exportConnections() { return this.list },
  replaceConnections(c: unknown[]) { this.list = JSON.parse(JSON.stringify(c)) },
}))
vi.mock('@/stores/connections', () => ({ useConnectionsStore: () => conns }))

import { useFlowsStore } from '@/stores/flows'
import { usePersistence } from '@/composables/usePersistence'
import { __resetCrossTabForTest } from '@/services/crossTab'

/** Let one held operation go (the oldest for that id), then let everything it starts run. */
async function release(kind: 'get' | 'save' | 'del', id: string) {
  io.held[kind].delete(id)
  for (const w of io.waiting.filter((x) => x.kind === kind && x.id === id)) {
    io.waiting.splice(io.waiting.indexOf(w), 1)
    w.go()
  }
  await settle()
}
const settle = async () => { for (let i = 0; i < 20; i++) { await nextTick(); await Promise.resolve() } }
const broker = (name: string) => ({ id: `c-${name}`, name, protocol: 'mqtt', url: `mqtt://${name}` })
const row = (id: string, name: string, connections: unknown[] = []): Row =>
  ({ id, name, description: '', nodes: [], edges: [], createdAt: new Date(), updatedAt: new Date(), open: true, connections })

let flows: ReturnType<typeof useFlowsStore>
let persistence: ReturnType<typeof usePersistence>
beforeEach(async () => {
  io.db.clear()
  for (const s of Object.values(io.held)) s.clear()
  io.waiting.length = 0
  conns.list = []
  __resetCrossTabForTest()
  setActivePinia(createPinia())
  flows = useFlowsStore()
  io.db.set('A', row('A', 'Show A', [broker('a')]))
  io.db.set('B', row('B', 'Show B', [broker('b')]))
  io.db.set('C', row('C', 'Show C', [broker('c')]))
  persistence = usePersistence()
  await persistence.initialize()
  flows.setActiveFlow('A')
  await settle()
  expect(conns.list).toEqual([broker('a')])
})
afterEach(() => __resetCrossTabForTest())

describe("each flow keeps its own connections, whichever is open", () => {
  it('renaming or closing a flow that is not open', async () => {
    flows.renameFlow('B', 'Show B, renamed')
    await persistence.saveFlow('B')
    expect(io.db.get('B')).toMatchObject({ name: 'Show B, renamed', connections: [broker('b')] })
    for (const id of flows.closeFlow('C')) await persistence.saveFlow(id)
    expect(io.db.get('C')!.connections).toEqual([broker('c')])
    expect(io.db.get('A')!.connections).toEqual([broker('a')])
  })

  it('a new flow starts with none, and opening it shows none', async () => {
    const fresh = flows.createFlow('New')
    await persistence.saveFlow(fresh.id)
    await settle()
    expect(io.db.get(fresh.id)!.connections).toEqual([])
    expect(conns.list).toEqual([])
    expect(io.db.get('A')!.connections).toEqual([broker('a')])
  })

  it('a copy takes its original\'s, open or not', async () => {
    for (const from of ['A', 'B']) {
      const copy = flows.duplicateFlow(from)!
      flows.setActiveFlow(copy.id)
      await persistence.saveFlow(copy.id, { connectionsFrom: from })
      await settle()
      expect(io.db.get(copy.id)!.connections).toEqual([broker(from.toLowerCase())])
      expect(conns.list).toEqual([broker(from.toLowerCase())])
      flows.setActiveFlow('A')
      await settle()
    }
  })

  it('autosave of a flow changed in the background', async () => {
    flows.renameFlow('B', 'Show B, edited by the engine')
    flows.getFlowById('B')!.dirty = true
    await persistence.saveDirtyFlows()
    expect(io.db.get('B')!.connections).toEqual([broker('b')])
  })
})

describe('switching flows quickly', () => {
  it("loads only the flow it lands on, and doesn't save one flow's connections into another", async () => {
    io.held.get.add('B')
    flows.setActiveFlow('B')
    await settle()
    flows.setActiveFlow('C')
    await settle()
    expect(conns.list).toEqual([broker('c')])
    // B's read comes back late: it must not replace C's.
    await release('get', 'B')
    expect(conns.list).toEqual([broker('c')])
    // B changed while its connections were never live here: it keeps its own.
    flows.getFlowById('B')!.dirty = true
    await persistence.saveDirtyFlows()
    expect(io.db.get('B')!.connections).toEqual([broker('b')])
    expect(io.db.get('C')!.connections).toEqual([broker('c')])
  })

  it('saves the open flow with the live connections once they are its own', async () => {
    flows.setActiveFlow('B')
    await settle()
    conns.list = [broker('b'), broker('b2')] // added in the Connections panel
    await persistence.saveFlow('B')
    expect(io.db.get('B')!.connections).toEqual([broker('b'), broker('b2')])
  })
})

describe("another tab's save arriving while this tab is saving the same flow", () => {
  it('leaves this tab holding what is stored', async () => {
    const channel = new BroadcastChannel('latch-flows')
    io.held.save.add('A')
    flows.renameFlow('A', 'Show A, this tab')
    const saving = persistence.saveFlow('A')
    await settle()
    // The other tab writes its version and says so; this tab's write lands after it.
    io.db.set('A', { ...io.db.get('A')!, name: 'Show A, other tab' })
    channel.postMessage({ kind: 'saved', flowId: 'A' })
    await new Promise((r) => setTimeout(r, 30))
    await release('save', 'A')
    await saving
    await new Promise((r) => setTimeout(r, 30))
    channel.close()
    expect(io.db.get('A')!.name).toBe('Show A, this tab')
    expect(flows.getFlowById('A')!.name).toBe(io.db.get('A')!.name)
  })
})

describe('deleting a flow while a save of it is on its way', () => {
  it('a save already writing lands first; the delete still wins', async () => {
    io.held.save.add('B')
    flows.renameFlow('B', 'Show B, edited')
    flows.getFlowById('B')!.dirty = true
    const saving = persistence.saveDirtyFlows()
    await settle()
    const deleting = persistence.deleteFlow('B')
    await settle()
    await release('save', 'B')
    await Promise.all([saving, deleting])
    expect(io.db.has('B')).toBe(false)
    expect(flows.getFlowById('B')).toBeUndefined()
  })

  it('a save that starts once the delete has begun leaves it deleted, even landing last', async () => {
    io.held.del.add('B')
    io.held.save.add('B')
    flows.getFlowById('B')!.dirty = true
    const deleting = persistence.deleteFlow('B')
    await settle()
    const autosave = persistence.saveDirtyFlows()
    const save = persistence.saveFlow('B')
    await settle()
    await release('del', 'B')
    await deleting
    await release('save', 'B')
    await Promise.all([autosave, save])
    expect(io.db.has('B')).toBe(false)
  })
})
