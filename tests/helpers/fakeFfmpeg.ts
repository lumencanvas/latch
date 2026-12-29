/**
 * ffmpeg.wasm for the recorders: `@ffmpeg/ffmpeg`'s `FFmpeg`, mocked in the net, grid and flows
 * tests to hand out these. Each instance keeps its own file system. Its `load()` and `exec()` are
 * answered as frames begin, as the worker would answer them between frames: once as many frames
 * have begun as the story says (`ffmpegLandFrames`, 1 by default). The landing is logged
 * (`ffLanded`) so the replay lands the same runs in the same frame. Every call is logged with the
 * instance's number (from 1 each story).
 *
 * The script is read as an answer lands, not when it was asked: whether a call made as the frame
 * began (by what an earlier answer set going) comes before or after the frame's script then makes
 * no difference, and a replay that makes that call later in the frame answers it the same.
 *
 * A run describes each input it's given (`-i name`) in its log, as FFmpeg does: a duration, a
 * video stream and a sound stream, from the story's `ffmpegMedia` (by default a 3 s 640×480 VP8
 * clip at 30 fps with Opus sound). With no output named, it fails as FFmpeg does
 * ("At least one output file must be specified", exit 1). An output name gets a file, its bytes
 * the text `fake <name> <hash>`, the hash an FNV-1a of the arguments and the inputs. An output
 * pattern (`f%05d.png`) gets one such file per frame of the input. A story can make loads fail
 * (`ffmpegLoadFail`), runs crash (`ffmpegCrash`) or exit with a code and log lines of its own
 * (`ffmpegExit`), and fire progress at the instances (`ffmpegProgress`).
 */
import type { NetCall, NetEvent } from './vectorFormat'
import { fnv } from './fakeDecode'

/** What a run's log says of every input. */
export interface FakeMedia {
  /** Seconds. */
  duration: number
  /** Codec, width, height, frame rate; null for none. */
  video: [string, number, number, number] | null
  /** Codec; null for none. */
  audio: string | null
  /** The frames a pattern output gets. */
  frames: number
}

export const CLIP: FakeMedia = { duration: 3, video: ['vp8', 640, 480, 30], audio: 'opus', frames: 3 }

/** `HH:MM:SS.ss`, as FFmpeg writes a duration. */
export function ffClock(s: number): string {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s - h * 3600) / 60)
  const sec = s - h * 3600 - m * 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}`
}

/** A run's description of one input, as FFmpeg logs it. */
export function describeInput(index: number, name: string, m: FakeMedia): string[] {
  const lines = [`Input #${index}, from '${name}':`, `  Duration: ${ffClock(m.duration)}, start: 0.000000, bitrate: 1000 kb/s`]
  let stream = 0
  if (m.video) lines.push(`  Stream #${index}:${stream++}: Video: ${m.video[0]}, yuv420p, ${m.video[1]}x${m.video[2]}, ${m.video[3]} fps`)
  if (m.audio) lines.push(`  Stream #${index}:${stream}: Audio: ${m.audio}, 48000 Hz, stereo`)
  return lines
}

const utf8 = (s: string) => new TextEncoder().encode(s)

type Listener = (e: { message?: string; type?: string; progress?: number; time?: number }) => void

interface Instance {
  n: number
  files: Map<string, Uint8Array>
  log: Listener[]
  progress: Listener[]
  terminated: boolean
}

interface Waiting {
  n: number
  /** Frames begun since it was asked. */
  age: number
  settle: () => void
  fail: (e: Error) => void
}

