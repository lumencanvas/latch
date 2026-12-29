import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Kiosk mode (decision 37, K1): settings, the window, keys, the watchdog and remembered devices. */
const h = vi.hoisted(() => ({
  ipc: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  started: new Set<number>(),
  next: 1,
  menu: { name: 'app menu' } as unknown,
  deviceHandler: undefined as unknown,
  loginItem: vi.fn(),
  appEvents: new Map<string, () => void>(),
}))

vi.mock('electron', () => ({
  app: {
    on: vi.fn((ev: string, fn: () => void) => h.appEvents.set(ev, fn)),
    getPath: () => '/nowhere',
    setLoginItemSettings: h.loginItem,
  },
  Menu: { getApplicationMenu: () => h.menu, setApplicationMenu: (m: unknown) => { h.menu = m } },
  screen: {
    getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getAllDisplays: () => [
      { id: 1, label: 'Built-in', size: { width: 1920, height: 1080 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, label: 'Projector', size: { width: 1280, height: 800 }, bounds: { x: 1920, y: 0, width: 1280, height: 800 } },
    ],
  },
  shell: { openExternal: vi.fn() },
  ipcMain: { handle: vi.fn((ch: string, fn: (e: unknown, ...a: unknown[]) => unknown) => h.ipc.set(ch, fn)) },
  session: { defaultSession: { setDevicePermissionHandler: (fn: unknown) => { h.deviceHandler = fn } } },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  net: { fetch: vi.fn() },
  powerSaveBlocker: {
    start: vi.fn(() => { const id = h.next++; h.started.add(id); return id }),
    stop: vi.fn((id: number) => h.started.delete(id)),
    isStarted: (id: number) => h.started.has(id),
  },
}))

import {
  attachKiosk, registerKioskIpc, resetKioskForTest, kioskArg, cleanSettings, kioskState, checkKiosk,
  STALL_MS, FIRST_BEAT_MS, EXIT_HOLD_MS, MAX_RESTARTS,
} from '../../../src/main/kiosk'
import { devicePicked, deviceAllowed, resetDevicesForTest, registerDevicesIpc } from '../../../src/main/devices'

const APP = { senderFrame: { url: 'app://latch/index.html', parent: null } }
const call = (ch: string, ...args: unknown[]) => h.ipc.get(ch)!(APP, ...args)

function fakeWindow() {
  const wc = Object.assign(new EventEmitter(), {
    id: 100 + h.next++, // power.ts keys its blockers by id: a fresh one per window
    sent: [] as unknown[],
    crashed: false,
    reloads: 0,
    crashes: 0,
    throttling: true,
    isDestroyed: () => false,
    isCrashed() { return this.crashed },
    send(_ch: string, s: unknown) { this.sent.push(s) },
    reload() { this.reloads++; this.crashed = false },
    forcefullyCrashRenderer() { this.crashes++; this.crashed = true },
    setBackgroundThrottling(on: boolean) { this.throttling = on },
  })
  const w = Object.assign(new EventEmitter(), {
    webContents: wc,
    kiosk: false,
    bounds: null as unknown,
    isDestroyed: () => false,
    isFullScreen: () => false,
    setFullScreen: vi.fn(),
    setBounds(b: unknown) { this.bounds = b },
    setKiosk(on: boolean) { this.kiosk = on },
  })
  return w
}
const key = (k: string, mods: Partial<{ control: boolean; meta: boolean; shift: boolean; alt: boolean }> = {}, type = 'keyDown') => {
  const e = { prevented: false, preventDefault() { this.prevented = true } }
  return { e, input: { type, key: k, control: false, meta: false, shift: false, alt: false, isAutoRepeat: false, ...mods } }
}

let dir = ''
let clock = 0
beforeEach(() => {
  vi.useFakeTimers()
  dir = mkdtempSync(join(tmpdir(), 'kiosk-'))
  clock = 1_000_000
  resetKioskForTest(join(dir, 'kiosk.json'), () => clock)
  resetDevicesForTest(join(dir, 'devices.json'))
  h.ipc.clear()
  h.started.clear()
  h.menu = { name: 'app menu' }
  h.deviceHandler = undefined
  registerKioskIpc()
  registerDevicesIpc()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('starting it', () => {
  it('reads the launch flag: --kiosk, --kiosk <flow>, --kiosk=<flow>', () => {
    expect(kioskArg(['latch'])).toEqual({ on: false, flow: null })
    expect(kioskArg(['latch', '--kiosk'])).toEqual({ on: true, flow: null })
    expect(kioskArg(['latch', '--kiosk', 'Lobby wall'])).toEqual({ on: true, flow: 'Lobby wall' })
    expect(kioskArg(['latch', '--kiosk', '--other'])).toEqual({ on: true, flow: null })
    expect(kioskArg(['latch', '--kiosk=abc'])).toEqual({ on: true, flow: 'abc' })
  })

  it('keeps only known settings of the right type, and saves them', () => {
    expect(cleanSettings({ flowId: 'f1', displayId: 'two', startAtLaunch: 'yes', extra: 1 })).toEqual({
      flowId: 'f1', flowName: '', displayId: null, startAtLaunch: false, openAtLogin: false, native: false,
    })
    call('kiosk:setSettings', { flowId: 'f1', flowName: 'Lobby', displayId: 2, startAtLaunch: true })
    expect(JSON.parse(readFileSync(join(dir, 'kiosk.json'), 'utf8'))).toMatchObject({ flowId: 'f1', displayId: 2, startAtLaunch: true })
  })

  it('opening at login sets the login item (macOS and Windows)', () => {
    call('kiosk:setSettings', { openAtLogin: true })
    if (process.platform === 'darwin' || process.platform === 'win32') expect(h.loginItem).toHaveBeenCalledWith({ openAtLogin: true })
    else expect(h.loginItem).not.toHaveBeenCalled()
  })

  it('starts at launch with the flag, fills the chosen display, keeps it awake, removes the menu', () => {
    call('kiosk:setSettings', { displayId: 2 })
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'Lobby wall'])
    expect(kioskState()).toMatchObject({ active: true, flow: 'Lobby wall' })
    expect(w.kiosk).toBe(true)
    expect(w.bounds).toEqual({ x: 1920, y: 0, width: 1280, height: 800 })
    expect(h.started.size).toBe(1)
    expect(h.menu).toBeNull()
    expect(w.webContents.throttling).toBe(false)
  })

  it('takes the display blocker again after a reload (power.ts releases it on every navigation)', () => {
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'f'])
    expect(h.started.size).toBe(1)
    w.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(h.started.size).toBe(0)
    call('kiosk:alive')
    expect(h.started.size).toBe(1)
  })

  it('starting again while it runs changes nothing, and leaving still brings the menu back', () => {
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'f'])
    call('kiosk:start', 'g')
    expect(kioskState()).toMatchObject({ active: true, flow: 'f' })
    const k = key('Q', { meta: true, shift: true })
    w.webContents.emit('before-input-event', k.e, k.input)
    vi.advanceTimersByTime(EXIT_HOLD_MS)
    expect(h.menu).toEqual({ name: 'app menu' })
  })

  it('without a flow it says to choose one, and stays out of kiosk mode', () => {
    const w = fakeWindow()
    attachKiosk(w as never, ['latch'])
    call('kiosk:start')
    expect(kioskState()).toMatchObject({ active: false, gaveUp: expect.stringMatching(/Choose the flow/) })
    expect(w.kiosk).toBe(false)
  })
})

