/** Trying a request template: on the connection's real settings, though the editor only sees hidden ones. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { useHttpTemplateForm } from '@/composables/useHttpTemplateForm'
import { getConnectionManager } from '@/services/connections'
import type { BaseConnectionConfig, HttpConnectionConfig } from '@/services/connections/types'

const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
let scope: EffectScope
let form: ReturnType<typeof useHttpTemplateForm>
const connection = () => getConnectionManager().getConnection('api') as HttpConnectionConfig

beforeEach(() => {
  fetched.mockReset().mockImplementation(async () => Response.json({ ok: 1 }))
  vi.stubGlobal('fetch', fetched)
  getConnectionManager().replaceConnections([{ id: 'api', name: 'API', protocol: 'http', baseUrl: 'https://api.test', headers: { 'X-Key': 'k' } } as unknown as BaseConnectionConfig])
  scope = effectScope()
  form = scope.run(useHttpTemplateForm)!
  form.load({ id: 't', name: 'User', method: 'GET', path: '/users/{{id}}', parameters: [{ name: 'id', type: 'number', required: true }] })
})
afterEach(() => { scope.stop(); getConnectionManager().replaceConnections([]); vi.unstubAllGlobals() })

describe('testing a template', () => {
  it("sends the connection's own headers, which the editor can't see", async () => {
    expect(connection().headers!['X-Key']).not.toBe('k')
    form.form.parameters[0].trial = '7'
    await form.test(connection())
    expect(form.result.value).toEqual({ body: { ok: 1 } })
    const [url, init] = fetched.mock.calls.at(-1)!
    expect([url, init.headers]).toEqual(['https://api.test/users/7', { 'X-Key': 'k' }])
    expect(connection().templates).toBeUndefined() // nothing is saved by trying it
  })

  it('says what went wrong, and drops an answer that comes too late', async () => {
    await form.test(connection())
    expect(form.result.value).toMatchObject({ error: expect.stringContaining('id') })
    form.form.parameters[0].trial = '7'
    const late = form.test(connection())
    form.load()
    await late
    expect([form.testing.value, form.result.value]).toEqual([false, null])
  })
})
