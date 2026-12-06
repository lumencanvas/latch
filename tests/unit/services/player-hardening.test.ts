/**
 * The standalone player after its cold review: secrets inside text, old storage pruned, the
 * Control Panel loaded from the link, and boot never reaching the database by a static import.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync, existsSync } from 'fs'
import { resolve, dirname } from 'path'
import { setActivePinia, createPinia } from 'pinia'
import { scrubTextSecrets } from '@/utils/secretControls'
import { prunePlayerStorage, RECENT_KEY, KEEP_PLAYED } from '@/services/player/prune'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useControlPanelStore } from '@/stores/controlPanel'
import { makePlayerShare } from '@/services/player/share'
import { decodePayload } from '@/services/player/payload'
import { loadPlayerFlow, readPlayerFlow } from '@/player/session'

describe('secrets inside text', () => {
  it('takes out logins, key parameters, webhooks, auth headers and bearer tokens, and leaves the rest', () => {
    const cases: Array<[string, string]> = [
      ['https://ann:hunter2@api.example.com/v1', 'https://api.example.com/v1'],
      ['mqtt://bob:pw@broker.example.org:1883', 'mqtt://broker.example.org:1883'],
      ['https://api.weather.example/data?q=Paris&appid=abc123&units=metric', 'https://api.weather.example/data?q=Paris&appid=&units=metric'],
      ['https://x.example/?api_key=SECRET', 'https://x.example/?api_key='],
      ['https://hooks.slack.com/services/T000/B000/XXXX', 'https://hooks.slack.com/services/'],
      ['https://discord.com/api/webhooks/123/abcDEF', 'https://discord.com/api/webhooks/'],
      ['{"Authorization": "Bearer abc.def.ghi"}', '{"Authorization": "Bearer "}'],
      ['curl -H "x: y" token Bearer sk_live_1234567890', 'curl -H "x: y" token Bearer '],
    ]
    for (const [input, expected] of cases) expect(scrubTextSecrets(input).text, input).toBe(expected)
    expect(scrubTextSecrets('https://example.com/a?page=2 and plain words').count).toBe(0)
  })

  it('a player link carries none of them, keeps code as written, and says so', () => {
    setActivePinia(createPinia())
    const nodes = useNodesStore()
    nodes.register({ id: 'http', name: 'HTTP', version: '1', category: 'connectivity', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [{ id: 'url', type: 'text', label: 'URL', default: '' }] } as unknown as NodeDefinition)
    nodes.register({ id: 'function', name: 'Function', version: '1', category: 'code', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [{ id: 'code', type: 'code', label: 'Code', default: '' }] } as unknown as NodeDefinition)
    const flows = useFlowsStore()
    const id = flows.createFlow('Weather').id
    flows.setActiveFlow(id)
    flows.addNode('http', { x: 0, y: 0 }, { url: 'https://api.example.com/?appid=k3y' })
    flows.addNode('function', { x: 0, y: 0 }, { code: 'const k = "https://x.example/?token=t0k"' })
    const s = makePlayerShare(id)!
    const json = decodePayload(s.url.slice(s.url.indexOf('#')))
    expect(json).not.toContain('k3y')
    expect(json).toContain('t0k') // code is never rewritten
    expect([s.scrubbed, s.codeNodes]).toEqual([1, 1])
    expect(flows.activeFlow!.nodes[0].data.url).toBe('https://api.example.com/?appid=k3y') // the flow keeps it
  })
})

describe('player storage pruning', () => {
  const memory = () => {
    const m = new Map<string, string>()
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m } as unknown as Storage & { m: Map<string, string> }
  }

  it('keeps the most recent player databases and deletes older ones, never the library', async () => {
    const store = memory()
    const names = Array.from({ length: KEEP_PLAYED + 3 }, (_, i) => `latch-play-${String(i).padStart(32, '0')}`)
    const deleted: string[] = []
    const idb = { deleteDatabase: (n: string) => { deleted.push(n); return {} as IDBOpenDBRequest }, databases: async () => [...names, 'latch', 'hopper-saves'].map((name) => ({ name })) }
    for (const n of names) await prunePlayerStorage(n, { deleteDatabase: () => ({} as IDBOpenDBRequest) }, store)
    const dropped = await prunePlayerStorage(names[names.length - 1], idb, store)
    expect(dropped).toEqual(names.slice(0, 3)) // the three oldest
    expect(deleted).not.toContain('latch')
    expect(JSON.parse(store.getItem(RECENT_KEY)!)).toHaveLength(KEEP_PLAYED)
  })

  it("deletes an older played flow's character memories with its database, never the library's", async () => {
    const store = memory()
    const names = Array.from({ length: KEEP_PLAYED + 1 }, (_, i) => `latch-play-${String(i).padStart(32, '0')}`)
    for (const n of names) await prunePlayerStorage(n, { deleteDatabase: () => ({} as IDBOpenDBRequest) }, store)
    const oldest = `hackbuild-memory:${names[0]}:f1:n1:Boxy`
    const newest = `hackbuild-memory:${names[names.length - 1]}:f1:n1:Boxy`
    const library = 'hackbuild-memory:latch:f1:n1:Boxy'
    const deleted: string[] = []
    const idb = {
      deleteDatabase: (n: string) => { deleted.push(n); return {} as IDBOpenDBRequest },
      databases: async () => [...names, oldest, newest, library].map((name) => ({ name })),
    }
    await prunePlayerStorage(names[names.length - 1], idb, store)
    expect(deleted.sort()).toEqual([names[0], oldest].sort())
  })
})

describe('the player loads the Control Panel from the link', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it("shows the author's exposed controls and layout, and none of this browser's old panel entries", async () => {
    useNodesStore().register({ id: 'knob', name: 'Knob', version: '1', category: 'inputs', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [{ id: 'value', type: 'slider', label: 'Value', default: 0 }] } as unknown as NodeDefinition)
    const flows = useFlowsStore()
    const ui = useControlPanelStore()
    const id = flows.createFlow('Panel').id
    flows.setActiveFlow(id)
    const n = flows.addNode('knob', { x: 0, y: 0 }, {})!
    ui.exposeControl(n.id, 'value', 'Value')
    const json = decodePayload(makePlayerShare(id)!.url.split('#')[1])

    setActivePinia(createPinia()) // the player page
    localStorage.setItem('clasp-exposed-controls', JSON.stringify([{ id: 'old', nodeId: 'someone-else', controlId: 'x' }]))
    useNodesStore().register({ id: 'knob', name: 'Knob', version: '1', category: 'inputs', description: '', icon: 'x', platforms: ['web'], inputs: [], outputs: [], controls: [{ id: 'value', type: 'slider', label: 'Value', default: 0 }] } as unknown as NodeDefinition)
    await loadPlayerFlow(json, readPlayerFlow(json))
    expect(useControlPanelStore().exposedControls.map((c) => [c.nodeId, c.controlId])).toEqual([[n.id, 'value']])
  })
})

describe('player boot', () => {
  it('never reaches the database through a static import (it would open storage before scoping)', () => {
    const root = resolve(__dirname, '../../../src/renderer')
    const seen = new Set<string>()
    const resolveImport = (from: string, spec: string): string | null => {
      const base = spec.startsWith('@/') ? resolve(root, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null
      if (!base) return null // a package
      for (const f of [base, `${base}.ts`, `${base}/index.ts`]) if (existsSync(f) && !f.endsWith('/')) try { readFileSync(f); return f } catch { /* a directory */ }
      return null
    }
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const src = readFileSync(file, 'utf8')
      // Static imports only (`import … from '…'`, `import '…'`), not `import('…')` or `import type`.
      for (const m of src.matchAll(/^import\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
        const next = resolveImport(file, m[1])
        if (next) walk(next)
      }
    }
    walk(resolve(root, 'main.ts'))
    walk(resolve(root, 'player/boot.ts'))
    const reached = [...seen].map((f) => f.slice(root.length + 1))
    expect(reached).toContain('services/storageScope.ts')
    expect(reached).not.toContain('services/database.ts')
    expect(reached.filter((f) => f.startsWith('stores/'))).toEqual([])
    vi.restoreAllMocks()
  })
})
