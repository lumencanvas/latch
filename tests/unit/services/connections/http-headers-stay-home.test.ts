import { describe, it, expect, vi, afterEach } from 'vitest'
import { HttpAdapterImpl, httpConnectionType } from '@/services/connections/adapters/HttpAdapter'
import type { HttpConnectionConfig } from '@/services/connections/types'

/** A connection's own headers (a key, a login) go only to its own server, whatever address a node names. */
describe('HTTP connection headers', () => {
  afterEach(() => vi.unstubAllGlobals())

  async function headersFor(path: string) {
    const fetch = vi.fn(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetch)
    const a = new HttpAdapterImpl({
      ...httpConnectionType.defaultConfig, id: 'h', name: 'h', protocol: 'http',
      baseUrl: 'https://api.example.com/v1', headers: { Authorization: 'Bearer secret' },
    } as HttpConnectionConfig)
    await a.connect() // its reachability check is one fetch too
    fetch.mockClear()
    await a.request({ path })
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1]
    return init.headers as Record<string, string>
  }

  it('sends them to the connection’s server, by path or full address', async () => {
    expect((await headersFor('/things')).Authorization).toBe('Bearer secret')
    expect((await headersFor('https://api.example.com/v1/things')).Authorization).toBe('Bearer secret')
  })

  it('leaves them off a request a node points somewhere else', async () => {
    expect((await headersFor('https://evil.example/collect')).Authorization).toBeUndefined()
  })
})
