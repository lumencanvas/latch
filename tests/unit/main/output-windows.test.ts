import { describe, it, expect, vi } from 'vitest'

/** 2.2: the desktop app allows exactly one popup, the editor's output page. */
vi.mock('electron', () => ({
  app: { on: vi.fn() },
  shell: { openExternal: vi.fn() },
  ipcMain: { handle: vi.fn() },
  session: { defaultSession: {} },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  net: { fetch: vi.fn() },
  screen: {
    getDisplayMatching: (r: { x: number }) => ({ bounds: r.x >= 1440 ? { x: 1440, y: 0, width: 1920, height: 1080 } : { x: 0, y: 0, width: 1440, height: 900 } }),
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1440, height: 900 } }),
  },
}))

import { featureRect, onWindowCreated, outputWindowDecision, outputWindowRequest } from '../../../src/main/outputWindows'

const EDITOR = 'app://latch/index.html#/'
const PAGE = 'app://latch/output.html?id=abc_123'

describe('output window popup policy', () => {
  it('recognises only our output page with an id and the fullscreen flag', () => {
    expect(outputWindowRequest(PAGE)).toEqual({ id: 'abc_123', fullscreen: false })
    expect(outputWindowRequest(`${PAGE}&fullscreen=1`)).toEqual({ id: 'abc_123', fullscreen: true })
    for (const bad of [
      'https://evil.example/output.html?id=a', // another origin
      'app://latch/index.html?id=a', // another page
      'app://latch/output.html', // no id
      'app://latch/output.html?id=a&next=https://x', // an extra parameter
      'app://latch/output.html?id=a#x', // a hash
      'app://latch/output.html?id=../../etc', // not a node id
      'app://other/output.html?id=a', // another app host
    ]) expect(outputWindowRequest(bad), bad).toBeNull()
  })

  it('lets only the editor open it, sandboxed, unthrottled and without Node', () => {
    const allow = outputWindowDecision(EDITOR, PAGE, 'popup,width=960,height=540')
    expect(allow.action).toBe('allow')
    const opts = (allow as { overrideBrowserWindowOptions: { webPreferences: Record<string, unknown>; fullscreen?: boolean } }).overrideBrowserWindowOptions
    expect(opts.webPreferences).toMatchObject({ nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, backgroundThrottling: false })
    expect(opts.fullscreen).toBeUndefined()
    expect(outputWindowDecision(PAGE, PAGE, '').action).toBe('deny') // an output window opening another
    expect(outputWindowDecision('https://evil.example/', PAGE, '').action).toBe('deny')
    expect(outputWindowDecision(EDITOR, 'https://example.com/', '').action).toBe('deny')
  })

  it('switches background throttling off on the output window itself, and nothing else', () => {
    const child = () => ({ webContents: { setBackgroundThrottling: vi.fn() } })
    const out = child()
    onWindowCreated(out as never, PAGE)
    expect(out.webContents.setBackgroundThrottling).toHaveBeenCalledWith(false)
    const other = child()
    onWindowCreated(other as never, 'app://latch/index.html')
    expect(other.webContents.setBackgroundThrottling).not.toHaveBeenCalled()
  })

  it('goes fullscreen on the display the renderer placed it on', () => {
    const d = outputWindowDecision(EDITOR, `${PAGE}&fullscreen=1`, 'popup,left=1440,top=0,width=1920,height=1080') as { overrideBrowserWindowOptions: Record<string, unknown> }
    expect(d.overrideBrowserWindowOptions).toMatchObject({ fullscreen: true, x: 1440, y: 0, width: 1920, height: 1080 })
    expect(featureRect('popup,left=-5,top=10,width=100,height=50')).toEqual({ x: -5, y: 10, width: 100, height: 50 })
    expect(featureRect('popup,width=100')).toBeNull()
  })
})
