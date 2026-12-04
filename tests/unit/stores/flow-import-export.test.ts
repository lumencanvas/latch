/**
 * Importing and exporting through the flows store (REFACTOR_PLAN 3.1, characterization before moving
 * it to services/flowImportExport.ts): import reports word for word, where imported flows land and
 * which is active (merge, again, replace), refusals, the trust prompt, the file picker, the sample
 * flow, and what each export writes. Ids come from a counter, so the snapshots are exact.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setActivePinia, createPinia } from 'pinia'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'
import { setImportTrustResolver, resetImportTrustResolver } from '@/services/security/flowTrust'
import { downloadText } from '@/utils/download'

const ids = vi.hoisted(() => ({ n: 0 }))
vi.mock('nanoid', () => ({ nanoid: () => `n${++ids.n}` }))
vi.mock('@/utils/download', async (orig) => ({ ...(await orig<typeof import('@/utils/download')>()), downloadText: vi.fn() }))

let flows: ReturnType<typeof useFlowsStore>
function fresh() {
  setActivePinia(createPinia())
  const nodes = useNodesStore()
  for (const d of allNodes) if (!nodes.getDefinition(d.id)) nodes.register(d)
  flows = useFlowsStore()
}
beforeEach(() => {
  ids.n = 0
  fresh()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(downloadText).mockClear()
  resetImportTrustResolver()
  localStorage.clear()
})

const sub = {
  format: 'latch-flow', formatVersion: 2,
  flow: {
    id: 'SUB', name: 'Gain stage', kind: 'subflow',
    nodes: [
      { id: 'si', type: 'subflow-input', version: 1, controls: { portId: 'p1', portType: 'number', portName: 'Gain' } },
      { id: 'sm', type: 'multiply', version: 1, controls: { b: 3 } },
      { id: 'so', type: 'subflow-output', version: 1, controls: { portId: 'p2', portName: 'Out' } },
    ],
    edges: [
      { id: 'se1', from: 'si:value', to: 'sm:a' },
      { id: 'se2', from: 'sm:result', to: 'so:value' },
    ],
  },
  layout: { nodes: { si: { x: 50, y: 50 }, sm: { x: 200, y: 50 }, so: { x: 400, y: 50 } } },
}
const main = {
  format: 'latch-flow', formatVersion: 2,
  flow: {
    id: 'MAIN', name: 'Show', kind: 'main',
    nodes: [
      { id: 'sl', type: 'slider', version: 1, controls: { value: 0.25 } },
      { id: 'fn', type: 'function', version: 1, controls: { code: 'return { out: 1 }' } },
      { id: 'ws', type: 'bellows-workstation', version: 1, controls: {} },
      { id: 'gh', type: 'made-up-node', version: 1, controls: {} },
      { id: 'in', type: 'subflow', version: 1, controls: { subflowId: 'SUB' } },
      { id: 'http', type: 'http-request', version: 1, controls: { url: 'https://user:pw@example.com/?api_key=abc', password: 'x' } },
    ],
    edges: [
      { id: 'e1', from: 'sl:value', to: 'in:p1' },
      { id: 'e2', from: 'gh:out', to: 'sl:min' },
      { id: 'e3', from: 'nowhere:value', to: 'in:p1' },
    ],
  },
}
const file = (extra: Record<string, unknown> = { activeFlowId: 'MAIN' }) =>
  JSON.stringify({ format: 'latch-flow', formatVersion: 2, ...extra, exportedFlows: [main, sub] })

/** The library, without the clock. */
const library = () => ({
  active: flows.activeFlowId,
  flows: JSON.parse(JSON.stringify(flows.flows, (k, v) => (k === 'createdAt' || k === 'updatedAt' ? undefined : v))),
})

