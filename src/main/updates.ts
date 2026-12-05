import { app, autoUpdater, net, shell, type WebContents } from 'electron'
import { handleTrusted } from './security'

/**
 * Desktop updates (roadmap decisions 12 and 39). Once at launch and then daily, GitHub's latest
 * release is compared with this version.
 *
 * - **macOS** downloads it in the background through Electron's autoUpdater, fed by
 *   update.electronjs.org from the signed zips on that release (`LATCH-mac-arm64.zip`,
 *   `LATCH-mac-x64.zip`). The app then offers a restart; it never restarts by itself.
 * - **Windows and Linux** publish zips and a .deb, which neither autoUpdater nor
 *   update.electronjs.org can install. They get a notice whose button opens the release page.
 *   macOS falls back to that notice too when its updater fails (an unsigned local build, say).
 *
 * The renderer can only read the state and press the button. It never passes a URL: the page
 * opened is the release's own, checked to be on this repository's releases.
 */

export const REPO = 'lumencanvas/latch'
const RELEASES_PAGE = `https://github.com/${REPO}/releases/`
const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`
const FIRST_CHECK_MS = 10_000
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000

export interface UpdateState {
  /** This app's version. */
  current: string
  /** The newer version, when there is one. */
  latest: string | null
  /** The button installs it (macOS, downloaded) rather than opening the release page. */
  ready: boolean
}

export interface Release {
  version: string
  url: string
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/

/** Whether version `a` is newer than `b` (plain x.y.z; anything else is never newer). */
export function isNewer(a: string, b: string): boolean {
  const x = SEMVER.exec(a)
  const y = SEMVER.exec(b.replace(/[-+].*$/, ''))
  if (!x || !y) return false
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i])
    if (d !== 0) return d > 0
  }
  return false
}

/** GitHub's latest-release JSON as a version and its page, or null when it isn't a plain release. */
export function parseRelease(json: unknown): Release | null {
  if (!json || typeof json !== 'object') return null
  const r = json as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown }
  if (r.draft === true || r.prerelease === true) return null
  if (typeof r.tag_name !== 'string' || typeof r.html_url !== 'string') return null
  const m = SEMVER.exec(r.tag_name)
  if (!m || !r.html_url.startsWith(RELEASES_PAGE)) return null
  return { version: `${m[1]}.${m[2]}.${m[3]}`, url: r.html_url }
}

/** The feed Electron's autoUpdater reads on macOS. */
export function macFeedUrl(version: string, arch: string = process.arch): string {
  return `https://update.electronjs.org/${REPO}/darwin-${arch}/${version}`
}

interface Deps {
  /** The window told about updates (the editor; output windows aren't). */
  target: () => WebContents | null
  fetchLatest?: () => Promise<unknown>
  platform?: NodeJS.Platform
  setInterval?: (fn: () => void, ms: number) => unknown
  setTimeout?: (fn: () => void, ms: number) => unknown
}

let state: UpdateState | null = null
let release: Release | null = null
let macUpdater: 'off' | 'checking' | 'ready' | 'failed' = 'off'
/** The version the macOS updater downloaded: what a restart installs, whatever is published since. */
let downloaded: string | null = null
/** The version GitHub had when the updater was last asked: the download's, if its name says none. */
let asked: string | null = null

async function fetchLatestRelease(): Promise<unknown> {
  const res = await net.fetch(LATEST_API, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  return res.json()
}

/** The state shown to the renderer: a newer version only once its button can do something. */
function visible(platform: NodeJS.Platform): UpdateState {
  const current = app.getVersion()
  if (platform === 'darwin' && macUpdater === 'ready' && downloaded) return { current, latest: downloaded, ready: true }
  if (!release || !isNewer(release.version, current)) return { current, latest: null, ready: false }
  if (platform === 'darwin' && macUpdater === 'checking') return { current, latest: null, ready: false }
  return { current, latest: release.version, ready: false }
}

/** Start checking. Packaged builds only; returns the state getter for tests. */
export function startUpdates(deps: Deps): () => UpdateState {
  const platform = deps.platform ?? process.platform
  const fetchLatest = deps.fetchLatest ?? fetchLatestRelease
  const later = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const every = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms))

  const publish = () => {
    const next = visible(platform)
    const changed = !state || next.latest !== state.latest || next.ready !== state.ready
    state = next
    const wc = deps.target()
    if (changed && wc && !wc.isDestroyed()) wc.send('updates:changed', state)
  }

  if (platform === 'darwin') {
    try {
      autoUpdater.setFeedURL({ url: macFeedUrl(app.getVersion()) })
      autoUpdater.on('update-downloaded', (_event: unknown, _notes: unknown, name: unknown) => {
        // update.electronjs.org names it by its tag ("v1.12.0").
        const m = typeof name === 'string' ? SEMVER.exec(name.trim()) : null
        downloaded = m ? `${m[1]}.${m[2]}.${m[3]}` : asked
        macUpdater = 'ready'
        publish()
      })
      // The feed has nothing for this Mac while GitHub has a newer release (one published without
      // its Mac zips): the release page is the way to it.
      autoUpdater.on('update-not-available', () => {
        if (macUpdater === 'checking' && release && isNewer(release.version, app.getVersion())) macUpdater = 'failed'
        publish()
      })
      autoUpdater.on('error', (e: Error) => {
        console.warn('[updates] macOS updater:', e?.message ?? e)
        if (macUpdater !== 'ready') macUpdater = 'failed'
        publish()
      })
      macUpdater = 'checking'
    } catch (e) {
      console.warn('[updates] macOS updater unavailable:', e)
      macUpdater = 'failed'
    }
  }

  const check = async () => {
    try {
      release = parseRelease(await fetchLatest()) ?? release
    } catch (e) {
      console.warn('[updates] checking GitHub:', e instanceof Error ? e.message : e)
    }
    // A check that failed before (the feed hadn't the release yet, a network error) is tried again:
    // an installation left running for weeks should still update itself.
    if (platform === 'darwin' && macUpdater === 'failed') macUpdater = 'checking'
    if (platform === 'darwin' && macUpdater === 'checking' && release && isNewer(release.version, app.getVersion())) {
      try {
        asked = release.version
        autoUpdater.checkForUpdates()
      } catch (e) {
        console.warn('[updates] macOS updater:', e)
        macUpdater = 'failed'
      }
    }
    publish()
  }

  later(() => void check(), FIRST_CHECK_MS)
  every(() => void check(), CHECK_EVERY_MS)
  return () => visible(platform)
}

/** The renderer's two calls: read the state, and press the notice's button. */
export function registerUpdatesIpc(platform: NodeJS.Platform = process.platform): void {
  handleTrusted('updates:get', () => visible(platform))
  handleTrusted('updates:install', async () => {
    const now = visible(platform)
    if (!now.latest || !release) return false
    if (now.ready) {
      autoUpdater.quitAndInstall()
      return true
    }
    await shell.openExternal(release.url)
    return true
  })
}

/** Tests only. */
export function resetUpdatesForTest(): void {
  state = null
  release = null
  downloaded = null
  asked = null
  macUpdater = 'off'
}
