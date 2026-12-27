import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(), available: true, backend: 'gnome_libsecret' }))
vi.mock('electron', () => ({
  app: { on: vi.fn() }, shell: {}, session: {}, net: {}, protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  ipcMain: { handle: (ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn) },
  safeStorage: {
    isEncryptionAvailable: () => h.available,
    getSelectedStorageBackend: () => h.backend,
    encryptString: (t: string) => Buffer.from(`#${t}`),
    decryptString: (b: Buffer) => { const t = b.toString(); if (t[0] !== '#') throw new Error('not ours'); return t.slice(1) },
  },
}))
import { registerSecretsIpc } from '../../../src/main/secrets'

const call = (channel: string, arg: unknown, url = 'app://latch/index.html') => h.ipc.get(channel)!({ senderFrame: { url, parent: null } }, arg)
beforeEach(() => { h.available = true; h.backend = 'gnome_libsecret'; registerSecretsIpc() })

describe('secrets', () => {
  it('seal and open, with null for one it cannot', () => {
    const sealed = call('secrets:seal', ['a', 5]) as string[]
    expect(sealed[1]).toBeNull()
    expect(call('secrets:open', [sealed[0], 'AAAA'])).toEqual(['a', null])
  })

  it('seal nothing without a real key', () => {
    h.available = false
    expect(call('secrets:seal', ['a'])).toEqual([null])
    h.available = true
    h.backend = 'basic_text'
    vi.stubGlobal('process', { ...process, platform: 'linux' })
    expect(call('secrets:seal', ['a'])).toEqual([null])
    vi.unstubAllGlobals()
  })

  it('take only lists, and only from the app', () => {
    expect(() => call('secrets:seal', 'a')).toThrow('list')
    expect(() => call('secrets:open', [], 'https://evil.test/')).toThrow('Blocked')
  })
})