describe('importing', () => {
  it('a file merged into the library: the report, code disabled, where it lands', () => {
    flows.createFlow('Open')
    expect(flows.importFlows(file())).toMatchSnapshot('report')
    expect(library()).toMatchSnapshot('library')
  })

  it('the same file again: flows renamed "(imported)", subflow nodes follow, the file\'s active flow follows', () => {
    flows.importFlows(file(), { codePolicy: 'trust' })
    expect(flows.importFlows(file(), { codePolicy: 'trust' })).toMatchSnapshot('report')
    expect(library()).toMatchSnapshot('library')
  })

  it('replacing the library', () => {
    flows.createFlow('Gone')
    expect(flows.importFlows(file({}), { replace: true, codePolicy: 'trust' })).toMatchSnapshot('report')
    expect(library()).toMatchSnapshot('library')
  })

  it('which flow is active: the file\'s, else the one open, else the first', () => {
    const open = flows.createFlow('Open')
    flows.importFlows(file({}))
    expect(flows.activeFlowId).toBe(open.id)
    fresh()
    flows.importFlows(file({ activeFlowId: 'missing' }))
    expect(flows.activeFlowId).toBe('MAIN')
  })

  it('refusals leave the library as it was', () => {
    flows.createFlow('Open')
    const before = library()
    const dup = JSON.stringify({ ...main, flow: { ...main.flow, nodes: [...main.flow.nodes, main.flow.nodes[0]] } })
    const reports = [
      'not json',
      '{"a":1}',
      JSON.stringify({ format: 'latch-flow', formatVersion: 2, exportedFlows: [] }),
      dup,
      JSON.stringify({ ...main, formatVersion: 99 }),
    ].map((json) => flows.importFlows(json))
    expect(reports).toMatchSnapshot('reports')
    expect(library()).toEqual(before)
  })

  it('one flow (importFlow): a fresh flow id, active, code disabled unless trusted; null when refused', () => {
    const one = JSON.stringify(main)
    expect(flows.importFlow(one)!.nodes.find((n) => n.id === 'fn')!.data._codeDisabled).toBe(true)
    const trusted = flows.importFlow(one, { codePolicy: 'trust' })!
    expect(trusted.nodes.find((n) => n.data.nodeType === 'function')!.data._codeDisabled).toBeUndefined()
    expect(library()).toMatchSnapshot('library')
    expect(flows.importFlow('{"a":1}')).toBeNull()
    expect(flows.importFlow('not json')).toBeNull()
    expect(flows.importFlow(JSON.stringify({ ...main, formatVersion: 99 }))).toBeNull()
    expect(flows.importFlow(JSON.stringify({ format: 'latch-flow', formatVersion: 2, exportedFlows: [] }))).toBeNull()
  })

  it('whyNotImportable', () => {
    expect(flows.whyNotImportable(file())).toBeNull()
    expect(flows.whyNotImportable('not json')).toBeNull()
    expect(flows.whyNotImportable('{"a":1}')).toBeNull()
    expect(flows.whyNotImportable(JSON.stringify({ ...main, formatVersion: 99 }))).toMatchSnapshot('newer')
  })
})

