import { powerSaveBlocker, type WebContents } from 'electron'
import { handleTrusted } from './security'

/**
 * Keep the display awake (node parity plan, 1.3): the desktop half of Main Output's Keep screen
 * awake, since Electron has no Screen Wake Lock permission. One `prevent-display-sleep` blocker
 * per window, switched by the renderer's single on/off call and released whenever that page
 * goes away (reload, navigation, crash, close), so a lost renderer can't leave it on.
 */
const blockers = new Map<number, number>()
const watched = new WeakSet<WebContents>()

export function setKeepAwake(contents: WebContents, on: boolean): boolean {
  const current = blockers.get(contents.id)
  if (on && current === undefined) {
    blockers.set(contents.id, powerSaveBlocker.start('prevent-display-sleep'))
    if (!watched.has(contents)) {
      watched.add(contents)
      const release = () => setKeepAwake(contents, false)
      contents.on('destroyed', release)
      contents.on('render-process-gone', release)
      contents.on('did-start-navigation', (details: { isMainFrame?: boolean; isSameDocument?: boolean }) => {
        if (details?.isMainFrame !== false && !details?.isSameDocument) release()
      })
    }
  } else if (!on && current !== undefined) {
    if (powerSaveBlocker.isStarted(current)) powerSaveBlocker.stop(current)
    blockers.delete(contents.id)
  }
  return blockers.has(contents.id)
}

export function registerPowerIpc(): void {
  handleTrusted('power:keepAwake', (event, on: unknown) => {
    if (typeof on !== 'boolean') throw new Error('power:keepAwake takes true or false')
    return setKeepAwake(event.sender, on)
  })
}
