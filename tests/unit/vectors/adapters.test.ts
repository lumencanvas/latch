/**
 * Connection adapters (N3 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md): each case from an
 * adapter's `<Adapter>.vectors.ts` runs on the real adapter with a scripted `fetch`, and
 * `<LATCH_VECTORS>/_adapters/<protocol>.json` keeps what it sent and what it gave back, for the
 * native port to replay. Only runs with LATCH_VECTORS=<dir>.
 *
 * A timeout is scripted: fetch rejects as Chrome does when `AbortSignal.timeout` fires.
 *
 * The Stream Deck library runs on a fake WebHID device (`FakeHid`): what it sends, what its key
 * reports become.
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
import type { AdapterReply, AdapterVectorFile, AiEndpointVectorFile, ChatReplyScript, DeckWrite, StreamDeckVectorFile } from '../../helpers/vectorFormat'
import { openDevice } from '@elgato-stream-deck/webhid'
import * as deckCases from '@/services/hardware/streamDeck.vectors'
import { AiEndpointAdapterImpl, type AiEndpointConfig } from '@/services/connections/adapters/AiEndpointAdapter'
import { cases as aiCases } from '@/services/connections/adapters/AiEndpointAdapter.vectors'
import type { ChatEvent, ChatMessage, ChatResult, StreamOptions } from '@hackbuild/chat'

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

/** A response whose body arrives in the scripted chunks, one per read, as a server streams it. */
function streamed(r: Extract<ChatReplyScript, { status: number }>): unknown {
  const bytes = r.chunks.map((c) => (typeof c === 'string' ? new TextEncoder().encode(c) : new Uint8Array(c)))
  let next = 0
  return {
    ok: r.status >= 200 && r.status <= 299,
    status: r.status,
    text: async () => new TextDecoder().decode(new Uint8Array(bytes.flatMap((b) => [...b]))),
    body: {
      getReader: () => ({
        read: async () => (next < bytes.length ? { done: false, value: bytes[next++] } : { done: true, value: undefined }),
        releaseLock: () => {},
      }),
    },
  }
}

/** A reply's result without its timings, which no node reads. */
function resultOf(r: ChatResult): unknown {
  const rest: Partial<ChatResult> = { ...r }
  delete rest.stats
  return rest
}

/** FNV-1a, 32 bits: a packet's hash in the Stream Deck recording. */
function fnv1a(bytes: Uint8Array): number {
  let h = 0x811c9dc5
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0
  return h
}

const deckWrite = (feature: boolean, id: number, data: Uint8Array): DeckWrite => {
  const bytes = new Uint8Array(data.length + 1)
  bytes[0] = id
  bytes.set(data, 1)
  return { feature, len: bytes.length, head: Array.from(bytes.subarray(0, 20)), hash: fnv1a(bytes) }
}

/** A WebHID device as Chrome hands it over: it keeps what it's sent and replays key reports. */
class FakeHid {
  vendorId = 0x0fd9
  writes: DeckWrite[] = []
  private listener: ((e: { reportId: number; data: DataView }) => void) | null = null
  constructor(public productId: number, public collections: unknown[]) {}
  async open(): Promise<void> {}
  async close(): Promise<void> {}
  async forget(): Promise<void> {}
  addEventListener(type: string, fn: (e: { reportId: number; data: DataView }) => void): void {
    if (type === 'inputreport') this.listener = fn
  }
  async sendReport(id: number, data: Uint8Array): Promise<void> { this.writes.push(deckWrite(false, id, data)) }
  async sendFeatureReport(id: number, data: Uint8Array): Promise<void> { this.writes.push(deckWrite(true, id, data)) }
  async receiveFeatureReport(): Promise<DataView> { return new DataView(new ArrayBuffer(32)) }
  input(reportId: number, bytes: number[]): void {
    this.listener?.({ reportId, data: new DataView(Uint8Array.from(bytes).buffer) })
  }
  take(): DeckWrite[] { return this.writes.splice(0) }
}

/** The JPEG stand-in: width and height (little-endian), then the pixels as given. */
async function standInJpeg(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const out = new Uint8Array(rgba.length + 4)
  out.set([width & 255, width >> 8, height & 255, height >> 8])
  out.set(rgba, 4)
  return out
}

