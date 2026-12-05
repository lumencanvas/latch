/**
 * The desktop app's update notice (main process: `src/main/updates.ts`). Main says which version is
 * newer and whether it's downloaded (macOS); this turns that into one notice per version and state.
 * Its button restarts into the update on macOS, or opens the release page elsewhere; main decides
 * which, and never takes a URL from here.
 */

export interface DesktopUpdateState {
  current: string
  latest: string | null
  ready: boolean
}

interface DesktopUpdates {
  get: () => Promise<DesktopUpdateState>
  install: () => Promise<boolean>
  onChange: (callback: (state: DesktopUpdateState) => void) => () => void
}

export interface UpdateNotice {
  message: string
  label: string
  /** Restart into the update (save first) rather than open a page. */
  restarts: boolean
}

/** What to say for a state, or null when there's nothing newer. */
export function noticeFor(state: DesktopUpdateState): UpdateNotice | null {
  if (!state.latest) return null
  return state.ready
    ? { message: `LATCH ${state.latest} is ready. Restart to update; your changes are saved first.`, label: 'Restart', restarts: true }
    : { message: `LATCH ${state.latest} is available (you have ${state.current}).`, label: 'Download', restarts: false }
}

function desktop(): DesktopUpdates | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { electronAPI?: { updates?: DesktopUpdates } }).electronAPI?.updates
}

export interface UpdateWatch {
  stop(): void
  /** Call when `busy` turns false: a notice held back meanwhile is shown now. */
  idle(): void
}

export interface WatchOptions {
  /** Main's update API; the desktop app's own by default (none on the web). */
  api?: DesktopUpdates
  /** A performance is on screen: notices wait for `idle()`, and only the newest is kept. */
  busy?: () => boolean
  /** Saves before a restart. The restart happens only when it says everything was saved. */
  save?: () => Promise<boolean>
  /** Saving failed, so it didn't restart. */
  unsaved?: () => void
}

/**
 * Call `show` once for each new notice (a newer version, then the same one downloaded), with the
 * function its button runs. Does nothing on the web.
 */
export function watchDesktopUpdates(show: (notice: UpdateNotice, press: () => Promise<void>) => void, options: WatchOptions = {}): UpdateWatch {
  const api = options.api ?? desktop()
  if (!api) return { stop: () => {}, idle: () => {} }
  const busy = options.busy ?? (() => false)
  const shown = new Set<string>()
  let waiting: UpdateNotice | null = null
  const pressFor = (notice: UpdateNotice) => async () => {
    if (notice.restarts && options.save) {
      // Quitting with unsaved changes loses them (the desktop app asks nothing on quit).
      const saved = await options.save().catch(() => false)
      if (saved !== true) {
        options.unsaved?.()
        return
      }
    }
    await api.install()
  }
  const take = (state: DesktopUpdateState) => {
    const notice = noticeFor(state)
    if (!notice) return
    const key = `${state.latest}:${state.ready}`
    if (shown.has(key)) return
    shown.add(key)
    if (busy()) waiting = notice
    else show(notice, pressFor(notice))
  }
  const stop = api.onChange(take)
  void api.get().then(take, () => {})
  return {
    stop,
    idle: () => {
      if (!waiting || busy()) return
      const notice = waiting
      waiting = null
      show(notice, pressFor(notice))
    },
  }
}
