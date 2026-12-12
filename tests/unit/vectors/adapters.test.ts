/**
 * Connection adapters (N3 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md): each case from an
 * adapter's `<Adapter>.vectors.ts` runs on the real adapter with a scripted `fetch`, and
 * `<LATCH_VECTORS>/_adapters/<protocol>.json` keeps what it sent and what it gave back, for the
 * native port to replay. Only runs with LATCH_VECTORS=<dir>.
 *
 * A timeout is scripted: fetch rejects as Chrome does when `AbortSignal.timeout` fires.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, vi } from 'vitest'
import { HttpAdapterImpl } from '@/services/connections/adapters/HttpAdapter'
import type { HttpConnectionConfig } from '@/services/connections/types'
import { cases } from '@/services/connections/adapters/HttpAdapter.vectors'
import { encodeValue, VECTOR_FORMAT } from '../../helpers/vectorRecorder'
import { decode as claspDecode, encodeMessage as claspEncode } from '@clasp-to/core'
import { decodes as claspDecodes, encodes as claspEncodes } from '@/engine/executors/clasp/codec.vectors'
import type { AdapterReply, AdapterVectorFile } from '../../helpers/vectorFormat'

const dir = process.env.LATCH_VECTORS

type Fetched = NonNullable<AdapterVectorFile['cases'][number]['fetch']>

/**
 * A decoded CLASP message as plain data: bytes as `{ $bytes: [...] }`, an object whose prototype
 * a `__proto__` key replaced as `{ $opaque: <constructor name> }` (what the recorder would call it).
 */
function plain(v: unknown): unknown {
  if (v instanceof Uint8Array) return { $bytes: Array.from(v) }
  if (Array.isArray(v)) return v.map(plain)
  if (v !== null && typeof v === 'object') {
    if (Object.getPrototypeOf(v) !== Object.prototype) {
      return { $opaque: (v as { constructor?: { name?: string } }).constructor?.name ?? 'object' }
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]))
  }
  return v
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function answer(reply: AdapterReply | undefined): Promise<unknown> {
  const r = reply ?? { status: 200, body: '' }
  if ('fail' in r) return Promise.reject(new TypeError(r.fail))
  if ('timeout' in r) return Promise.reject(new DOMException('signal timed out', 'TimeoutError'))
  return Promise.resolve({
    ok: r.status >= 200 && r.status <= 299,
    status: r.status,
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? (r.contentType ?? null) : null) },
    json: async () => JSON.parse(r.body),
    text: async () => r.body,
  })
}

describe.skipIf(!dir)('adapter vectors', () => {
  it('http', async () => {
    const out: AdapterVectorFile['cases'] = []
    const realTimeout = AbortSignal.timeout.bind(AbortSignal)
    try {
      for (const c of cases) {
        let fetched: Fetched | null = null
        let timeout: unknown
        let connecting = true
        vi.stubGlobal('fetch', (url: unknown, init?: RequestInit) => {
          if (connecting) return Promise.resolve({ ok: true, status: 200 })
          fetched = { url, method: init?.method, headers: init?.headers, body: init?.body, timeout }
          return answer(c.reply)
        })
        vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
          timeout = ms
          return realTimeout(ms)
        })
        const adapter = new HttpAdapterImpl(structuredClone(c.config) as unknown as HttpConnectionConfig)
        const connected = c.connected ?? true
        if (connected) await adapter.connect()
        connecting = false
        let result: AdapterVectorFile['cases'][number]['result']
        const call: AdapterVectorFile['cases'][number]['call'] =
          'request' in c.call ? ['request', c.call.request] : ['template', c.call.template[0], c.call.template[1], c.call.template[2]]
        try {
          const value = 'request' in c.call
            ? await adapter.request(c.call.request as Parameters<HttpAdapterImpl['request']>[0])
            : await adapter.executeTemplate(...(c.call.template as Parameters<HttpAdapterImpl['executeTemplate']>))
          result = { ok: encodeValue(value) }
        } catch (e) {
          result = { err: e instanceof Error ? e.message : String(e) }
        }
        const f = fetched as Fetched | null
        out.push({
          config: encodeValue(c.config),
          connected,
          call: call.map((v, i) => (i === 0 ? v : encodeValue(v))) as typeof call,
          reply: c.reply,
          fetch: f && { url: encodeValue(f.url), method: encodeValue(f.method), headers: encodeValue(f.headers), body: encodeValue(f.body), timeout: encodeValue(f.timeout) },
          result,
        })
        adapter.dispose?.()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
      }
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
    const where = path.join(dir!, '_adapters')
    fs.mkdirSync(where, { recursive: true })
    fs.writeFileSync(path.join(where, 'http.json'), JSON.stringify({ format: VECTOR_FORMAT, protocol: 'http', cases: out } satisfies AdapterVectorFile))
  })

  it('clasp-codec', () => {
    const encodes = claspEncodes.map((c) => {
      let result: { ok: number[] } | { err: string }
      try {
        result = { ok: Array.from(claspEncode(c.message as never, { qos: c.qos })) }
      } catch (e) {
        result = { err: errText(e) }
      }
      return { message: encodeValue(c.message), qos: c.qos, result }
    })
    const decodes = claspDecodes.map((bytes) => {
      let result: { ok: unknown } | { err: string }
      try {
        result = { ok: encodeValue(plain(claspDecode(new Uint8Array(bytes)))) }
      } catch (e) {
        result = { err: errText(e) }
      }
      return { bytes, result }
    })
    const where = path.join(dir!, '_adapters')
    fs.mkdirSync(where, { recursive: true })
    fs.writeFileSync(path.join(where, 'clasp-codec.json'), JSON.stringify({ format: VECTOR_FORMAT, encodes, decodes }))
  })
})
