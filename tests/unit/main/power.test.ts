import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'

/** 1.3: the desktop keep-awake blocker and its one IPC call. */
const h = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  started: new Set<number>(),
  next: 1,
}))

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  shell: { openExternal: vi.fn() },
  ipcMain: { handle: vi.fn((ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn)) },
  session: { defaultSession: {} },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  net: { fetch: vi.fn() },
  powerSaveBlocker: {
    start: vi.fn(() => { const id = h.next++; h.started.add(id); return id }),
    stop: vi.fn((id: number) => h.started.delete(id)),
    isStarted: (id: number) => h.started.has(id),
  },
}))

import { registerPowerIpc } from '../../../src/main/power'

const APP = 'app://latch/index.html'
let nextContents = 1
function contents() {
  return Object.assign(new EventEmitter(), { id: nextContents++ })
}
const call = (sender: unknown, arg: unknown, url = APP) =>
  h.ipc.get('power:keepAwake')!({ sender, senderFrame: { url, parent: null } }, arg)

beforeEach(() => {
  h.ipc.clear()
  h.started.clear()
  registerPowerIpc()
})

describe('power:keepAwake', () => {
  it('starts one blocker per window and stops it on false', () => {
    const wc = contents()
    expect(call(wc, true)).toBe(true)
    expect(call(wc, true)).toBe(true)
    expect(h.started.size).toBe(1)
    expect(call(wc, false)).toBe(false)
    expect(h.started.size).toBe(0)
  })

  it('releases when the page reloads, navigates, crashes or closes', () => {
    for (const [event, details] of [['did-start-navigation', { isMainFrame: true }], ['render-process-gone', {}], ['destroyed', undefined]] as const) {
      const wc = contents()
      call(wc, true)
      expect(h.started.size).toBe(1)
      wc.emit(event, details)
      expect(h.started.size, event).toBe(0)
    }
    const wc = contents()
    call(wc, true)
    wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true }) // a hash change keeps it
    expect(h.started.size).toBe(1)
  })

  it('takes only a boolean, and only from the app', () => {
    expect(() => call(contents(), 'yes')).toThrow(/true or false/)
    expect(() => call(contents(), true, 'https://evil.example/')).toThrow(/untrusted/)
    expect(h.started.size).toBe(0)
  })
})
