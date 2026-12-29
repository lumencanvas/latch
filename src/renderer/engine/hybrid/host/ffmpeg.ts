/**
 * ffmpeg.wasm for the Rust FFmpeg nodes, which queue the jobs, plan their arguments and keep their
 * results. A job's files stay here as Blobs, however big. FFmpeg's calls answer in time, and the
 * nodes' only its loads and runs: writes and deletes go in the order asked, and a run's answer comes
 * once what it made is read.
 */
import { startFfmpeg, toBytes, type MediaSource } from '@/services/media/ffmpeg'
import { storedZip } from '@/services/media/storedZip'
import { messageOf } from './messages'
import { Tickets } from './tickets'

type Ffmpeg = Awaited<ReturnType<typeof startFfmpeg>>

/** What a load or a run came to. */
interface Answer {
  code?: number
  log?: string[]
  failed?: string
}

interface Instance {
  ff: Ffmpeg | null
  /** Its calls so far; the next waits for them. */
  work: Promise<unknown>
  wanted: boolean
  downloaded: number
  log: string[]
  /** What its last run made, until read. */
  made: Map<string, Uint8Array<ArrayBuffer>>
  answer: Answer | undefined
}

interface Opened {
  blob?: Blob
  bytes?: Uint8Array
  head?: Uint8Array
  failed?: string
}

export class FfmpegHost {
  private readonly instances = new Map<number, Instance>()
  private count = 0
  private reported: number[] = []
  private readonly sources = new Tickets<Opened>()
  /** The bytes of the frames last read, for the zip made of them. */
  private readonly lastRead = new Map<Blob, Uint8Array>()

  /** `arrived`: something ended, so its job needn't wait for the next frame. */
  constructor(private readonly arrived: () => void) {}

  // Sources.

  open(source: MediaSource, whole: boolean): number {
    const opening = (async (): Promise<Opened> => {
      if (whole) return { bytes: await toBytes(source) }
      const blob = source instanceof Blob ? source : new Blob([(await toBytes(source)) as Uint8Array<ArrayBuffer>])
      return { blob, head: new Uint8Array(await blob.slice(0, 4).arrayBuffer()) }
    })().catch((e: unknown) => ({ failed: messageOf(e) }))
    const ticket = this.sources.start(opening)
    void opening.then(() => this.arrived())
    return ticket
  }

  opened(ticket: number): Opened | undefined {
    return this.sources.take(ticket)
  }

  // FFmpeg.

  load(): number {
    const it: Instance = { ff: null, work: Promise.resolve(), wanted: true, downloaded: 0, log: [], made: new Map(), answer: undefined }
    this.instances.set(++this.count, it)
    const loading = startFfmpeg({
      wanted: () => it.wanted,
      downloaded: (f) => { it.downloaded = f },
      log: (line) => { it.log.push(line) },
      progress: (p) => {
        this.reported.push(p)
        this.arrived()
      },
    })
    it.work = this.answers(it, loading.then((ff) => {
      it.ff = ff
      return {}
    }))
    return this.count
  }

  downloaded(n: number): number {
    return this.instances.get(n)?.downloaded ?? 0
  }

  terminate(n: number): void {
    const it = this.instances.get(n)
    if (!it) return
    it.wanted = false
    it.ff?.terminate()
    it.ff = null
    this.instances.delete(n)
  }

  write(n: number, name: string, blob: Blob): void {
    this.then(n, async (ff) => ff.writeFile(name, new Uint8Array(await blob.arrayBuffer())))
  }

  /** Run `args`, then read `file`, or every file whose name matches `matching`. */
  exec(n: number, args: string[], file: string | undefined, matching: string | undefined): void {
    const it = this.instances.get(n)
    if (!it) return
    it.log = []
    it.made.clear()
    this.lastRead.clear()
    const run = this.after(it, async (ff): Promise<Answer> => {
      const code = await ff.exec(args)
      const pattern = matching === undefined ? null : new RegExp(matching)
      const names = pattern ? (await ff.listDir('/')).filter((f) => !f.isDir && pattern.test(f.name)).map((f) => f.name).sort() : file === undefined ? [] : [file]
      for (const name of names) {
        // One that isn't there is missed when it's read.
        const data = await ff.readFile(name).catch(() => null)
        if (data) it.made.set(name, data as Uint8Array<ArrayBuffer>)
      }
      return { code, log: it.log }
    })
    it.work = this.answers(it, run)
  }

  /** The files its last run made. */
  list(n: number): string[] {
    return [...(this.instances.get(n)?.made.keys() ?? [])]
  }

  read(n: number, name: string, type: string): Blob | undefined {
    const it = this.instances.get(n)
    const data = it?.made.get(name)
    if (!it || !data) return undefined
    const blob = new Blob([data], { type })
    it.made.delete(name)
    this.lastRead.set(blob, data)
    return blob
  }

  delete(n: number, name: string): void {
    // Asked for once a run has ended, with nothing before it still to go.
    this.instances.get(n)?.ff?.deleteFile(name).catch(() => {})
  }

  zip(names: string[], blobs: Blob[]): Blob {
    const zip = storedZip(names.map((name, i) => ({ name, blob: blobs[i], data: this.lastRead.get(blobs[i]) ?? new Uint8Array() })))
    this.lastRead.clear()
    return zip
  }

  answer(n: number): Answer | undefined {
    const it = this.instances.get(n)
    if (!it) return { failed: 'called FFmpeg.terminate()' }
    const { answer } = it
    it.answer = undefined
    return answer
  }

  progress(): number[] {
    const { reported } = this
    this.reported = []
    return reported
  }

  private after<T>(it: Instance, call: (ff: Ffmpeg) => Promise<T>): Promise<T> {
    return it.work.then(() => {
      if (!it.ff) throw new Error('called FFmpeg.terminate()')
      return call(it.ff)
    })
  }

  private then(n: number, call: (ff: Ffmpeg) => Promise<unknown>): void {
    const it = this.instances.get(n)
    if (!it) return
    it.work = this.after(it, call)
    // One that fails fails the run after it.
    it.work.catch(() => {})
  }

  private answers(it: Instance, ended: Promise<Answer>): Promise<void> {
    return ended.catch((e: unknown): Answer => ({ failed: messageOf(e) })).then((answer) => {
      it.answer = answer
      this.arrived()
    })
  }
}