function openFake(hid: FakeHid) {
  return openDevice(hid as unknown as HIDDevice, { encodeJPEG: standInJpeg })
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

  it('ai-endpoint', async () => {
    const out: AiEndpointVectorFile['cases'] = []
    try {
      for (const c of aiCases) {
        const config = { id: 'ai', name: c.name, protocol: 'ai-endpoint', autoConnect: false, ...c.config } as unknown as AiEndpointConfig
        const adapter = new AiEndpointAdapterImpl(config)
        const turns: AiEndpointVectorFile['cases'][number]['turns'] = []
        // One fetch for the case: the engine binds the global `fetch` when it is made, and the
        // adapter keeps its engine from turn to turn. Each request goes to the turn now running.
        let fetches: AiEndpointVectorFile['cases'][number]['turns'][number]['fetches'] = []
        let replies: ChatReplyScript[] = []
        vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
          fetches.push({ url: encodeValue(url), method: encodeValue(init?.method), headers: encodeValue(init?.headers), body: encodeValue(init?.body) })
          const r = replies[fetches.length - 1]
          if (!r) throw new Error(`${c.name}: no reply scripted for request ${fetches.length}`)
          if ('fail' in r) throw new TypeError(r.fail)
          return streamed(r)
        })
        for (const t of c.turns) {
          fetches = []
          replies = t.replies
          const events: unknown[] = []
          let end: AiEndpointVectorFile['cases'][number]['turns'][number]['end']
          try {
            const reply = adapter.stream(t.messages as ChatMessage[], t.opts as StreamOptions)
            for (;;) {
              const step: IteratorResult<ChatEvent, ChatResult> = await reply.next()
              if (step.done) {
                end = { ok: encodeValue(resultOf(step.value)) }
                break
              }
              if (step.value.type !== 'done') events.push(encodeValue(step.value))
            }
          } catch (e) {
            end = { err: errText(e) }
          }
          turns.push({ messages: encodeValue(t.messages), opts: encodeValue(t.opts), replies: t.replies, fetches, events, end })
        }
        vi.unstubAllGlobals()
        out.push({ name: c.name, config: encodeValue(c.config), turns })
      }
    } finally {
      vi.unstubAllGlobals()
    }
    const where = path.join(dir!, '_adapters')
    fs.mkdirSync(where, { recursive: true })
    fs.writeFileSync(path.join(where, 'ai-endpoint.json'), JSON.stringify({ format: VECTOR_FORMAT, protocol: 'ai-endpoint', cases: out } satisfies AiEndpointVectorFile))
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

  it('stream-deck', async () => {
    const models: StreamDeckVectorFile['models'] = []
    for (const productId of deckCases.productIds) {
      const hid = new FakeHid(productId, [])
      let deck: Awaited<ReturnType<typeof openFake>>
      try {
        deck = await openFake(hid)
      } catch (e) {
        models.push({ productId, open: { err: errText(e) }, steps: [] })
        continue
      }
      const buttons = (deck.CONTROLS.filter((c) => c.type === 'button') as Array<{ index: number; feedbackType: string }>)
        .map((b) => ({ index: b.index, feedback: b.feedbackType }))
      const dims = deck.calculateFillPanelDimensions()
      const panel: [number, number] | null = dims ? [dims.width, dims.height] : null
      const events: Array<{ key: number; down: boolean }> = []
      deck.on('down', (c) => { if (c.type === 'button') events.push({ key: c.index, down: true }) })
      deck.on('up', (c) => { if (c.type === 'button') events.push({ key: c.index, down: false }) })
      const steps: StreamDeckVectorFile['models'][number]['steps'] = []
      for (const step of deckCases.steps) {
        let err: string | undefined
        try {
          if ('clear' in step) await deck.clearPanel()
          else if ('color' in step) await deck.fillKeyColor(...step.color)
          else if ('panel' in step) {
            if (panel) {
              const [w, h] = panel
              const rgba = new Uint8Array(w * h * 4)
              for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(deckCases.panelPixel(x, y), (y * w + x) * 4)
              await deck.fillPanelBuffer(rgba, { format: 'rgba' })
            }
          } else hid.input(step.reportId ?? 1, step.input)
        } catch (e) {
          err = errText(e)
        }
        const writes = hid.take()
        steps.push({ writes, ...(err === undefined ? {} : { err }), ...('input' in step ? { events: events.splice(0) } : {}) })
      }
      models.push({ productId, open: { name: deck.PRODUCT_NAME, buttons, panel }, steps })
    }
    // The wrapper pads a feature report the device describes as longer (MK.2's are 32 bytes).
    const padded = new FakeHid(0x0080, [{ featureReports: [{ reportId: 3, items: [{ reportSize: 8, reportCount: deckCases.featureLength }] }] }])
    const mk2 = await openFake(padded)
    await mk2.fillKeyColor(0, 10, 20, 30)
    await mk2.clearPanel()
    const padding = { length: deckCases.featureLength, writes: padded.take() }
    const where = path.join(dir!, '_adapters')
    fs.mkdirSync(where, { recursive: true })
    fs.writeFileSync(path.join(where, 'stream-deck.json'), JSON.stringify({ format: VECTOR_FORMAT, protocol: 'stream-deck', steps: deckCases.steps, models, padding } satisfies StreamDeckVectorFile))
  })
})
