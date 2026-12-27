/**
 * The page as the Rust nodes' host (engine/hybrid/host/): each node here runs on both
 * engines, given the same window events, and must give the same outputs frame by frame. Needs the
 * core built (`npm run build:core`).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { HybridEngine, loadCore } from '@/engine/hybrid'
import { resetMotion } from '@/services/input/motion'
import { resetPointer } from '@/services/input/pointer'
import { __resetStoreForTest, forgetFlowValues, writeStored } from '@/services/data/store'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'

const table = vi.hoisted(() => new Map<string, { id: string; value: unknown }>())
vi.mock('@/services/database', async (original) => ({
  ...(await original<object>()),
  db: {
    store: {
      get: async (id: string) => table.get(id),
      put: async (row: { id: string; value: unknown }) => { table.set(row.id, row) },
      delete: async (id: string) => { table.delete(id) },
      where: () => ({ equals: (scope: string) => ({ delete: async () => { for (const id of [...table.keys()]) if (id.startsWith(`${scope}\u001f`)) table.delete(id) } }) }),
    },
  },
}))

const WASM = path.resolve('src/renderer/engine/hybrid/pkg/core_bg.wasm')
type Step = (() => void) | null
interface Case { type: string; data?: Record<string, unknown>; steps: Step[]; before?: () => void }

const frameMs = 1000 / 60
let clock = 0

async function run(kind: 'ts' | 'rust', c: Case): Promise<unknown[]> {
  setActivePinia(createPinia())
  resetPointer()
  resetMotion()
  c.before?.()
  const store = useNodesStore()
  for (const d of allNodes) store.register(d)
  const engine = kind === 'ts' ? new ExecutionEngine(engineApp()) : new HybridEngine(engineApp(), () => loadCore(fs.readFileSync(WASM)))
  if (engine instanceof HybridEngine) await engine.ready
  for (const [t, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(t, fn)
  engine.registerLifecycles(collectedLifecycles())
  engine.updateGraph([{ id: 'n', type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: c.type, ...c.data } } as unknown as Node], [] as Edge[])
  if (engine instanceof HybridEngine) expect(engine.nativeTypes.has(c.type), `${c.type} runs in Rust`).toBe(true)
  clock = 1000
  const seen: unknown[] = []
  for (const step of [null, ...c.steps]) {
    step?.()
    clock += frameMs
    await engine.executeFrame()
    seen.push(Object.fromEntries(engine.getNodeOutputs('n') ?? []))
  }
  if (engine instanceof HybridEngine) expect(engine.usingCore).toBe(true)
  engine.stop()
  if (engine instanceof HybridEngine) engine.dispose()
  return seen
}

const key = (type: 'keydown' | 'keyup', k: string) => () => { window.dispatchEvent(new KeyboardEvent(type, { key: k })) }
const both = (...steps: Array<() => void>) => () => { for (const s of steps) s() }
const event = (type: string, fields: Record<string, unknown>) => () => { window.dispatchEvent(Object.assign(new Event(type), fields)) }
const pointer = (type: string, x: number, y: number, fields: Record<string, unknown> = {}) =>
  event(type, { pointerId: 1, pointerType: 'mouse', buttons: 0, pressure: 0, tiltX: 0, tiltY: 0, clientX: x, clientY: y, ...fields })

let fix: (p: unknown) => void
let failed: (e: unknown) => void
const cleared: number[] = []
const at = (latitude: number, more = {}) => () => fix({ coords: { latitude, longitude: 8.5, accuracy: 12, altitude: null, speed: null, ...more } })

const withGeolocation = (value: unknown) => vi.stubGlobal('navigator', Object.create(navigator, { geolocation: { value } }))

/** The browser's voice: what the node said, and that utterance's events when a step sends them. */
const said: Array<Record<string, unknown>> = []
const utter = (event: string, fields = {}) => () => { (said.at(-1)?.[event] as ((e: unknown) => void) | null)?.(fields) }
const withVoice = () => {
  said.length = 0
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(readonly text: string) {} })
  vi.stubGlobal('speechSynthesis', {
    speak: (u: Record<string, unknown>) => said.push(u),
    cancel: () => {},
    getVoices: () => [{ name: 'Samantha' }, { name: 'Daniel' }],
    addEventListener: () => {},
  })
}
const later = (ms: number) => () => { clock += ms }

