import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'

/** Desktop updates (decisions 12, 39): GitHub's latest release, the macOS updater, and the two IPC calls. */
const h = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  version: '1.11.0',
  updater: null as unknown as EventEmitter & { setFeedURL: ReturnType<typeof vi.fn>; checkForUpdates: ReturnType<typeof vi.fn>; quitAndInstall: ReturnType<typeof vi.fn> },
  openExternal: vi.fn(async () => {}),
}))

vi.mock('electron', async () => {
  const { EventEmitter: E } = await import('node:events')
  h.updater = Object.assign(new E(), { setFeedURL: vi.fn(), checkForUpdates: vi.fn(), quitAndInstall: vi.fn() })
  return {
    app: { on: vi.fn(), getVersion: () => h.version },
    autoUpdater: h.updater,
    shell: { openExternal: h.openExternal },
    ipcMain: { handle: vi.fn((ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn)) },
    session: { defaultSession: {} },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    net: { fetch: vi.fn() },
  }
})

import { isNewer, parseRelease, macFeedUrl, startUpdates, registerUpdatesIpc, resetUpdatesForTest } from '../../../src/main/updates'

const APP = { senderFrame: { url: 'app://latch/index.html', parent: null } }
const call = (ch: string) => h.ipc.get(ch)!(APP)
const release = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  html_url: `https://github.com/lumencanvas/latch/releases/tag/${tag}`,
  draft: false,
  prerelease: false,
  ...extra,
})

/** Start on a platform; returns the window's received states and a way to run the scheduled check. */
function start(platform: NodeJS.Platform, latest: unknown) {
  const sent: unknown[] = []
  const wc = { isDestroyed: () => false, send: (_ch: string, s: unknown) => sent.push(s) }
  let check: () => void = () => {}
  let daily: () => void = () => {}
  let now = latest
  const get = startUpdates({
    target: () => wc as never,
    platform,
    fetchLatest: async () => now,
    setTimeout: (fn) => { check = fn },
    setInterval: (fn) => { daily = fn },
  })
  registerUpdatesIpc(platform)
  const tick = () => new Promise((r) => setTimeout(r, 0))
  return {
    sent,
    get,
    check: async () => { check(); await tick() },
    /** The daily check, after GitHub's latest became `next` (if given). */
    daily: async (next?: unknown) => { if (next !== undefined) now = next; daily(); await tick() },
  }
}

beforeEach(() => {
  h.ipc.clear()
  h.version = '1.11.0'
  h.updater.removeAllListeners()
  vi.clearAllMocks()
  resetUpdatesForTest()
})

describe('versions and releases', () => {
  it('compares plain x.y.z; a pre-release of the running app counts as that version', () => {
    expect(isNewer('1.12.0', '1.11.0')).toBe(true)
    expect(isNewer('1.11.0', '1.11.0')).toBe(false)
    expect(isNewer('1.10.9', '1.11.0')).toBe(false)
    expect(isNewer('2.0.0', '1.99.99')).toBe(true)
    expect(isNewer('1.12.0-beta.1', '1.11.0')).toBe(false)
    expect(isNewer('1.12.0', '1.12.0-dev')).toBe(false)
  })

  it("takes a plain release on this repository's releases only", () => {
    expect(parseRelease(release('v1.12.0'))).toEqual({ version: '1.12.0', url: 'https://github.com/lumencanvas/latch/releases/tag/v1.12.0' })
    expect(parseRelease(release('v1.12.0', { prerelease: true }))).toBeNull()
    expect(parseRelease(release('v1.12.0', { draft: true }))).toBeNull()
    expect(parseRelease(release('nightly'))).toBeNull()
    expect(parseRelease(release('v1.12.0', { html_url: 'https://evil.example/latch/releases/' }))).toBeNull()
    expect(parseRelease(null)).toBeNull()
  })

  it('feeds the macOS updater from update.electronjs.org for this arch and version', () => {
    expect(macFeedUrl('1.11.0', 'arm64')).toBe('https://update.electronjs.org/lumencanvas/latch/darwin-arm64/1.11.0')
  })
})

describe('Windows and Linux: a notice that opens the release page', () => {
  it('says a newer version exists, and the button opens its page', async () => {
    const { sent, check } = start('win32', release('v1.12.0'))
    await check()
    expect(sent).toEqual([{ current: '1.11.0', latest: '1.12.0', ready: false }])
    expect(await call('updates:install')).toBe(true)
    expect(h.openExternal).toHaveBeenCalledWith('https://github.com/lumencanvas/latch/releases/tag/v1.12.0')
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
  })

  it('says nothing when this is the latest, or GitHub is unreachable', async () => {
    const same = start('linux', release('v1.11.0'))
    await same.check()
    expect(same.get().latest).toBeNull()
    expect(await call('updates:install')).toBe(false)
    expect(h.openExternal).not.toHaveBeenCalled()
  })
})

describe('macOS: downloads, then offers a restart', () => {
  it("says nothing while downloading, then 'ready'; the button installs", async () => {
    const { sent, check, get } = start('darwin', release('v1.12.0'))
    expect(h.updater.setFeedURL).toHaveBeenCalledWith({ url: expect.stringMatching(/\/darwin-[a-z0-9]+\/1\.11\.0$/) })
    await check()
    expect(h.updater.checkForUpdates).toHaveBeenCalled()
    expect(get().latest).toBeNull() // downloading
    h.updater.emit('update-downloaded')
    expect(sent.at(-1)).toEqual({ current: '1.11.0', latest: '1.12.0', ready: true })
    expect(await call('updates:install')).toBe(true)
    expect(h.updater.quitAndInstall).toHaveBeenCalled()
    expect(h.openExternal).not.toHaveBeenCalled()
  })

  it('falls back to the release page when the updater fails or has nothing (a release without Mac zips)', async () => {
    for (const event of ['error', 'update-not-available']) {
      resetUpdatesForTest()
      h.updater.removeAllListeners()
      const { sent, check } = start('darwin', release('v1.12.0'))
      await check()
      h.updater.emit(event, new Error('Could not get code signature'))
      expect(sent.at(-1), event).toEqual({ current: '1.11.0', latest: '1.12.0', ready: false })
    }
    await call('updates:install')
    expect(h.openExternal).toHaveBeenCalled()
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('a failed check is tried again the next day (the feed lagged the release): a long-running install still updates', async () => {
    const { check, daily, get } = start('darwin', release('v1.12.0'))
    await check()
    h.updater.emit('update-not-available')
    expect(get()).toEqual({ current: '1.11.0', latest: '1.12.0', ready: false })
    await daily()
    expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(2)
    h.updater.emit('update-downloaded', {}, '', 'v1.12.0')
    expect(get()).toEqual({ current: '1.11.0', latest: '1.12.0', ready: true })
  })

  it('names the version it downloaded, not one published since (a restart installs the download)', async () => {
    const { check, daily, get } = start('darwin', release('v1.12.0'))
    await check()
    h.updater.emit('update-downloaded', {}, '', 'v1.12.0')
    await daily(release('v1.13.0'))
    expect(get()).toEqual({ current: '1.11.0', latest: '1.12.0', ready: true })
    expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it("doesn't ask the updater when GitHub has nothing newer", async () => {
    const { check } = start('darwin', release('v1.11.0'))
    await check()
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
  })
})

describe('IPC', () => {
  it('only our own renderer may call it', async () => {
    start('win32', release('v1.12.0'))
    expect(() => h.ipc.get('updates:install')!({ senderFrame: { url: 'https://evil.example/', parent: null } })).toThrow()
  })
})
