// The entry of ai_endpoint.js: an AI Endpoint connection's chat, the app's
// src/renderer/services/connections/adapters/aiEndpointChat.ts and @hackbuild/chat's remote engines,
// bundled for ai_endpoint.rs to run in QuickJS: one runtime per connection, as the app's adapter
// keeps one engine per connection (a schema the server refused stays off for it).
// tests/unit/native/bundles.test.ts builds the bundle (`npm run native:bundles`) and fails while
// the one checked in is out of date.
//
// What the browser gives the chat code, the host gives through `__latchChatHost` (ai_endpoint.rs):
// `fetch` (a request goes out on a thread of the host's; its response, each read of its body and
// its end come back as `__latchChat.io` calls), `TextDecoder`'s UTF-8, and a URL's host. The chat
// tells the host what each reply yields (`text`, `end`, `fail`).
import { chatEngine, streamReply } from '@/services/connections/adapters/aiEndpointChat'

const host = globalThis.__latchChatHost

// ---- fetch: requests by number, each settled by the host's `io` calls ----------------------------

const requests = new Map()
let nextRequest = 0

/** A response whose body is read as the host hands it over. */
function response(r, status) {
  const read = () =>
    new Promise((resolve, reject) => {
      if (r.chunks.length) resolve({ done: false, value: r.chunks.shift() })
      else if (r.error) reject(r.error)
      else if (r.done) resolve({ done: true, value: undefined })
      else r.waiting = { resolve, reject }
    })
  return {
    ok: status >= 200 && status <= 299,
    status,
    body: { getReader: () => ({ read, releaseLock: () => {} }) },
    async text() {
      const parts = []
      for (;;) {
        const { done, value } = await read()
        if (done) break
        parts.push(value)
      }
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
      let at = 0
      for (const p of parts) {
        all.set(p, at)
        at += p.length
      }
      return new globalThis.TextDecoder().decode(all)
    },
  }
}

globalThis.fetch = (url, init = {}) =>
  new Promise((resolve, reject) => {
    const id = nextRequest++
    const reply = init.signal?.reply ?? -1
    requests.set(id, { reply, resolve, reject, started: false, chunks: [], done: false, error: null, waiting: null })
    host.post(id, reply, String(url), String(init.method ?? 'GET'), Object.entries(init.headers ?? {}).map(([k, v]) => [k, String(v)]), init.body ?? '')
  })

// ---- TextDecoder: UTF-8, holding back a character split across reads, a leading BOM dropped ------

/** How many bytes at the end begin a character still to come. */
function unfinished(bytes) {
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const b = bytes[bytes.length - back]
    if ((b & 0xc0) === 0x80) continue
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1
    return need > back ? back : 0
  }
  return 0
}

globalThis.TextDecoder = class TextDecoder {
  #held = new Uint8Array(0)
  /** Whether the stream's first bytes were decoded (a BOM is dropped only there). */
  #begun = false
  decode(value, opts) {
    const add = value ?? new Uint8Array(0)
    let bytes = new Uint8Array(this.#held.length + add.length)
    bytes.set(this.#held)
    bytes.set(add, this.#held.length)
    this.#held = new Uint8Array(0)
    if (opts?.stream) {
      // A BOM split across reads is held too: its first bytes begin a character still to come.
      const keep = unfinished(bytes)
      this.#held = bytes.slice(bytes.length - keep)
      bytes = bytes.slice(0, bytes.length - keep)
    }
    if (!this.#begun && bytes.length) {
      if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.slice(3)
      this.#begun = true
    }
    // A call without `stream` ends the stream: the next begins anew.
    if (!opts?.stream) this.#begun = false
    return host.utf8(bytes)
  }
}

// ---- URL: only its host is read (in error messages) ---------------------------------------------

globalThis.URL = class URL {
  constructor(url) {
    const h = host.urlHost(String(url))
    if (h === null) throw new TypeError("Failed to construct 'URL': Invalid URL")
    this.host = h
  }
}

// ---- the connection's chat ---------------------------------------------------------------------

let config = null
let engine = null
const signals = new Map()

/** The engine, made once (AiEndpointAdapter's `chat`); a failed one is made again next time. */
function chat() {
  if (!engine) {
    const made = chatEngine(config)
    engine = made
    made.catch(() => {
      if (engine === made) engine = null
    })
  }
  return engine
}

globalThis.__latchChat = {
  /** The connection's config: api, baseUrl, model, apiKey. */
  configure(c) {
    config = c
    engine = null
  },
  /** Reply `reply` on the engine: its text, then its end or failure, go to the host. */
  start(reply, messages, opts) {
    const signal = { aborted: false, reply }
    signals.set(reply, signal)
    ;(async () => {
      try {
        const stream = streamReply(chat, () => config.apiKey, messages, { ...opts, signal })
        for (;;) {
          const step = await stream.next()
          if (signal.aborted) return
          if (step.done) break
          if (step.value.type === 'text') host.text(reply, step.value.text)
        }
        host.end(reply)
      } catch (e) {
        if (!signal.aborted) host.fail(reply, e instanceof Error ? e.message : String(e))
      } finally {
        signals.delete(reply)
      }
    })()
  },
  /**
   * Reply `reply` aborted: it says nothing more, and its requests fail as an aborted fetch's do, so
   * the chat unwinds (the host stops reading them).
   */
  abort(reply) {
    const signal = signals.get(reply)
    if (signal) signal.aborted = true
    for (const [id, r] of requests) {
      if (r.reply !== reply) continue
      const e = new Error('signal is aborted without reason')
      e.name = 'AbortError'
      requests.delete(id)
      if (!r.started) r.reject(e)
      else {
        r.error = e
        const w = r.waiting
        r.waiting = null
        w?.reject(e)
      }
    }
  },
  /** What the host has for request `id`: its response (`head`), body bytes, the body's end, a failure. */
  io(id, kind, value) {
    const r = requests.get(id)
    if (!r) return
    if (kind === 'head') r.resolve(response(r, value))
    else if (kind === 'fail' && !r.started) {
      requests.delete(id)
      r.reject(new TypeError(value))
      return
    } else if (kind === 'bytes') r.chunks.push(value)
    else if (kind === 'end') r.done = true
    else if (kind === 'fail') r.error = new TypeError(value)
    if (kind === 'head') r.started = true
    const w = r.waiting
    if (w && (r.chunks.length || r.done || r.error)) {
      r.waiting = null
      if (r.chunks.length) w.resolve({ done: false, value: r.chunks.shift() })
      else if (r.error) w.reject(r.error)
      else w.resolve({ done: true, value: undefined })
    }
    if (r.done || r.error) requests.delete(id)
  },
}
