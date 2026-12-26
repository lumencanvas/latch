/**
 * The page as the Rust nodes' host (engine/hybrid/pageHost.ts): each node here runs on both
 * engines, given the same window events, and must give the same outputs frame by frame. Needs the
 * core built (`npm run build:core`).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { setActivePinia, createPinia } from 'pinia'
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { builtinExecutors } from '@/engine/executors'
import { collectedLifecycles } from '@/engine/nodeState'
import { HybridEngine, loadCore } from '@/engine/hybrid'
import { resetMotion } from '@/services/input/motion'
import { resetPointer } from '@/services/input/pointer'
import { useNodesStore } from '@/stores/nodes'
import { allNodes } from '@/registry'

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
  const engine = kind === 'ts' ? new ExecutionEngine() : new HybridEngine(() => loadCore(fs.readFileSync(WASM)))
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

const cases: Record<string, Case> = {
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
})
