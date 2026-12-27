import { app, type BrowserWindow } from 'electron'
import { kioskArg, kioskState, startKiosk } from './kiosk'

/**
 * One LATCH per profile. The copy that's open holds the library's database, so a second one showed an
 * empty library. A second copy now hands what it was launched with to the first, and quits.
 *
 * Returns false in that second copy, which must then do nothing more.
 */
export function isOnlyCopy(o: { window: () => BrowserWindow | null; open: () => void }): boolean {
  // Its own arguments as they were: Chromium reorders the ones the event brings.
  if (!app.requestSingleInstanceLock({ argv: process.argv })) {
    console.log('LATCH is already open: showing that one.')
    app.quit()
    return false
  }
  app.on('second-instance', (_event, _argv, _folder, data) => {
    const wasOpen = o.window()
    if (!wasOpen) o.open() // a Mac app stays open with its window closed
    const kiosk = kioskArg(launchedWith(data))
    if (kiosk.on) startKiosk(kiosk.flow)
    // A kiosk keeps the screen: nobody at it asked for the editor.
    else if (wasOpen && !kioskState().active) {
      if (wasOpen.isMinimized()) wasOpen.restore()
      wasOpen.show()
      wasOpen.focus()
    }
  })
  return true
}

function launchedWith(data: unknown): string[] {
  const argv = (data as { argv?: unknown } | null)?.argv
  return Array.isArray(argv) ? argv.filter((a) => typeof a === 'string') : []
}
