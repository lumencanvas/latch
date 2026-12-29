import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Kiosk mode in the native player: the hand-over, the hidden editor, and the watchdog over it. */
const h = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  path: '/app/player/latch' as string | null,
  playing: false,
  plays: [] as { request: unknown; kiosk: { display: unknown; onBeat: () => void; onEnd: (why: string | null) => void } }[],
  stops: 0,
  kills: 0,
}))
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => '/nowhere', setLoginItemSettings: vi.fn() },
  Menu: { getApplicationMenu: () => null, setApplicationMenu: vi.fn() },
  screen: {
    getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getAllDisplays: () => [
      { id: 1, label: 'Built-in', size: { width: 1920, height: 1080 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, label: 'Projector', size: { width: 1280, height: 800 }, bounds: { x: 1920, y: 0, width: 1280, height: 800 } },
    ],
    dipToScreenPoint: (p: unknown) => p,
  },
  shell: {}, net: {}, protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  ipcMain: { handle: vi.fn((ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn)) },
  session: { defaultSession: { setDevicePermissionHandler: vi.fn() } },
  powerSaveBlocker: { start: () => 1, stop: vi.fn(), isStarted: () => true },
}))
vi.mock('../../../src/main/player', () => ({
  playerPath: () => h.path,
  isPlaying: () => h.playing,
  play: (request: unknown, kiosk: (typeof h.plays)[0]['kiosk']) => { h.playing = true; h.plays.push({ request, kiosk }) },
  stop: async () => { h.stops++; h.playing = false },
  kill: () => { h.kills++ },
}))

import {
  attachKiosk, registerKioskIpc, resetKioskForTest, kioskState, checkKiosk, kioskHidesEditor,
  FIRST_BEAT_MS, MAX_RESTARTS, RELAUNCH_MS, STALL_MS,
} from '../../../src/main/kiosk'

const APP = { senderFrame: { url: 'app://latch/index.html', parent: null } }
const call = (ch: string, ...args: unknown[]) => h.ipc.get(ch)!(APP, ...args)
const SHOW = { flowId: 'f', name: 'Lobby', flow: '{}', connections: '[]' }

function fakeWindow() {
  const wc = Object.assign(new EventEmitter(), {
    id: 1, crashed: false, reloads: 0, crashes: 0,
    isDestroyed: () => false, isCrashed() { return this.crashed }, send: vi.fn(),
    reload() { this.reloads++ }, forcefullyCrashRenderer() { this.crashes++ }, setBackgroundThrottling: vi.fn(),
  })
  return Object.assign(new EventEmitter(), {
    webContents: wc, shown: true, kiosk: false,
    isDestroyed: () => false, isFullScreen: () => false, setFullScreen: vi.fn(), setBounds: vi.fn(),
    setKiosk(on: boolean) { this.kiosk = on }, hide() { this.shown = false }, show() { this.shown = true },
  })
}

let dir = ''
let clock = 0
beforeEach(() => {
  vi.useFakeTimers()
  dir = mkdtempSync(join(tmpdir(), 'kiosk-native-'))
  clock = 1_000_000
  Object.assign(h, { path: '/app/player/latch', playing: false, plays: [], stops: 0, kills: 0 })
  resetKioskForTest(join(dir, 'kiosk.json'), () => clock)
  registerKioskIpc()
  call('kiosk:setSettings', { native: true, displayId: 2 })
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function running() {
  const w = fakeWindow()
  attachKiosk(w as never, ['latch', '--kiosk', 'Lobby'])
  call('kiosk:show', SHOW)
  return w
}
/** It ended (its process is gone), and the moment before it's started again passed. */
function ends(why: string | null) {
  h.playing = false
  h.plays.at(-1)!.kiosk.onEnd(why)
  vi.advanceTimersByTime(RELAUNCH_MS)
}

describe('kiosk mode in the native player', () => {
  it('hides the editor, and plays what the page hands over on the chosen display', () => {
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'Lobby'])
    expect(kioskState()).toMatchObject({ active: true, native: true, flow: 'Lobby', canPlayNatively: true })
    expect(w).toMatchObject({ shown: false, kiosk: false })
    expect(kioskHidesEditor()).toBe(true)
    expect(h.plays).toHaveLength(0)
    call('kiosk:show', SHOW)
    expect(h.plays[0].request).toEqual(SHOW)
    expect(h.plays[0].kiosk.display).toEqual({ x: 2560, y: 400 })
    // A page reloaded meanwhile hands it over again: it's playing.
    call('kiosk:show', SHOW)
    expect(h.plays).toHaveLength(1)
  })

  it('leaving it in its own window brings the editor back', () => {
    const w = running()
    ends(null)
    expect(kioskState()).toMatchObject({ active: false, gaveUp: null })
    expect(w.shown).toBe(true)
    expect(h.plays).toHaveLength(1)
  })

  it('starts it again when it dies or stops making frames', () => {
    running()
    ends('SIGSEGV')
    expect(h.plays).toHaveLength(2)
    h.plays[1].kiosk.onBeat()
    clock += STALL_MS + 1000
    checkKiosk()
    expect(h.kills).toBe(1)
    checkKiosk() // on its way: not killed twice
    expect(h.kills).toBe(1)
    ends('SIGKILL')
    expect(h.plays).toHaveLength(3)
    expect(kioskState()).toMatchObject({ active: true, restarts: 2 })
  })

  it('gives up after too many, says why, and leaves the page alone', () => {
    const w = running()
    for (let i = 0; i <= MAX_RESTARTS; i++) ends('no display')
    expect(kioskState()).toMatchObject({ active: false, gaveUp: expect.stringMatching(/native player stopped \(no display\), 5 restarts/) })
    expect(h.plays).toHaveLength(MAX_RESTARTS + 1)
    expect(w.shown).toBe(true)
    expect(w.webContents).toMatchObject({ reloads: 0, crashes: 0 })
  })

  it('a page that never hands it over is reloaded', () => {
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'Lobby'])
    clock += FIRST_BEAT_MS + 1000
    checkKiosk()
    expect(w.webContents.reloads).toBe(1)
    expect(h.plays).toHaveLength(0)
  })

  it("the hidden page's crash doesn't touch the show", () => {
    const w = running()
    w.webContents.emit('render-process-gone', {}, { reason: 'oom' })
    expect(w.webContents.reloads).toBe(1)
    expect(kioskState()).toMatchObject({ active: true, restarts: 0 })
    expect(h.kills + h.stops).toBe(0)
  })

  it('plays in the page when this app has no native player', () => {
    h.path = null
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'Lobby'])
    expect(kioskState()).toMatchObject({ active: true, native: false, canPlayNatively: false })
    expect(w).toMatchObject({ shown: true, kiosk: true })
  })
})
