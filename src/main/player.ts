import { app, type WebContents } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { lastPicked, rememberedDevices } from './devices'
import { handleTrusted } from './security'

/**
 * Play natively: a flow played by `latch`, the program without the editor (`native/`), in its own
 * window. The page hands over the flow and its connections; this writes them as a show (a folder,
 * `native/crates/latch-cli/src/show.rs`), starts `latch play` on it and tells the page how it goes.
 *
 * - `latch` is a process of its own: a driver that takes it down leaves the editor standing.
 * - They talk over its pipes: what happens comes on its stdout (`events.rs`), `stop` goes in on its
 *   stdin. It ends when this app does, since nobody reads it then.
 * - The page names no path, option, device or program: the asset library and the custom nodes are
 *   this app's own, the show is written to the app's folder, and the hardware is what the person
 *   last picked in the chooser this session.
 * - A connection's keys are in the show's `connections.json`: this user alone can read it, and it's
 *   removed when the show ends (or at the next launch, if the app went down first).
 */

export interface PlayRequest {
  flowId: string
  name: string
  /** The flow file (`exportFlowJson`), its subflows in it. */
  flow: string
  /** Its connections (`exportConnections`), as JSON. */
  connections: string
}

export interface PlayerState {
  /** This app has a `latch` to play with. */
  available: boolean
  /** The flow playing, if one is. */
  flowId: string | null
  /** Frames a second, as last said. */
  fps: number | null
  /** Each failing node's error. */
  errors: Record<string, string>
  /** Why it ended by itself, when something went wrong. */
  failed: string | null
}

/** A show played as a kiosk (kiosk.ts), which hears how it goes and starts it again. */
export interface KioskShow {
  /** A point on the screen it fills, in the desktop's coordinates. */
  display: { x: number; y: number }
  onBeat: () => void
  /** It ended: null when a person left it, else what went wrong. */
  onEnd: (why: string | null) => void
}

/** How long it has to end after `stop` before it's killed: its hardware is switched off meanwhile. */
export const STOP_MS = 5_000
/** A flow with its media inline is a few MB; more than this isn't a flow. */
const MAX_BYTES = 256 * 1024 * 1024

interface Deps {
  /** The window told how it goes (the editor). */
  target: () => WebContents | null
  /** The asset library's folder, and the custom nodes'. */
  assets: () => string
  nodes: () => string
}

let deps: Deps | null = null
let playing: ChildProcessWithoutNullStreams | null = null
let state: Omit<PlayerState, 'available'> = { flowId: null, fps: null, errors: {}, failed: null }

/** The `latch` that came with the app; in development, the one built in `native/` (or named). */
export function playerPath(packaged: boolean = app.isPackaged, exists: (path: string) => boolean = existsSync): string | null {
  const name = process.platform === 'win32' ? 'latch.exe' : 'latch'
  const path = packaged
    ? join(process.resourcesPath, 'player', name)
    : process.env.LATCH_PLAYER || resolve('native/target/release', name)
  return exists(path) ? path : null
}

export function playerState(): PlayerState {
  return { available: playerPath() !== null, ...state }
}

function publish(patch: Partial<typeof state>): void {
  state = { ...state, ...patch }
  const page = deps?.target()
  if (page && !page.isDestroyed()) page.send('player:changed', playerState())
}

const showFolder = () => join(app.getPath('userData'), 'player')

function removeShow(): void {
  rmSync(showFolder(), { recursive: true, force: true })
}

/** The show's folder, written: the flow, its connections, and where the rest is. */
function writeShow(request: PlayRequest, assets: string, nodes: string, kiosk?: KioskShow): string {
  const folder = showFolder()
  removeShow()
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const write = (name: string, text: string) => writeFileSync(join(folder, name), text, { mode: 0o600 })
  write('flow.latch', request.flow)
  write('connections.json', request.connections)
  // Folders not made yet (nothing uploaded, no custom node) are left out: `latch` wants the ones named.
  const present = Object.entries({ assets, nodes }).filter(([, path]) => existsSync(path))
  write('show.json', JSON.stringify({
    ...Object.fromEntries(present),
    // Only a kiosk opens a device again unasked (devices.ts).
    ...(kiosk ? rememberedDevices() : {}),
    ...lastPicked(),
    ...(kiosk ? { kiosk: true, display: `${kiosk.display.x},${kiosk.display.y}` } : {}),
  }))
  return folder
}

