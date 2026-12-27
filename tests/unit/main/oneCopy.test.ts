import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'

/** A second copy of the desktop app hands over to the one that's open. */
const h = vi.hoisted(() => ({
  first: true,
  lock: vi.fn(),
  quit: vi.fn(),
  second: null as ((...args: unknown[]) => void) | null,
  active: false,
  startKiosk: vi.fn(),
}))
vi.mock('electron', () => ({
  app: {
    requestSingleInstanceLock: (data: unknown) => { h.lock(data); return h.first },
    quit: h.quit,
    on: (event: string, fn: (...args: unknown[]) => void) => { if (event === 'second-instance') h.second = fn },
  },
}))
vi.mock('../../../src/main/kiosk', () => ({
  kioskArg: (argv: string[]) => (argv.includes('--kiosk') ? { on: true, flow: argv[argv.indexOf('--kiosk') + 1] ?? null } : { on: false, flow: null }),
  kioskState: () => ({ active: h.active }),
  startKiosk: h.startKiosk,
}))

import { isOnlyCopy } from '../../../src/main/oneCopy'

const window = () => ({ isMinimized: vi.fn(() => true), restore: vi.fn(), show: vi.fn(), focus: vi.fn() })
/** Launch a second copy with these arguments; Chromium's own list has them in another order. */
const launch = (argv: string[]) => h.second!({}, [...argv].reverse(), '/', { argv })

let open: ReturnType<typeof window> | null
const start = () => isOnlyCopy({ window: () => open as unknown as BrowserWindow | null, open: () => { open = window() } })

beforeEach(() => {
  Object.assign(h, { first: true, second: null, active: false })
  vi.clearAllMocks()
  open = window()
})

describe('one copy of the desktop app', () => {
  it('quits a second copy, which hears nothing after', () => {
    h.first = false
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(start()).toBe(false)
    expect(h.quit).toHaveBeenCalledOnce()
    expect(h.second).toBeNull()
    expect(h.lock).toHaveBeenCalledWith({ argv: process.argv })
  })

  it('shows the window that is open, minimised or not', () => {
    expect(start()).toBe(true)
    launch(['latch'])
    expect(open!.restore).toHaveBeenCalledOnce()
    expect(open!.focus).toHaveBeenCalledOnce()
    expect(h.quit).not.toHaveBeenCalled()
  })

  it('opens a window when there is none, as a Mac app left open can have', () => {
    open = null
    start()
    launch(['latch'])
    expect(open).not.toBeNull()
  })

  it('starts the kiosk it was launched for, and leaves a running one its screen', () => {
    start()
    launch(['latch', '--kiosk', 'Lobby wall'])
    expect(h.startKiosk).toHaveBeenCalledExactlyOnceWith('Lobby wall')
    expect(open!.show).not.toHaveBeenCalled()
    h.active = true
    launch(['latch'])
    expect(open!.show).not.toHaveBeenCalled()
  })

  it('takes nothing odd from the event', () => {
    start()
    for (const data of [null, undefined, 'x', { argv: 5 }, { argv: [1, null] }]) h.second!({}, [], '/', data)
    expect(h.startKiosk).not.toHaveBeenCalled()
  })
})