const cases: Record<string, Case> = {
  'Text to Speech': {
    type: 'text-to-speech',
    data: { text: 'Hello there, friend', autoSpeak: true, voice: 'daniel', rate: 1.2 },
    before: withVoice,
    steps: [utter('onstart'), utter('onboundary', { name: 'word', charIndex: 6 }), utter('onboundary', { name: 'sentence', charIndex: 12 }), null, utter('onend'), null],
  },
  'Text to Speech from a voice that reports no words': {
    type: 'text-to-speech',
    data: { text: 'Hello there, friend', autoSpeak: true },
    before: withVoice,
    steps: [utter('onstart'), later(400), later(400), later(300), utter('onerror'), null],
  },
  'Key Input': {
    type: 'key-input',
    data: { smoothing: 0.5 },
    steps: [
      key('keydown', 'ArrowLeft'), null, both(key('keydown', 'E'), key('keyup', 'E')), both(key('keydown', '3'), key('keydown', '7')),
      both(key('keydown', ' '), key('keydown', 'd')), key('keyup', 'ArrowLeft'), event('blur', {}), null,
    ],
  },
  'Mouse & Touch, whole window': {
    type: 'pointer',
    data: { area: 'page' },
    steps: [
      pointer('pointermove', 100, 50), pointer('pointerdown', 120, 60, { buttons: 1, pressure: 0.5 }), null,
      both(pointer('pointerdown', 300, 200, { pointerId: 2, pointerType: 'touch', buttons: 1, tiltX: 12 }), pointer('pointermove', 310, 220, { pointerId: 2, pointerType: 'touch', buttons: 1 })),
      event('wheel', { deltaY: 120, deltaMode: 0 }), pointer('pointerup', 130, 70), pointer('pointerup', 310, 220, { pointerId: 2, pointerType: 'touch' }),
    ],
  },
  'Phone Motion': {
    type: 'device-motion',
    steps: [
      event('deviceorientation', { alpha: 90, beta: 12, gamma: -30 }),
      event('devicemotion', { acceleration: { x: 20, y: 0, z: 1 }, accelerationIncludingGravity: null, rotationRate: { alpha: 1, beta: null, gamma: 3 } }),
      null,
      event('devicemotion', { acceleration: { x: null, y: null, z: null }, accelerationIncludingGravity: { x: 1, y: 9.8, z: 0 }, rotationRate: null }),
      event('deviceorientation', { alpha: null, beta: null, gamma: 4, webkitCompassHeading: 200 }),
    ],
  },
  'Phone Motion on an iPhone that hasn’t been asked': {
    type: 'device-motion',
    before: () => vi.stubGlobal('DeviceMotionEvent', { requestPermission: async () => 'granted' }),
    steps: [null],
  },
  Location: {
    type: 'location',
    data: { precise: true },
    before: () => {
      cleared.length = 0
      withGeolocation({ watchPosition: (ok: typeof fix, no: typeof failed) => { fix = ok; failed = no; return 7 }, clearWatch: (id: number) => cleared.push(id) })
    },
    steps: [at(47.1), null, both(at(47.2), at(47.3, { altitude: 400, speed: 1.5 })), () => failed({ code: 3 }), null, at(47.4), () => failed({ code: 1 })],
  },
  'Location where there is none': {
    type: 'location',
    before: () => withGeolocation(undefined),
    steps: [null],
  },
}

