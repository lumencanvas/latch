import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

/**
 * The Kokoro worker never runs a kokoro-js file that doesn't match its pinned fingerprint. Its
 * message handler is driven directly, with fetch standing in for jsDelivr.
 */
const posted: Array<Record<string, unknown>> = []
const realPost = self.postMessage
const realFetch = globalThis.fetch

beforeAll(async () => {
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage = (m) => void posted.push(m as Record<string, unknown>)
  await import('@/services/ai/kokoro.worker')
})
afterAll(() => {
  self.postMessage = realPost
  globalThis.fetch = realFetch
})

const send = async (data: Record<string, unknown>) => {
  await (self.onmessage as (e: MessageEvent) => Promise<void>)({ data } as MessageEvent)
  return posted[posted.length - 1]
}

describe('Kokoro worker', () => {
  it('refuses to run a download whose fingerprint differs', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    globalThis.fetch = vi.fn(async () => new Response('globalThis.ran = true')) as typeof fetch
    const r = await send({ id: 1, type: 'load', url: 'https://cdn.example/kokoro.web.js', sha256: '0'.repeat(64), model: 'm', dtype: 'q8', device: 'wasm' })
    expect(r).toMatchObject({ id: 1, type: 'error' })
    expect(String(r.error)).toMatch(/fingerprint.*not run/)
    expect(createObjectURL).not.toHaveBeenCalled() // never turned into something importable
    expect((globalThis as { ran?: boolean }).ran).toBeUndefined()
  })

  it('says so when the download fails, and will not speak unloaded', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 503 })) as typeof fetch
    const r = await send({ id: 2, type: 'load', url: 'u', sha256: 'x', model: 'm', dtype: 'q8', device: 'wasm' })
    expect(String(r.error)).toMatch(/didn't download \(503\)/)
    const g = await send({ id: 3, type: 'generate', text: 'hi' })
    expect(String(g.error)).toMatch(/not loaded/)
  })
})
