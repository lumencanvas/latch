import { app, type WebContents } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { playerPath } from './player'
import { handleTrusted } from './security'

/**
 * Syphon and Spout for the editor's Syphon / Spout nodes: `latch share`, the native player's own
 * program (`native/crates/latch-cli/src/share.rs` says what goes over its pipes), started when a
 * node first asks. Each ask gets one answer, in turn. It ends with the page that asked and with the
 * app, and what it shared goes with it.
 */

export interface SharePicture { width: number; height: number; pixels: Uint8Array }
export interface ShareAnswer { error?: string; sources?: string[]; looking?: boolean; here?: boolean; picture?: SharePicture }

/** The largest picture taken: 8K. */
const MOST_PIXELS = 7680 * 4320 * 4
const MOST_TEXT = 512

const NO_PLAYER = 'This LATCH came without its native player, which shares pictures with other apps.'

/** A message for its stdin: both lengths, the JSON, the pixels. */
export function packed(ask: object, pixels?: Uint8Array): Buffer[] {
  const text = Buffer.from(JSON.stringify(ask))
  const lengths = Buffer.alloc(8)
  lengths.writeUInt32LE(text.length, 0)
  lengths.writeUInt32LE(pixels?.length ?? 0, 4)
  return pixels ? [lengths, text, Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)] : [lengths, text]
}

/** Takes its stdout as it comes, and gives each whole answer to `take`. */
export function answers(take: (answer: ShareAnswer) => void): (chunk: Buffer) => void {
  let parts: Buffer[] = []
  let have = 0
  let need = 8
  return (chunk) => {
    parts.push(chunk)
    have += chunk.length
    // Joined only once there's enough: a picture comes in many pieces.
    while (have >= need) {
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts, have)
      parts = [all]
      const text = all.readUInt32LE(0)
      const whole = 8 + text + all.readUInt32LE(4)
      if (have < whole) {
        need = whole
        return
      }
      const said = JSON.parse(all.toString('utf8', 8, 8 + text)) as ShareAnswer & Partial<Omit<SharePicture, 'pixels'>>
      const { width, height, ...answer } = said
      if (width && height) answer.picture = { width, height, pixels: new Uint8Array(all.subarray(8 + text, whole)) }
      parts = whole < have ? [all.subarray(whole)] : []
      have -= whole
      need = 8
      take(answer)
    }
  }
}

let child: ChildProcessWithoutNullStreams | null = null
const waiting: ((answer: ShareAnswer) => void)[] = []

function end(): void {
  const was = child
  child = null
  for (const answer of waiting.splice(0)) answer({ error: 'Sharing pictures stopped.' })
  // Its input's end is its sign to let go and leave.
  was?.stdin.end()
}

function start(path: string): ChildProcessWithoutNullStreams {
  const started = spawn(path, ['share'], { stdio: 'pipe' })
  const over = (why: string) => {
    if (child !== started) return
    child = null
    for (const answer of waiting.splice(0)) answer({ error: why })
  }
  let said = ''
  started.stdout.on('data', answers((answer) => child === started && waiting.shift()?.(answer)))
  started.stderr.setEncoding('utf8')
  started.stderr.on('data', (text: string) => {
    said = text.trim().replace(/^latch: /, '')
    console.warn('[share]', said)
  })
  started.stdin.on('error', () => {})
  started.on('error', (e) => over(e.message))
  started.on('close', () => over(said || 'Sharing pictures stopped.'))
  return started
}

function ask(message: object, pixels?: Uint8Array): Promise<ShareAnswer> {
  const path = playerPath()
  if (!path) return Promise.resolve({ error: NO_PLAYER })
  child ??= start(path)
  const { stdin } = child
  return new Promise((answer) => {
    waiting.push(answer)
    for (const part of packed(message, pixels)) stdin.write(part)
  })
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= MOST_TEXT

function pictureOf(raw: unknown): SharePicture | null {
  const { width, height, pixels } = (raw ?? {}) as Partial<SharePicture>
  if (!Number.isInteger(width) || !Number.isInteger(height) || !(pixels instanceof Uint8Array)) return null
  const bytes = width! * height! * 4
  return width! > 0 && height! > 0 && bytes <= MOST_PIXELS && pixels.length === bytes ? { width: width!, height: height!, pixels } : null
}

const WRONG: ShareAnswer = { error: "That picture can't be shared." }

export function registerShareIpc(): void {
  const pages = new WeakSet<WebContents>()
  /** A page that reloads or goes away leaves its pictures behind. */
  const mind = (page: WebContents) => {
    if (pages.has(page)) return
    pages.add(page)
    page.on('did-navigate', end)
    page.on('render-process-gone', end)
    page.on('destroyed', end)
  }
  handleTrusted('share:list', (event) => {
    mind(event.sender)
    return ask({ do: 'list' })
  })
  handleTrusted('share:send', (event, node: unknown, name: unknown, flip: unknown, raw: unknown) => {
    if (!isText(node) || !isText(name)) return WRONG
    mind(event.sender)
    const picture = pictureOf(raw)
    const size = picture && { width: picture.width, height: picture.height }
    return ask({ do: 'share', node, name, flip: flip === true, ...size }, picture?.pixels)
  })
  handleTrusted('share:receive', (event, node: unknown, source: unknown, flip: unknown) => {
    if (!isText(node) || !isText(source)) return WRONG
    mind(event.sender)
    return ask({ do: 'receive', node, source, flip: flip === true })
  })
  handleTrusted('share:drop', (_event, node: unknown) => (child && isText(node) ? ask({ do: 'drop', node }) : {}))
  app.on('will-quit', end)
}
