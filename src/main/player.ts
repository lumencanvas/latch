import { app, type WebContents } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { lastPicked, rememberedDevices } from './devices'
import { handleTrusted } from './security'
import { removeShow, showRequest, writeShow, type ShowFolders } from './show'

/**
 * Play natively: a flow played by `latch`, the program without the editor (`native/`), in its own
 * window. The page hands over the flow and its connections; this writes them as a show (show.ts),
 * starts `latch play` on it and tells the page how it goes.
 *
 * - `latch` is a process of its own: a driver that takes it down leaves the editor standing.
 * - They talk over its pipes: what happens comes on its stdout (`events.rs`), `stop` goes in on its
 *   stdin. It ends when this app does, since nobody reads it then.
 * - The page names no path, option, device or program: the asset library and the custom nodes are
 *   this app's own, the show is written to the app's folder, and the hardware is what the person
 *   last picked in the chooser this session.
 * - A connection's keys are in the show's `connections.json`: this user alone can read it, and it's
 *   removed when the show ends (or at the next launch, if the app went down first).
 * - What a flow keeps when it's played, Store's values and what its characters remember, is in the
 *   app's folder too, apart from what the editor keeps, and goes when the flow is deleted.
 */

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

interface Deps extends ShowFolders {
  /** The window told how it goes (the editor). */
  target: () => WebContents | null
}

let deps: Deps | null = null
let playing: ChildProcessWithoutNullStreams | null = null
let state: Omit<PlayerState, 'available'> = { flowId: null, fps: null, errors: {}, failed: null }

/**
 * The `latch` that came with the app, on a Mac in an app of its own, which exported shows are copies of
 * (`native/stage-player.sh`); in development, the one built in `native/` (or named).
 */
export function playerPath(packaged: boolean = app.isPackaged, exists: (path: string) => boolean = existsSync): string | null {
  const name = process.platform === 'win32' ? 'latch.exe' : 'latch'
  const path = packaged
    ? join(process.resourcesPath, 'player', ...(process.platform === 'darwin' ? ['LATCH Player.app', 'Contents', 'MacOS'] : []), name)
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

/** What played flows keep, one folder each (`native/crates/latch-host-data`). */
const dataFolder = () => join(app.getPath('userData'), 'played')

/** What `flowId` kept when it was played, deleted with it. An id the app makes is its folder's name as it is. */
async function forget(flowId: unknown): Promise<void> {
  if (typeof flowId !== 'string' || !/^[\w-]{16,64}$/.test(flowId)) return
  if (state.flowId === flowId) await stop()
  rmSync(join(dataFolder(), 'flows', flowId), { recursive: true, force: true })
}

/** What this computer plays it with, by a show's settings. */
function settings(kiosk?: KioskShow): Record<string, unknown> {
  return {
    data: dataFolder(),
    // Only a kiosk opens a device again unasked (devices.ts).
    ...(kiosk ? rememberedDevices() : {}),
    ...lastPicked(),
    ...(kiosk ? { kiosk: true, display: `${kiosk.display.x},${kiosk.display.y}` } : {}),
  }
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
  const request = showRequest(raw)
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
    writeShow(showFolder(), request, deps, settings(kiosk))
    child = spawn(path, ['play', showFolder()], { stdio: 'pipe' })
  } catch (e) {
    removeShow(showFolder())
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
    removeShow(showFolder())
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
  removeShow(showFolder())
  handleTrusted('player:get', () => playerState())
  handleTrusted('player:play', (_event, request: unknown) => play(request))
  handleTrusted('player:stop', async () => {
    await stop()
    return playerState()
  })
  handleTrusted('player:forget', (_event, flowId: unknown) => forget(flowId))
  // Quitting: told to stop, it ends by itself (and would anyway, with nobody reading it).
  app.on('will-quit', () => {
    playing?.stdin.write('stop\n')
    removeShow(showFolder())
  })
}