describe('keys', () => {
  function running() {
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'f'])
    const press = (k: ReturnType<typeof key>) => { w.webContents.emit('before-input-event', k.e, k.input); return k.e.prevented }
    return { w, press }
  }

  it('swallows quit, close, reload and Escape while it runs', () => {
    const { press } = running()
    expect(press(key('q', { meta: true }))).toBe(true)
    expect(press(key('w', { control: true }))).toBe(true)
    expect(press(key('F4', { alt: true }))).toBe(true)
    expect(press(key('r', { meta: true }))).toBe(true)
    expect(press(key('Escape'))).toBe(true)
    expect(press(key('a'))).toBe(false) // a flow's own keys still work
  })

  it('leaves only when the chord is held for two seconds; letting go early cancels', () => {
    const { w, press } = running()
    press(key('Q', { meta: true, shift: true }))
    vi.advanceTimersByTime(EXIT_HOLD_MS - 500)
    press(key('Q', { meta: true, shift: true }, 'keyUp'))
    vi.advanceTimersByTime(1000)
    expect(kioskState().active).toBe(true)
    press(key('Q', { control: true, shift: true }))
    press(key('Q', { control: true, shift: true })) // key repeat while held
    vi.advanceTimersByTime(EXIT_HOLD_MS)
    expect(kioskState()).toMatchObject({ active: false, gaveUp: null })
    expect(w.kiosk).toBe(false)
    expect(h.started.size).toBe(0)
    expect(h.menu).toEqual({ name: 'app menu' })
  })

  it("closing the window is refused while it runs, but quitting the app (shutdown, logout) isn't", () => {
    const { w } = running()
    const close = { prevented: false, preventDefault() { this.prevented = true } }
    w.emit('close', close)
    expect(close.prevented).toBe(true)
    h.appEvents.get('before-quit')!()
    const again = { prevented: false, preventDefault() { this.prevented = true } }
    w.emit('close', again)
    expect(again.prevented).toBe(false)
  })

  it('Windows ending the session (logoff, shutdown) lets the window close', () => {
    const { w } = running()
    w.emit('session-end')
    const close = { prevented: false, preventDefault() { this.prevented = true } }
    w.emit('close', close)
    expect(close.prevented).toBe(false)
  })
})