describe('the trust prompt', () => {
  it('refuses a broken file before asking', async () => {
    const asked = vi.fn(async () => 'trust' as const)
    setImportTrustResolver(asked)
    expect(await flows.importFlowsWithTrustPrompt(JSON.stringify({ ...main, formatVersion: 99 }))).toMatchSnapshot('report')
    expect(asked).not.toHaveBeenCalled()
  })

  it('asks for a file with code: cancel, trust, open disabled', async () => {
    setImportTrustResolver(async () => 'cancel')
    expect(await flows.importFlowsWithTrustPrompt(file())).toEqual({ success: false, message: 'Import cancelled', count: 0 })
    expect(flows.flows).toEqual([])
    setImportTrustResolver(async () => 'trust')
    expect((await flows.importFlowsWithTrustPrompt(file(), { replace: true })).disabledCode).toBeUndefined()
    setImportTrustResolver(async () => 'disable')
    expect((await flows.importFlowsWithTrustPrompt(file(), { replace: true })).disabledCode).toBe(1)
    expect(flows.flows.map((f) => f.name)).toEqual(['Show', 'Gain stage'])
  })

  it("doesn't ask for a file without code", async () => {
    const asked = vi.fn(async () => 'cancel' as const)
    setImportTrustResolver(asked)
    expect((await flows.importFlowsWithTrustPrompt(JSON.stringify(sub))).success).toBe(true)
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('the file picker', () => {
  function pick(files: File[] | null, how: 'change' | 'cancel' = 'change') {
    const real = Document.prototype.createElement
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = real.call(document, tag) as HTMLInputElement
      if (tag === 'input') {
        el.click = () => {
          expect({ type: el.type, accept: el.accept }).toEqual({ type: 'file', accept: '.json' })
          if (how === 'cancel') (el.oncancel as () => void)()
          else void (el.onchange as (e: unknown) => void)({ target: { files } })
        }
      }
      return el
    }) as typeof document.createElement)
    return flows.promptImport({ replace: true })
  }

  it('imports the picked file through the trust prompt', async () => {
    setImportTrustResolver(async () => 'trust')
    expect(await pick([new File([file()], 'show.latch.json')])).toMatchSnapshot('report')
  })

  it('no file, a file that cannot be read, a cancel', async () => {
    expect(await pick([])).toEqual({ success: false, message: 'No file selected', count: 0 })
    const bad = new File(['x'], 'bad.json')
    bad.text = () => Promise.reject(new Error('disk gone'))
    expect(await pick([bad])).toEqual({ success: false, message: 'Failed to read file: disk gone', count: 0 })
    expect(await pick(null, 'cancel')).toEqual({ success: false, message: 'Import cancelled', count: 0 })
  })
})

describe('the sample flow', () => {
  const sample = readFileSync(resolve(__dirname, '../../../public/sample-flow.json'), 'utf8')

  it('replaces the library with it, everything to be saved; false when missing or offline', async () => {
    flows.createFlow('Gone')
    const fetchMock = vi.fn(async (_url: string) => new Response(sample))
    vi.stubGlobal('fetch', fetchMock)
    expect(await flows.loadSampleFlow()).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith('./sample-flow.json')
    expect({ names: flows.flows.map((f) => f.name), nodes: flows.flows.map((f) => f.nodes.length), dirty: flows.flows.every((f) => f.dirty), active: flows.activeFlowId }).toMatchSnapshot('loaded')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    expect(await flows.loadSampleFlow()).toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await flows.loadSampleFlow()).toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"a":1}')))
    expect(await flows.loadSampleFlow()).toBe(false)
    vi.unstubAllGlobals()
  })

  it('on a first visit only', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sample)))
    expect(await flows.loadSampleFlowIfFirstVisit()).toBe(true)
    expect(localStorage.getItem('latch_has_visited')).toBe('true')
    expect(await flows.loadSampleFlowIfFirstVisit()).toBe(false)
    localStorage.clear()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    expect(await flows.loadSampleFlowIfFirstVisit()).toBe(false)
    expect(localStorage.getItem('latch_has_visited')).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('exporting', () => {
  beforeEach(() => {
    flows.importFlows(file(), { codePolicy: 'trust' })
    flows.createFlow('Plain')
    flows.addNode('slider', { x: 0, y: 0 })
  })

  it('a flow alone, a flow with its subflows, the active flow, a missing flow', () => {
    expect(flows.exportFlow('MAIN')).toMatchSnapshot('with subflows')
    expect(flows.exportFlow()).toMatchSnapshot('active, alone')
    expect(flows.exportFlow('missing')).toBe('{}')
    expect(flows.subflowsUsedBy(flows.getFlowById('MAIN')!).map((f) => f.id)).toEqual(['SUB'])
  })

  it('secrets: listed, left out, some kept', () => {
    const listed = flows.secretsInExport('MAIN')
    expect(listed).toMatchSnapshot('listed')
    expect(flows.secretsInExport('missing')).toEqual([])
    expect(flows.secretsInExport(null)).toEqual(listed)
    expect(flows.exportFlow('MAIN', { secrets: 'remove' })).toMatchSnapshot('left out')
    expect(flows.exportFlow('MAIN', { secrets: { keep: new Set([listed[0].key]) } })).toMatchSnapshot('first kept')
  })

  it('downloads: one flow by its name, all flows by date', () => {
    flows.exportFlowFile('MAIN', { secrets: 'remove' })
    flows.exportFlowFile('missing')
    flows.exportAllFlows({ secrets: 'remove' })
    const calls = vi.mocked(downloadText).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual([flows.exportFlow('MAIN', { secrets: 'remove' }), 'show.latch.json', 'application/json'])
    expect(calls[1][1]).toMatch(/^latch-project-\d{4}-\d{2}-\d{2}\.json$/)
    expect(calls[1][2]).toBe('application/json')
    expect(calls[1][0]).toMatchSnapshot('all flows')
  })
})
