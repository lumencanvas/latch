/** The desktop app stores a connection's secrets encrypted, and never loses one it can't open. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasUnsealed, openConnections, sealConnections } from '@/services/connections/sealedSecrets'
import type { BaseConnectionConfig } from '@/services/connections/types'

const configs = (over: object = {}) => [
  { id: 'mq', name: 'Broker', protocol: 'mqtt', url: 'wss://me:pw@broker.test', username: 'me', password: 'hunter2', ...over },
  { id: 'api', name: 'API', protocol: 'http', baseUrl: 'https://api.test', headers: { 'X-Key': 'sesame', Accept: 'text/plain' }, timeout: 1000 },
] as unknown as BaseConnectionConfig[]

const seal = vi.fn(async (texts: string[]) => texts.map((t): string | null => btoa(t)))
const open = vi.fn(async (sealed: string[]) => sealed.map((t): string | null => atob(t)))
const desktop = () => { (window as { electronAPI?: unknown }).electronAPI = { secrets: { seal, open } } }

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'warn').mockImplementation(() => {}); desktop() })
afterEach(() => { delete (window as { electronAPI?: unknown }).electronAPI; vi.restoreAllMocks() })

describe('sealed connections', () => {
  it('hold no secret, keep the rest readable, and open as they were', async () => {
    const stored = await sealConnections(configs())
    expect(JSON.stringify(stored)).not.toMatch(/hunter2|sesame|me:pw/)
    expect(stored[1]).toMatchObject({ baseUrl: 'https://api.test', headers: { Accept: 'text/plain' }, timeout: 1000 })
    expect([hasUnsealed(configs()), hasUnsealed(stored)]).toEqual([true, false])
    expect(await openConnections(stored)).toEqual(configs())
  })

  it('are as typed where there is no key: in a browser, or when it fails', async () => {
    seal.mockImplementationOnce(async (t) => t.map(() => null))
    expect(await sealConnections(configs())).toEqual(configs())
    seal.mockRejectedValueOnce(new Error('locked'))
    expect(await sealConnections(configs())).toEqual(configs())
    delete (window as { electronAPI?: unknown }).electronAPI
    expect(await sealConnections(configs())).toEqual(configs())
    expect(hasUnsealed(configs())).toBe(false)
  })

  it("that can't be opened are blank, and a save puts them back unless another was typed", async () => {
    const stored = await sealConnections(configs())
    open.mockImplementationOnce(async (t) => t.map(() => null))
    const blank = await openConnections(stored)
    expect(blank[0]).toMatchObject({ url: 'wss://broker.test', password: '' })
    expect(blank[1]).toMatchObject({ headers: { 'X-Key': '', Accept: 'text/plain' } })
    expect(await sealConnections(blank)).toEqual(stored)
    const typed = await sealConnections([{ ...blank[0], password: 'new' } as BaseConnectionConfig, blank[1]])
    expect((await openConnections(typed))[0]).toMatchObject({ password: 'new', url: 'wss://me:pw@broker.test' })
  })
})