function playRequest(raw: unknown): PlayRequest | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const text = (v: unknown, most: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= most
  if (!text(r.flowId, 128) || !text(r.flow, MAX_BYTES) || !text(r.connections, MAX_BYTES)) return null
  return { flowId: r.flowId, name: typeof r.name === 'string' ? r.name.slice(0, 200) : '', flow: r.flow, connections: r.connections }
}

/** One event from `latch play` (`events.rs`), kept; says which it was. */
function onEvent(line: string): unknown {
  let event: { event?: unknown; node?: unknown; message?: unknown; fps?: unknown }
  try {
    event = JSON.parse(line)
  } catch {
    return undefined
  }
  if (event.event === 'beat' && typeof event.fps === 'number') publish({ fps: event.fps })
  if (event.event === 'error' && typeof event.node === 'string') {
    const errors = { ...state.errors }
    if (typeof event.message === 'string') errors[event.node] = event.message
    else delete errors[event.node]
    publish({ errors })
  }
  return event.event
}

/** Each whole line of a stream, as it comes. */
function eachLine(stream: NodeJS.ReadableStream, take: (line: string) => void): void {
  let rest = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    lines.forEach(take)
  })
}

export async function play(raw: unknown, kiosk?: KioskShow): Promise<PlayerState> {
  const request = playRequest(raw)
  const path = playerPath()
  if (!deps || !request || !path) {
    const failed = path ? "That flow can't be played." : 'This LATCH came without its native player.'
    publish({ failed })
    kiosk?.onEnd(failed)
    return playerState()
  }
  // Asked twice at once: the second one stops the first's.
  while (playing) await stop()
  let child: ChildProcessWithoutNullStreams
  try {
    child = spawn(path, ['play', writeShow(request, deps.assets(), deps.nodes(), kiosk)], { stdio: 'pipe' })
  } catch (e) {
    removeShow()
    const failed = e instanceof Error ? e.message : String(e)
    publish({ failed })
    kiosk?.onEnd(failed)
    return playerState()
  }
  playing = child
  publish({ flowId: request.flowId, fps: null, errors: {}, failed: null })

  // What it says went wrong, last: the reason, if it ends badly.
  let said = ''
  eachLine(child.stdout, (line) => {
    if (playing !== child) return
    if (onEvent(line) === 'beat') kiosk?.onBeat()
  })
  eachLine(child.stderr, (line) => {
    console.warn('[player]', line)
    if (line.startsWith('latch: ')) said = line.slice('latch: '.length)
  })
  // Writing to one that's gone: its exit says so.
  child.stdin.on('error', () => {})
  const ended = (why: string | null) => {
    if (playing !== child) return
    playing = null
    removeShow()
    // A kiosk says it itself, once it stops trying.
    publish({ flowId: null, fps: null, failed: kiosk ? null : why })
    kiosk?.onEnd(why)
  }
  child.on('error', (e) => ended(e.message))
  child.on('close', (code, signal) => {
    ended(code === 0 ? null : said || `The native player stopped (${signal ?? `code ${code}`}).`)
  })
  return playerState()
}

/** Ends the show as the Stop button does; resolves when it's over. */
export function stop(): Promise<void> {
  const child = playing
  if (!child) return Promise.resolve()
  return new Promise((done) => {
    const late = setTimeout(() => child.kill('SIGKILL'), STOP_MS)
    child.once('close', () => {
      clearTimeout(late)
      done()
    })
    child.stdin.write('stop\n')
  })
}

/** Ends it there and then: it stopped answering. Its end says so. */
export function kill(): void {
  playing?.kill('SIGKILL')
}

export const isPlaying = (): boolean => playing !== null

export function registerPlayerIpc(d: Deps): void {
  deps = d
  removeShow()
  handleTrusted('player:get', () => playerState())
  handleTrusted('player:play', (_event, request: unknown) => play(request))
  handleTrusted('player:stop', async () => {
    await stop()
    return playerState()
  })
  // Quitting: told to stop, it ends by itself (and would anyway, with nobody reading it).
  app.on('will-quit', () => {
    playing?.stdin.write('stop\n')
    removeShow()
  })
}