export class FakeFfmpeg {
  private made = 0
  private queued: Waiting[] = []
  /** Frames an answer takes to land (read as each frame begins). */
  landFrames = 1
  media: FakeMedia = CLIP
  loadFail: string | null = null
  crash: string | null = null
  exit: [number, string[]] | null = null
  private readonly instances: Instance[] = []

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.made = 0
    this.queued = []
    this.landFrames = 1
    this.media = CLIP
    this.loadFail = null
    this.crash = null
    this.exit = null
    this.instances.length = 0
  }

  /** A story's script event (sticky); false for any other. Progress fires at once. */
  script(e: NetEvent): boolean {
    if ('ffmpegLandFrames' in e) this.landFrames = e.ffmpegLandFrames
    else if ('ffmpegMedia' in e) this.media = e.ffmpegMedia ?? CLIP
    else if ('ffmpegLoadFail' in e) this.loadFail = e.ffmpegLoadFail
    else if ('ffmpegCrash' in e) this.crash = e.ffmpegCrash
    else if ('ffmpegExit' in e) this.exit = e.ffmpegExit
    else return false
    return true
  }

  /** `{ ffmpegProgress }`: every live instance's progress listeners hear it. */
  fireProgress(p: number): void {
    for (const i of this.instances) if (!i.terminated) for (const l of i.progress) l({ progress: p, time: 0 })
  }

  get waiting(): boolean {
    return this.queued.length > 0
  }

  /** A frame begins: the answers due by now land, in the order asked. How many. */
  land(): number {
    for (const q of this.queued) q.age++
    const due = this.queued.filter((q) => q.age >= this.landFrames)
    this.queued = this.queued.filter((q) => q.age < this.landFrames)
    for (const q of due) q.settle()
    return due.length
  }

  private later<T>(n: number, answer: () => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queued.push({
        n,
        age: 0,
        settle: () => {
          try {
            resolve(answer())
          } catch (e) {
            reject(e)
          }
        },
        fail: reject,
      })
    })
  }

  /** `new FFmpeg()`. */
  make(): object {
    const inst: Instance = { n: ++this.made, files: new Map(), log: [], progress: [], terminated: false }
    this.instances.push(inst)
    const n = inst.n
    const live = () => {
      if (inst.terminated) throw new Error('called FFmpeg.terminate()')
    }
    return {
      on: (event: string, l: Listener) => {
        if (event === 'log') inst.log.push(l)
        else if (event === 'progress') inst.progress.push(l)
      },
      load: () => {
        live()
        this.log(['ffLoad', n])
        return this.later(n, () => {
          if (this.loadFail !== null) throw new Error(this.loadFail)
          return true
        })
      },
      terminate: () => {
        this.log(['ffTerminate', n])
        inst.terminated = true
        // ffmpeg.wasm rejects what the worker was still answering.
        const mine = this.queued.filter((q) => q.n === n)
        this.queued = this.queued.filter((q) => q.n !== n)
        for (const q of mine) q.fail(new Error('called FFmpeg.terminate()'))
      },
      writeFile: async (name: string, data: Uint8Array) => {
        live()
        this.log(['ffWrite', n, name, data.length, fnv(data)])
        inst.files.set(name, data.slice())
        return true
      },
      exec: (args: string[]) => {
        live()
        this.log(['ffExec', n, [...args]])
        return this.later(n, () => {
          const { crash, exit, media } = this
          if (crash !== null) throw new Error(crash)
          const say = (message: string) => { for (const l of inst.log) l({ type: 'stderr', message }) }
          const inputs = args.flatMap((a, i) => (a === '-i' && i + 1 < args.length ? [args[i + 1]] : []))
          inputs.forEach((name, i) => describeInput(i, name, media).forEach(say))
          if (exit) {
            exit[1].forEach(say)
            return exit[0]
          }
          const last = args.at(-1)
          if (last === undefined || args.at(-2) === '-i') {
            say('At least one output file must be specified')
            return 1
          }
          const seen = inputs.map((name) => {
            const d = inst.files.get(name)
            return d ? `${name}:${d.length}:${fnv(d)}` : `${name}:missing`
          })
          const hash = fnv(utf8([...args, ...seen].join('\n'))).toString(16)
          const pattern = /%0(\d)d/.exec(last)
          if (pattern) {
            for (let f = 1; f <= media.frames; f++) {
              const name = last.replace(pattern[0], String(f).padStart(Number(pattern[1]), '0'))
              inst.files.set(name, utf8(`fake ${name} ${hash}`))
            }
          } else inst.files.set(last, utf8(`fake ${last} ${hash}`))
          return 0
        })
      },
      listDir: async (path: string) => {
        live()
        this.log(['ffList', n, path])
        return [{ name: '.', isDir: true }, { name: '..', isDir: true }, ...[...inst.files.keys()].sort().map((name) => ({ name, isDir: false }))]
      },
      readFile: async (name: string) => {
        live()
        this.log(['ffRead', n, name])
        const d = inst.files.get(name)
        if (!d) throw new Error(`ErrnoError: FS error (${name})`)
        return d.slice()
      },
      deleteFile: async (name: string) => {
        live()
        this.log(['ffDelete', n, name])
        inst.files.delete(name)
        return true
      },
    }
  }
}