describe('watchdog', () => {
  function running() {
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'f'])
    return w
  }

  it('a crashed page is reloaded and the kiosk carries on', () => {
    const w = running()
    w.webContents.crashed = true
    w.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(w.webContents.reloads).toBe(1)
    expect(kioskState()).toMatchObject({ active: true, restarts: 1 })
  })

  it('ten seconds without a frame restarts the page (crash, then reload)', () => {
    const w = running()
    call('kiosk:alive')
    clock += STALL_MS - 1000
    checkKiosk()
    expect(w.webContents.crashes).toBe(0)
    clock += 2000
    checkKiosk()
    expect(w.webContents.crashes).toBe(1)
    w.webContents.emit('render-process-gone', {}, { reason: 'killed' })
    expect(w.webContents.reloads).toBe(1)
    expect(kioskState().restarts).toBe(1) // counted once, not again for the crash it caused
  })

  it("a flow that never starts playing counts as stalled after its grace period", () => {
    const w = running()
    clock += FIRST_BEAT_MS - 1000
    checkKiosk()
    expect(w.webContents.crashes).toBe(0)
    clock += 2000
    checkKiosk()
    expect(w.webContents.crashes).toBe(1)
  })

  it('gives up after too many restarts in ten minutes, leaves kiosk mode and says why', () => {
    const w = running()
    for (let i = 0; i <= MAX_RESTARTS; i++) {
      clock += 1000
      w.webContents.crashed = true
      w.webContents.emit('render-process-gone', {}, { reason: 'oom' })
    }
    expect(kioskState()).toMatchObject({ active: false, gaveUp: expect.stringMatching(/5 restarts in ten minutes/) })
    expect(w.kiosk).toBe(false)
    expect(w.webContents.crashed).toBe(false) // reloaded once more, into the editor
  })

  it('giving up on a stalled page still reloads it, so it can say why', () => {
    const w = running()
    for (let i = 0; i <= MAX_RESTARTS; i++) {
      clock += FIRST_BEAT_MS + 1000
      checkKiosk()
      w.webContents.emit('render-process-gone', {}, { reason: 'killed' })
    }
    expect(kioskState()).toMatchObject({ active: false, gaveUp: expect.stringMatching(/didn't start, 5 restarts/) })
    expect(w.webContents.crashes).toBe(MAX_RESTARTS + 1)
    expect(w.webContents.reloads).toBe(MAX_RESTARTS + 1)
  })

  it("restarts spread over more than ten minutes don't add up", () => {
    const w = running()
    for (let i = 0; i < MAX_RESTARTS * 2; i++) {
      clock += 3 * 60_000
      w.webContents.crashed = true
      w.webContents.emit('render-process-gone', {}, { reason: 'oom' })
    }
    expect(kioskState().active).toBe(true)
  })

  it("the page's problem (the flow is gone) ends kiosk mode with its message", () => {
    running()
    call('kiosk:problem', 'There is no flow called "Lobby wall".')
    expect(kioskState()).toMatchObject({ active: false, gaveUp: 'There is no flow called "Lobby wall".' })
  })
})

describe('remembered devices', () => {
  const ORIGIN = 'app://latch'
  const serial = (portId: string, vendorId?: string, productId?: string, serialNumber?: string) => ({ deviceType: 'serial', origin: ORIGIN, device: { portId, vendorId, productId, serialNumber } })

  it('a device picked in the chooser is remembered by its USB ids and listed', async () => {
    devicePicked({ type: 'serial', id: 'p1', vendorId: 0x0403, productId: 0x6001, serialNumber: 'EN123', name: 'DMX USB PRO' })
    devicePicked({ type: 'serial', id: 'p2', name: 'Bluetooth-Incoming-Port' }) // no USB ids: not remembered
    expect(await call('devices:list')).toEqual([{ type: 'serial', vendorId: 0x0403, productId: 0x6001, serialNumber: 'EN123', name: 'DMX USB PRO' }])
    expect(JSON.parse(readFileSync(join(dir, 'devices.json'), 'utf8'))).toHaveLength(1)
  })

  it('granted again only while the kiosk runs; outside it no handler is installed (session grants as before)', () => {
    devicePicked({ type: 'serial', id: 'p1', vendorId: 1027, productId: 24577, serialNumber: 'EN123', name: 'DMX' })
    expect(h.deviceHandler).toBeUndefined()
    const w = fakeWindow()
    attachKiosk(w as never, ['latch', '--kiosk', 'f'])
    expect(typeof h.deviceHandler).toBe('function')
    const allowed = h.deviceHandler as typeof deviceAllowed
    expect(allowed(serial('new-id-after-restart', '1027', '24577', 'EN123'))).toBe(true)
    expect(allowed(serial('x', '1027', '24577', 'OTHER'))).toBe(false) // a second identical interface
    expect(allowed(serial('x', '1027', '24577'))).toBe(false) // one that reports no serial number
    expect(allowed(serial('x', '9999', '1'))).toBe(false)
    expect(allowed({ ...serial('x', '1027', '24577', 'EN123'), origin: 'https://evil.example' })).toBe(false)
    expect(allowed(serial('p1'))).toBe(true) // picked this session
    const k = key('Q', { meta: true, shift: true })
    w.webContents.emit('before-input-event', k.e, k.input)
    vi.advanceTimersByTime(EXIT_HOLD_MS)
    expect(h.deviceHandler).toBeNull()
  })

  it('can be forgotten', async () => {
    devicePicked({ type: 'hid', id: 'h1', vendorId: 0x0fd9, productId: 0x0080, name: 'Stream Deck MK.2' })
    devicePicked({ type: 'serial', id: 'p1', vendorId: 1027, productId: 24577, name: 'DMX' })
    expect(await call('devices:forget', 1)).toEqual([expect.objectContaining({ type: 'serial' })])
    expect(deviceAllowed({ deviceType: 'hid', origin: ORIGIN, device: { deviceId: 'other', vendorId: 0x0fd9, productId: 0x0080 } })).toBe(false)
  })
})
