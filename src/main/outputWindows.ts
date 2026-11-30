import { screen, type BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'
import { isTrustedRendererUrl } from './security'

/**
 * Output windows in the desktop app (node parity plan, 2.2). The app denies every popup except
 * one: the editor opening its own output page, `output.html?id=<node id>[&fullscreen=1]`, on our
 * origin. That window is sandboxed with no Node integration, keeps rendering when covered
 * (`backgroundThrottling: false`), and can open nothing itself. The renderer draws into it; it has
 * no script of its own.
 */

const OUTPUT_PATH = '/output.html'
const NODE_ID = /^[\w-]{1,64}$/

/** Is `url` our output page? */
export function isOutputPageUrl(url: string): boolean {
  if (!isTrustedRendererUrl(url)) return false
  try {
    return new URL(url).pathname === OUTPUT_PATH
  } catch {
    return false
  }
}

/** The output page request in `url`, or null when it is anything else (or carries anything extra). */
export function outputWindowRequest(url: string): { id: string; fullscreen: boolean } | null {
  if (!isOutputPageUrl(url)) return null
  const u = new URL(url)
  if (u.hash) return null
  for (const key of u.searchParams.keys()) if (key !== 'id' && key !== 'fullscreen') return null
  const id = u.searchParams.get('id') ?? ''
  if (!NODE_ID.test(id)) return null
  return { id, fullscreen: u.searchParams.get('fullscreen') === '1' }
}

/** `left=…,top=…,width=…,height=…` from a `window.open` features string. */
export function featureRect(features: string): { x: number; y: number; width: number; height: number } | null {
  const get = (k: string) => {
    const m = new RegExp(`(?:^|,)\\s*${k}\\s*=\\s*(-?\\d+)`).exec(features)
    return m ? Number(m[1]) : null
  }
  const x = get('left')
  const y = get('top')
  const width = get('width')
  const height = get('height')
  if (x === null || y === null || !width || !height) return null
  return { x, y, width, height }
}

/** The window an allowed output page opens in. */
export function outputWindowOptions(features: string, fullscreen: boolean): BrowserWindowConstructorOptions {
  const options: BrowserWindowConstructorOptions = {
    title: 'LATCH Output',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      // Keep drawing (and driving engine frames) when the window is covered.
      backgroundThrottling: false,
    },
  }
  if (fullscreen) {
    // Fullscreen on the display the renderer asked for (or the one under the editor).
    const rect = featureRect(features)
    const display = rect ? screen.getDisplayMatching(rect) : screen.getPrimaryDisplay()
    Object.assign(options, { ...display.bounds, fullscreen: true })
  }
  return options
}

type OpenDecision = { action: 'deny' } | { action: 'allow'; overrideBrowserWindowOptions: BrowserWindowConstructorOptions }

/**
 * The popup decision for a window `openerUrl` asks to open: only the editor (a trusted page that
 * isn't itself an output window) may open the output page.
 */
export function outputWindowDecision(openerUrl: string, url: string, features: string): OpenDecision {
  const request = outputWindowRequest(url)
  if (!request || !isTrustedRendererUrl(openerUrl) || isOutputPageUrl(openerUrl)) return { action: 'deny' }
  return { action: 'allow', overrideBrowserWindowOptions: outputWindowOptions(features, request.fullscreen) }
}

/**
 * Called for every window an app page creates: an output window must keep drawing when covered.
 * The `backgroundThrottling` given in the open handler's options isn't applied to a window.open
 * child (measured: its timers ran ~3/s while covered), so it is switched off on the window itself.
 */
export function onWindowCreated(child: BrowserWindow, url: string): void {
  if (!outputWindowRequest(url)) return
  child.webContents.setBackgroundThrottling(false)
}
