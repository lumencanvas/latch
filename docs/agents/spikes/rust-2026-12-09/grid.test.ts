// @vitest-environment node
// SPIKE (not committed): run every node's executor over a generated input grid in plain Node,
// to size the Rust port (N0/N2) from data. Writes JSON to $SPIKE_OUT.
import { it } from 'vitest'
import fs from 'node:fs'
import { createExecutionContext } from '@/engine/ExecutionEngine'
import { collectedLifecycles } from '@/engine/nodeState'

// No real network from a spike: Node 22 has fetch and WebSocket.
const blocked = (what: string) => () => { throw new Error(`spike: ${what} disabled`) }
;(globalThis as Record<string, unknown>).fetch = async () => { throw new Error('spike: fetch disabled') }
;(globalThis as Record<string, unknown>).WebSocket = class { constructor() { blocked('WebSocket')() } }
;(globalThis as Record<string, unknown>).EventSource = class { constructor() { blocked('EventSource')() } }

const mods = import.meta.glob('/src/renderer/registry/**/node.ts')

const NUM: unknown[] = [0, 1, -1, 0.5, 2.5, 100, 1e21, -0, NaN, Infinity, -Infinity, '', '3abc', ' 4 ', 'x', true, null, undefined]
const STR: unknown[] = ['', 'a', 'Hello, World', '3', '{"a":1}', '$&', 42, -0, 1e21, true, null, undefined, [1, 2], { a: 1 }]
const BOOL: unknown[] = [true, false, 1, 0, 'true', '', null, undefined]
const ANY: unknown[] = [0, 1, -0, NaN, '', 'a', '3', true, false, null, undefined, [1, 2], { a: 1 }]
const setFor = (t: string) => (t === 'number' ? NUM : t === 'string' ? STR : t === 'boolean' || t === 'trigger' ? BOOL : t === 'any' || t === 'data' || t === 'array' || t === 'object' ? ANY : [undefined])

function enc(v: unknown, d = 0): unknown {
  if (v === undefined) return { $undef: true }
  if (typeof v === 'number') return Number.isNaN(v) ? { $num: 'NaN' } : Object.is(v, -0) ? { $num: '-0' } : !Number.isFinite(v) ? { $num: String(v) } : v
  if (typeof v === 'function') return { $fn: true }
  if (typeof v === 'bigint') return { $big: String(v) }
  if (v === null || typeof v !== 'object') return v
  if (d > 4) return { $deep: true }
  if (ArrayBuffer.isView(v)) return { $typed: (v as { constructor: { name: string } }).constructor.name, len: (v as unknown as { length: number }).length }
  if (Array.isArray(v)) return v.slice(0, 64).map((x) => enc(x, d + 1))
  if (v instanceof Map) return { $map: [...v].slice(0, 64).map(([k, x]) => [k, enc(x, d + 1)]) }
  const ctor = (v as { constructor?: { name?: string } }).constructor?.name
  if (ctor && ctor !== 'Object') return { $obj: ctor }
  return Object.fromEntries(Object.entries(v).slice(0, 64).map(([k, x]) => [k, enc(x, d + 1)]))
}

const withTimeout = <T,>(p: Promise<T> | T, ms: number) => Promise.race([Promise.resolve(p), new Promise<never>((_, r) => setTimeout(() => r(new Error('spike: timeout')), ms))])

it('grid', async () => {
  const realRandom = Math.random, realDateNow = Date.now, realPerfNow = performance.now.bind(performance)
  const counts = { random: 0, clock: 0 }
  Math.random = () => { counts.random++; return realRandom() }
  Date.now = () => { counts.clock++; return realDateNow() }
  performance.now = () => { counts.clock++; return realPerfNow() }
  const results: unknown[] = []
  for (const [file, load] of Object.entries(mods)) {
    const row: Record<string, unknown> = { file }
    results.push(row)
    let spec: { definition: { id: string; inputs?: { id: string; type: string }[]; controls?: { id: string; default?: unknown }[] }; executor: (ctx: unknown) => unknown } | undefined
    try {
      const m = (await withTimeout(load(), 10_000)) as { default?: typeof spec }
      spec = m.default
    } catch (e) { row.importError = String((e as Error).message).slice(0, 160); continue }
    if (!spec?.executor || !spec.definition) { row.noExecutor = true; continue }
    const def = spec.definition
    row.id = def.id
    const controls = new Map((def.controls ?? []).map((c) => [c.id, c.default]))
    const inputs = def.inputs ?? []
    // Cases: no inputs; each input over its type's value set (others unset); 3 frames each.
    const cases: Record<string, unknown>[] = [{}]
    for (const p of inputs) for (const v of setFor(p.type)) cases.push({ [p.id]: v })
    row.cases = cases.length
    const dts = [1 / 60, 0.05, 0.016]
    const runAll = async () => {
      const outs: unknown[] = []
      const errors: string[] = []
      for (const c of cases) l: {
        for (const l of collectedLifecycles()) l.disposeAll()
        let t = 0
        for (let f = 0; f < 3; f++) {
          t += dts[f]
          const ctx = createExecutionContext({
            nodeId: 'spike', inputs: new Map(Object.entries(f < 2 ? c : {})), controls: new Map(controls),
            definition: def as never, deltaTime: dts[f], totalTime: t, frameCount: f,
          })
          try {
            const r = await withTimeout(spec!.executor(ctx), 300)
            outs.push(r instanceof Map ? enc(r) : enc(r))
          } catch (e) {
            errors.push(String((e as Error)?.message ?? e).slice(0, 120))
            break l
          }
        }
      }
      return { outs, errors }
    }
    counts.random = 0; counts.clock = 0
    const t0 = realPerfNow()
    const a = await runAll()
    row.ms = Math.round(realPerfNow() - t0)
    row.random = counts.random
    row.clock = counts.clock
    const b = await runAll()
    row.frames = a.outs.length
    row.outputs = a.outs.reduce((n: number, o) => n + ((o as { $map?: unknown[] })?.$map?.length ?? 0), 0)
    row.errors = [...new Set(a.errors)].slice(0, 4)
    row.errorCount = a.errors.length
    row.deterministic = JSON.stringify(a.outs) === JSON.stringify(b.outs)
    for (const l of collectedLifecycles()) l.disposeAll()
  }
  Math.random = realRandom; Date.now = realDateNow; performance.now = realPerfNow
  fs.writeFileSync(process.env.SPIKE_OUT ?? '/dev/null', JSON.stringify(results, null, 1))
}, 600_000)