describe.skipIf(!fs.existsSync(WASM))('the page as the Rust nodes’ host', () => {
  beforeEach(() => { vi.spyOn(performance, 'now').mockImplementation(() => clock) })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it.each(Object.entries(cases))('%s gives what the TypeScript node gives', async (name, c) => {
    const ts = await run('ts', c)
    vi.unstubAllGlobals()
    const rust = await run('rust', c)
    expect(rust).toEqual(ts)
    // The steps did something: outputs moved.
    if (c.steps.some(Boolean)) expect(new Set(ts.map((o) => JSON.stringify(o))).size, name).toBeGreaterThan(2)
  })

  it('lets go of the position watch at Stop', async () => {
    await run('rust', cases.Location)
    expect(cleared).toEqual([7])
  })

  it('leaves no window listeners behind', async () => {
    const live = new Map<string, number>()
    const count = (by: number) => (type: string) => { live.set(type, (live.get(type) ?? 0) + by) }
    const add = window.addEventListener.bind(window)
    const remove = window.removeEventListener.bind(window)
    vi.spyOn(window, 'addEventListener').mockImplementation(((t: string, ...r: [never]) => { count(1)(t); add(t, ...r) }) as never)
    vi.spyOn(window, 'removeEventListener').mockImplementation(((t: string, ...r: [never]) => { count(-1)(t); remove(t, ...r) }) as never)
    for (const name of ['Key Input', 'Mouse & Touch, whole window', 'Phone Motion']) await run('rust', cases[name])
    for (const t of ['keydown', 'keyup', 'blur', 'pointerdown', 'pointermove', 'wheel', 'devicemotion', 'deviceorientation']) expect(live.get(t), t).toBe(0)
  })

  describe('Store', () => {
    const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)) }
    const kept = (flow: string, key: string) => table.get(`${flow}\u001f${key}`)?.value

    beforeEach(() => {
      table.clear()
      __resetStoreForTest()
      setActivePinia(createPinia())
      __setFlowsForTest(useFlowsStore() as never)
    })
    afterEach(() => { __setFlowsForTest(null) })

    /** The active flow with `nodes` run by one engine; `frame()` runs one and gives the outputs. */
    async function engineOn(kind: 'ts' | 'rust', nodes: Array<{ id: string; type?: string; data?: Record<string, unknown> }>, edges: Edge[] = []) {
      const defs = useNodesStore()
      for (const d of allNodes) defs.register(d)
      const flows = useFlowsStore()
      const flow = flows.createFlow('Scores')
      const list = nodes.map((n) => ({ id: n.id, type: 'custom', position: { x: 0, y: 0 }, data: { nodeType: n.type ?? 'store', ...n.data } })) as unknown as Node[]
      flows.getFlowById(flow.id)!.nodes = list
      flows.setActiveFlow(flow.id)
      const engine = kind === 'ts' ? new ExecutionEngine(engineApp()) : new HybridEngine(engineApp(), () => loadCore(fs.readFileSync(WASM)))
      if (engine instanceof HybridEngine) await engine.ready
      for (const [t, fn] of Object.entries(builtinExecutors)) engine.registerExecutor(t, fn)
      engine.registerLifecycles(collectedLifecycles())
      engine.updateGraph(list, edges)
      clock = 1000
      return {
        engine, flow, flows,
        async frame(set: Record<string, Record<string, unknown>> = {}) {
          for (const n of list) Object.assign(n.data, set[n.id])
          if (Object.keys(set).length) engine.updateGraph([...list], edges)
          clock += frameMs
          await engine.executeFrame()
          await settle()
          return Object.fromEntries(list.map((n) => [n.id, Object.fromEntries(engine.getNodeOutputs(n.id) ?? [])]))
        },
        end() { engine.stop(); if (engine instanceof HybridEngine) engine.dispose() },
      }
    }

    const wired = [{ id: 'c', type: 'constant', data: { value: 1 } }, { id: 's', data: { key: 'score' } }, { id: 't', data: { key: 'score' } }]
    const wire = [{ id: 'e', source: 'c', sourceHandle: 'value', target: 's', targetHandle: 'value' }] as unknown as Edge[]

    it('remembers, shares and saves what the TypeScript node does, frame by frame', async () => {
      const both: unknown[] = []
      for (const kind of ['ts', 'rust'] as const) {
        table.clear()
        __resetStoreForTest()
        setActivePinia(createPinia())
        __setFlowsForTest(useFlowsStore() as never)
        const r = await engineOn(kind, wired, wire)
        table.set(`${r.flow.id}\u001fscore`, { id: '', value: 7 })
        const seen = [await r.frame(), await r.frame(), await r.frame(), await r.frame({ c: { value: 9 } }), await r.frame()]
        r.end()
        await settle()
        // Not the first frame: the TypeScript engine waits between nodes, where this table already answers.
        both.push({ seen: seen.slice(1), saved: kept(r.flow.id, 'score') })
        expect(seen[1].t).toMatchObject({ value: 7, ready: true })
        expect(seen[4].t).toMatchObject({ value: 9, exists: true })
        expect(kept(r.flow.id, 'score')).toBe(9)
      }
      expect(both[1]).toEqual(both[0])
    })

    it('keeps "This flow" values under the flow’s own id, apart from another flow’s', async () => {
      const a = await engineOn('rust', wired, wire)
      await a.frame(); await a.frame(); await a.frame({ c: { value: 5 } })
      a.end()
      await settle()
      const b = await engineOn('rust', [{ id: 's', data: { key: 'score' } }])
      await b.frame()
      expect((await b.frame()).s).toMatchObject({ ready: true, exists: false })
      b.end()
      expect([...table.keys()]).toEqual([`${a.flow.id}\u001fscore`])
    })

    it('shares one value between a Store in Rust and one in TypeScript', async () => {
      writeStored('*', 'k', [1, 2])
      const r = await engineOn('rust', [{ id: 's', data: { key: 'k', scope: 'all' } }])
      const first = (await r.frame()).s.value
      expect(first).toEqual([1, 2])
      // The same list next frame, not a copy of it.
      expect((await r.frame()).s.value).toBe(first)
      writeStored('*', 'k', 'elsewhere')
      expect((await r.frame()).s).toMatchObject({ value: 'elsewhere', changed: 1 })
      r.end()
    })

    it('writes nothing for a flow deleted while it runs', async () => {
      const r = await engineOn('rust', wired, wire)
      await r.frame(); await r.frame()
      r.flows.deleteFlow(r.flow.id)
      await forgetFlowValues(r.flow.id)
      await r.frame({ c: { value: 3 } })
      r.end()
      await settle()
      expect(kept(r.flow.id, 'score')).toBeUndefined()
    })
  })
})
