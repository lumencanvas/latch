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

/**
 * Call `show` once for each new notice (a newer version, then the same one downloaded), with the
 * function its button runs. Returns a function that stops watching. Does nothing on the web.
 */
export function watchDesktopUpdates(
  show: (notice: UpdateNotice, press: () => Promise<void>) => void,
  api: DesktopUpdates | undefined = desktop(),
): () => void {
  if (!api) return () => {}
  const shown = new Set<string>()
  const take = (state: DesktopUpdateState) => {
    const notice = noticeFor(state)
    if (!notice) return
    const key = `${state.latest}:${state.ready}`
    if (shown.has(key)) return
    shown.add(key)
    show(notice, async () => {
      await api.install()
    })
  }
  const stop = api.onChange(take)
  void api.get().then(take, () => {})
  return stop
}
