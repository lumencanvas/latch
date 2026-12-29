/**
 * A scripted network, for recording network nodes (tests/unit/vectors/net.test.ts, and the grid
 * for nodes that open their own sockets). It stands in for the connections store, so a node's
 * `ctx.connection()` (engine/connection.ts) finds the connections a story declares, and for
 * `fetch` and `WebSocket`. It logs both sides of the traffic: what happened before a frame (a
 * connection's state, messages arriving, publishes settling, fetches answering, a socket's
 * events) and what the node did during it (dials, subscribes, listeners, publishes, sends,
 * fetches, requests, sockets opened, sent on and closed). The vector recorder takes both into the
 * frame it records (`net`); the native replay plays the first and checks the second.
 *
 * Kept on globalThis (`__latchNet`) while installed, so the recorder needs no import of it.
 */
import { readFileSync } from 'node:fs'
import { workersIdle } from './fakeWorker'
import { settleCore } from './testNode'
import { vi } from 'vitest'
import type { GamepadScript, NetCall, NetEvent } from './vectorFormat'
import type { VoiceNow } from '@/registry/ai/text-to-speech/madeVoice'
import { FakeAccess, FakePort } from './fakeMidi'
import { FakeSerialPort, type PortScript } from './fakeSerial'
import { FakeConduytBoard } from './fakeConduyt'
import { FakeBluetooth } from './fakeBluetooth'
import { FakeGfx } from './fakeGfx'
import { FakeDecks } from './fakeStreamDeck'
import { FakeCameras } from './fakeCamera'
import { FakeEmulators } from './fakeEmulator'
import { FakeCodecs } from './fakeCodecs'
import { FakeImages } from './fakeImage'
import { FakeAudio } from './fakeAudio'
import { FakeThree } from './fakeThree'
import { FakeFiles } from './fakeFiles'
import { FakeBitmaps } from './fakeBitmaps'
import { FakeCv } from './fakeCv'
import { FakeMediaPipe } from './fakeMediaPipe'
import { FakeAgents } from './fakeAgents'
import { FakeAi } from './fakeAi'
import { FakeLive2D } from './fakeLive2D'
import { isSampleId, sampleById, sampleUrl } from '@/services/assets/samples'
import type { PointerState } from '@/services/input/pointer'
import { FakeFfmpeg } from './fakeFfmpeg'
import { FakeRecorder } from './fakeRecorder'

/** `initialState()` of services/input/pointer.ts: a pointer never moved. */
const blankPointer = (): PointerState => ({
  x: 0, y: 0, dragX: 0, dragY: 0, clickX: 0, clickY: 0,
  down: false, buttons: 0, pressure: 0, tiltX: 0, tiltY: 0, pointerType: 'mouse', inside: false, area: '',
  wheel: 0, presses: 0, touches: [],
})

type Status = NonNullable<Extract<NetEvent, { conn: string }>['status']>
type Listener = (message: { topic?: string; data: unknown }) => void

interface Conn {
  id: string
  protocol: string
  status: Status
  canConnect: boolean
  listeners: Map<number, Listener>
  /** The adapter the store hands out: one object per connection, as the store's are. */
  adapter: object
  /** The rest of its config (`ConnectionConfig`), as the store lists it: what CLASP nodes read. */
  config: Record<string, unknown>
}

/** One step of an AI Endpoint reply, as a story sends it. */
type ChatStep = { text: string } | { event: object } | { end: true } | { error: string }

/** An AI Endpoint reply as the fake keeps it: the steps sent that the node hasn't taken yet. */
interface FakeChat {
  steps: ChatStep[]
  /** Wakes the reply's reader, waiting for a step. */
  wake: (() => void) | null
  /** Aborted: it ends quietly, as an aborted reply's events no longer reach the node. */
  aborted: boolean
}

/** A node's own socket as the fake keeps it: its state and the handlers the node set. */
export interface FakeSocket {
  readyState: number
  binaryType: string
  onopen: ((e: object) => void) | null
  onmessage: ((e: { data: ArrayBuffer }) => void) | null
  onerror: ((e: object) => void) | null
  onclose: ((e: object) => void) | null
}

/**
 * Let everything waiting settle: promises, and what they wait on that isn't a timer (a dynamic
 * import, which in vitest goes through the module runner, a write, an in-thread worker's start).
 * Timers are the story's, fake, so this never runs one.
 */
/**
 * The console quiet until the returned undo: vitest stamps each line it writes with `Date.now()`,
 * which a clocked stretch would log as the page's (a browser's console reads no clock the page
 * sees), as the recorder quiets it while a node runs.
 */
function quiet(): () => void {
  const kept = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => {
    const f = console[k]
    console[k] = () => {}
    return [k, f] as const
  })
  return () => {
    for (const [k, f] of kept) console[k] = f
  }
}

export async function settle(): Promise<void> {
  for (let round = 0; round < 3; round++) {
    await vi.dynamicImportSettled()
    await workersIdle()
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
    settleCore()
  }
}

/**
 * What the library answers for an id no story scripted: nothing, but for a sample this browser
 * hasn't kept, which the app reads from the site (`getAssetUrl`).
 */
function sampleAnswer(id: string): string | null {
  const sample = isSampleId(id) ? sampleById(id) : undefined
  return sample ? sampleUrl(sample) : null
}

/** An event handler, as the browser runs one: what it throws is reported, not passed on. */
const handle = (f: () => void): void => {
  try {
    f()
  } catch {
    // The browser logs it to the console; the socket carries on.
  }
}

/**
 * A fetch's answer, as the parts the app reads: `ok`, `status`, `statusText`, `url`, the content
 * type, and the body (`text()` as UTF-8 with a BOM dropped, unless the story gave the text, or
 * as a stream).
 */
export function response(url: string, status: number, statusText: string, contentType: string | null, bytes: Uint8Array, text?: string) {
  const body = text ?? new TextDecoder().decode(bytes)
  return {
    ok: status >= 200 && status <= 299,
    status,
    statusText,
    url,
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? contentType : null) },
    json: async () => JSON.parse(body),
    text: async () => body,
    arrayBuffer: async () => bytes.slice().buffer,
    blob: async () => new Blob([bytes.slice()], { type: contentType ?? '' }),
    // Streamed (Spark reads a splat file so): the bytes in one chunk.
    get body() {
      return new ReadableStream<Uint8Array>({
        start(c) {
          if (bytes.length) c.enqueue(bytes.slice())
          c.close()
        },
      })
    },
  }
}

export class FakeNet {
  private conns = new Map<string, Conn>()
  private publishes: Array<{ resolve: () => void; reject: (e: Error) => void }> = []
  private fetches: Array<{ url: unknown; resolve: (r: unknown) => void; reject: (e: unknown) => void }> = []
  /**
   * Whether a `data:` URL fetched as a `Request` (three's FileLoader: a glTF's buffer written into
   * the file) is answered at once, unlogged, as the page answers its own data: the bytes are the
   * file's, which the native loader decodes in place.
   */
  inlineData = false
  /**
   * Whether ImageBitmapLoader's fetches (a plain URL, not a `Request`) of a `data:` picture or a
   * picture's blob URL are answered at once, unlogged: 3D Model's (a glTF's textures).
   */
  inlinePictures = false
  private answers: Array<{ resolve: (data: unknown) => void; reject: (e: Error) => void }> = []
  private chats: FakeChat[] = []
  private nextListener = 0
  private sockets: FakeSocket[] = []
  /**
   * True while a node runs (the recorder notes its clock readings then); otherwise the fake logs
   * the readings its events cause, as `{ dateNow }`.
   */
  framing = false
  /** Events to play when socket n is made (`{ when, then }`). */
  private plans = new Map<number, NetEvent[]>()
  private before: NetEvent[] = []
  private calls: NetCall[] = []
  /** Calls the recorder already took, since the last reset. */
  private taken: NetCall[] = []
  /** Web MIDI (`__setMidiAccessForTest(() => net.requestMidi())`): the page's access and ports. */
  private midi = new FakeAccess()
  /** Requests waiting for the next frame's events; refused with this error name when set. */
  private midiAsks: Array<{ resolve: (a: FakeAccess) => void; reject: (e: Error) => void }> = []
  /** The asset library's answers a story scripted (`asset`), and the asks waiting for the next frame. */
  private assets = new Map<string, string | null>()
  private assetAsks: Array<{ id: string; resolve: (url: string | null) => void }> = []
  private assetRefusal: string | null = null
  /** Files logged before their bytes were read (a Blob reads asynchronously). */
  private unread = new Set<NetCall>()
  /** Store's table (`db.store`): its rows, whether it fails (private mode), and the reads waiting. */
  private rows = new Map<string, unknown>()
  private rowsOff = false
  private rowAsks: Array<{ id: string; row: { found: boolean; value?: unknown }; resolve: (row: unknown) => void; reject: (e: Error) => void }> = []
  private midiRefusal: string | null = null
  /** Web Serial: the story's settings for the chooser, opens and writes, and the port opened last. */
  private serialPick: boolean | number = false
  private serialOpenFail: string | null = null
  private serialWriteFail: string | null = null
  private serialPort: FakeSerialPort | null = null
  /** The ports the page may already use (`getPorts()`), as the story lists them, numbered from 1. */
  private serialListed: FakeSerialPort[] = []
  private serialMade: FakeSerialPort[] = []
  /** Opens of one listed port that fail (its number → the message). */
  private serialOpenFails = new Map<number, string>()
  /** Writes to listed ports never finish. */
  private serialHang = false
  /** Kiosk mode (`isKioskRunning()`). */
  kiosk = false
  /** The Gamepad API: the controllers listed, slot by slot, and whether listing them throws. */
  private pads: Array<GamepadScript | null> = []
  private padsFail: [string, string] | null = null
  /** The page's geolocation, once a story turns it on (`geoOn`): each watch's callbacks by id. */
  private geoOn = false
  private geoNext = 0
  private readonly geoWatches = new Map<number, { ok: PositionCallback; fail: PositionErrorCallback | null | undefined }>()
  private readonly geolocationApi = {
    watchPosition: (ok: PositionCallback, fail?: PositionErrorCallback | null, options?: PositionOptions): number => {
      const id = ++this.geoNext
      this.calls.push(['geoWatch', id, options?.enableHighAccuracy ?? false, options?.maximumAge ?? null, options?.timeout ?? null])
      this.geoWatches.set(id, { ok, fail })
      return id
    },
    clearWatch: (id: number): void => {
      this.calls.push(['geoClear', id])
      this.geoWatches.delete(id)
    },
  }
  /** What `navigator.geolocation` is while the fake is installed: nothing until a story says. */
  readonly geolocation = (): typeof this.geolocationApi | undefined => (this.geoOn ? this.geolocationApi : undefined)
  /** Whether an Output Window's window is open (`outputWindowOpen`). */
  private windowOpen = false
  /** What other apps share (`sharedPicture`), and why sharing fails (`shareFail`). */
  private theirPicture: [number, number] | null = null
  private shareFail: string | null = null
  /** How every voice made as samples is going (`voiceNow`), and whether Kokoro was agreed to. */
  private voiceNow: VoiceNow = { speaking: false, level: 0, status: '', spoken: 0, error: '' }
  kokoroAgreed = false
  /** Web Bluetooth: the devices in range, the chooser and failures, as the story scripts them. */
  readonly bluetooth = new FakeBluetooth((call) => this.calls.push(call as NetCall))
  /** The shader renderer (`getThreeShaderRenderer()` while a vector test mocks it in). */
  readonly gfx = new FakeGfx((call) => this.calls.push(call))
  /** The OpenCV service (tests/helpers/fakeCv.ts). */
  readonly cv = new FakeCv((call) => this.calls.push(call))
  /** The MediaPipe service (tests/helpers/fakeMediaPipe.ts). */
  readonly mp = new FakeMediaPipe((call) => this.calls.push(call))
  /** The AI service (tests/helpers/fakeAi.ts). */
  readonly ai = new FakeAi((call) => this.calls.push(call))
  /** Compared with an earlier recording: what the answers landing before the next frame read there. */
  landing: { perfNow: number[]; dateNow?: number[] } | undefined
  /** A story's Blobs, by name (`blob` events), for `{ $blob: name }` inputs. */
  private readonly blobs = new Map<string, Blob>()
  /** `{ $blobs: names }`: one list of the story's Blobs, the same array every frame. */
  private readonly blobLists = new Map<string, Blob[]>()
  blobList(names: string[]): Blob[] {
    const key = names.join('\u0000')
    let list = this.blobLists.get(key)
    if (!list) this.blobLists.set(key, (list = names.map((n) => this.blob(n))))
    return list
  }
  blob(name: string): Blob {
    const b = this.blobs.get(name)
    if (!b) throw new Error(`no story Blob '${name}' (script { blob: [name, type, bytes] } first)`)
    return b
  }
  /** Agent nodes' runs (`services/agent/agentRun.ts` while a vector test mocks it in). */
  readonly agents = new FakeAgents((call) => this.calls.push(call))
  /** ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts): what `new FFmpeg()` gives while installed. */
  readonly ffmpeg = new FakeFfmpeg((call) => this.calls.push(call))
  /** MediaRecorder, canvas capture and `toBlob` (tests/helpers/fakeRecorder.ts), once installed. */
  readonly recorder = new FakeRecorder((call) => this.calls.push(call))
  readonly live2d = new FakeLive2D((call) => this.calls.push(call))
  /** Stream Decks (`@elgato-stream-deck/webhid` while a vector test mocks it in). */
  readonly decks = new FakeDecks((call) => this.calls.push(call))
  /** Picked files, the disk and the page's blob URLs. */
  readonly files = new FakeFiles((call) => this.calls.push(call), (call, blob) => this.readInto(call, blob))
  /** `createImageBitmap`, while `inlineData` is on (three's ImageBitmapLoader, for a glTF's textures). */
  readonly bitmaps = new FakeBitmaps()
  /** The machine's camera (`navigator.mediaDevices` while recording). */
  readonly cameras = new FakeCameras(
    (call) => this.calls.push(call),
    (e) => this.before.push(e),
  )
  /** WebCodecs (tests/helpers/fakeCodecs.ts): CLASP Video Send's encoder, Receive's decoder. */
  readonly codecs = new FakeCodecs(
    (call) => this.calls.push(call),
    (e) => this.before.push(e),
  )
  /** The emulator a story's Emulator node has (tests/helpers/fakeEmulator.ts). */
  readonly emulators = new FakeEmulators(
    (call) => this.calls.push(call),
    (e) => this.before.push(e),
  )
  /** Pictures loading (`<img>` while the fake is installed; tests/helpers/fakeImage.ts). */
  readonly images = new FakeImages((call) => this.calls.push(call))
  /** Tone, Web Audio and bellows' kernel (tests/helpers/fakeAudio.ts). */
  readonly audio = new FakeAudio(
    (call) => this.calls.push(call),
    (e) => this.before.push(e),
  )
  /** three.js's WebGLRenderer, its draws logged (fakeThree.ts). */
  readonly three = new FakeThree((call) => this.calls.push(call))
  /** The page's localStorage (stubbed in by the stories): writes are logged, reads aren't. */
  private locals = new Map<string, string>()
  readonly localStorage = ((net: FakeNet) => ({
    getItem: (key: string) => net.locals.get(key) ?? null,
    setItem: (key: string, value: string) => {
      net.calls.push(['localSet', key, String(value)])
      net.locals.set(key, String(value))
    },
    removeItem: (key: string) => {
      net.locals.delete(key)
    },
    clear: () => net.locals.clear(),
  }))(this)
  /** A CONDUYT board behind the serial ports (`conduyt` events), and its rounds of answers per frame. */
  private conduyt: FakeConduytBoard | null = null
  private conduytRounds: number | null = null

  /** A story with a CONDUYT board: the stories' runner lets its promises settle fully around frames. */
  get hasConduyt(): boolean {
    return this.conduyt !== null
  }

  /** Web Serial on from here (the stories install it). */
  serialOn(): void {
    this.before.push({ serialOn: true })
  }

  /** WebHID on from here (the stories install `navigator.hid`). */
  hidOn(): void {
    this.before.push({ hidOn: true })
  }

  /** What `navigator.serial` is while the fake is installed. */
  readonly serial = ((net: FakeNet) => ({
    requestPort: async () => {
      net.calls.push(['serialRequest'])
      if (!net.serialPick) {
        const e = new Error('No port selected by the user.')
        e.name = 'NotFoundError'
        throw e
      }
      if (typeof net.serialPick === 'number') return net.listedPort(net.serialPick)
      const port = new FakeSerialPort((call) => {
        net.calls.push(call)
        if (call[0] === 'serialOpen') net.conduyt?.reset()
        else if (call[0] === 'serialWrite') net.conduyt?.written(call[1])
      }, () => net.serialOpenFail)
      port.writeError = net.serialWriteFail
      net.serialPort = port
      return port
    },
    /** The ports listed, each as `[number, usb ids or null, open]`. */
    getPorts: async () => {
      net.calls.push(['serialPorts', net.serialListed.map((p): [number, string | null, boolean] => [p.n ?? 0, p.usb, p.isOpen])])
      return [...net.serialListed]
    },
  }))(this)

  private listedPort(n: number): FakeSerialPort {
    const port = this.serialListed.find((p) => p.n === n)
    if (!port) throw new Error(`story: no listed serial port ${n}`)
    return port
  }

  /** A port the story lists: a number keeps a port listed before, a script makes the next one. */
  private listPorts(list: Array<number | PortScript>): void {
    this.serialListed = list.map((entry) => {
      if (typeof entry === 'number') {
        const kept = this.serialMade.find((p) => p.n === entry)
        if (!kept) throw new Error(`story: no serial port ${entry} to keep listed`)
        return kept
      }
      const n = this.serialMade.length + 1
      const port = new FakeSerialPort(
        (call) => this.calls.push(call),
        () => this.serialOpenFails.get(n) ?? this.serialOpenFail,
        n,
        entry,
        () => ({ fail: this.serialWriteFail, hang: this.serialHang }),
      )
      this.serialMade.push(port)
      return port
    })
  }

  /** Web Bluetooth on from here (the stories install it). */
  /** Device `id`, wired straight into the node: logged so a replay knows its name. */
  bleWired(id: string): unknown {
    const d = this.bluetooth.device(id)
    this.before.push({ bleKnown: { id, name: d.name ?? null } })
    return d
  }

  bleOn(): void {
    this.before.push({ bleOn: true })
  }

  /** Web MIDI on from here (the stories install it): the replay must know the page has it. */
  midiOn(): void {
    this.before.push({ midiOn: true })
  }

  /**
   * What `assetStorageManager.getAssetUrl(id)` does while the fake is installed: logged, and answered
   * before the next frame, as IndexedDB answers after the frame.
   */
  assetUrl(id: string): Promise<string | null> {
    this.calls.push(['assetUrl', id])
    return new Promise((resolve) => this.assetAsks.push({ id, resolve }))
  }

  /**
   * What `assetStorageManager.uploadAsset(file)` does while the fake is installed: logged, and
   * added at once (once its bytes are read), or refused as the story says.
   */
  async assetAdd(file: File): Promise<{ id: string; name: string }> {
    const call: NetCall = ['assetAdd', file.name, file.type, []]
    this.calls.push(call)
    await this.readInto(call, file)
    if (this.assetRefusal !== null) throw new Error(this.assetRefusal)
    return { id: 'asset_added', name: file.name }
  }

  /** A download (`saveFile`, which the stories point here): logged with its bytes. */
  saveFile(blob: Blob, name: string): void {
    const call: NetCall = ['saveFile', name, []]
    this.calls.push(call)
    void this.readInto(call, blob)
  }

  /** A logged file's bytes, put in its call's last place when read. */
  private async readInto(call: NetCall, blob: Blob): Promise<void> {
    this.unread.add(call)
    const bytes = [...new Uint8Array(await blob.arrayBuffer())]
    call[call.length - 1] = bytes
    this.unread.delete(call)
  }

  /**
   * What `db.store` does while the fake is installed (Store's table). A read takes the row as it
   * stands now (a read transaction sees what was there when it began) and answers before the next
   * frame, as IndexedDB answers after the frame; writes land at once. Every call is logged.
   */
  readonly storeTable = ((net: FakeNet) => ({
    get: (id: string): Promise<unknown> => {
      net.calls.push(['storeGet', id])
      const row = net.rows.has(id) ? { found: true, value: net.rows.get(id) } : { found: false }
      return new Promise((resolve, reject) => net.rowAsks.push({ id, row, resolve, reject }))
    },
    put: (row: { id: string; value: unknown }): Promise<void> => {
      net.calls.push(['storePut', row.id, row.value])
      if (net.rowsOff) return Promise.reject(new Error('no database'))
      net.rows.set(row.id, row.value)
      return Promise.resolve()
    },
    delete: (id: string): Promise<void> => {
      net.calls.push(['storeDelete', id])
      if (net.rowsOff) return Promise.reject(new Error('no database'))
      net.rows.delete(id)
      return Promise.resolve()
    },
  }))(this)

  /** What `requestMIDIAccess` does while the fake is installed: settles before the next frame. */
  requestMidi(): Promise<FakeAccess> {
    this.calls.push(['midiAccess'])
    return new Promise((resolve, reject) => this.midiAsks.push({ resolve, reject }))
  }

  /** What `useConnectionsStore()` returns while the fake is installed. */
  readonly store = ((net: FakeNet) => ({
    getAdapter: (id: string) => net.conns.get(id)?.adapter,
    get connections() {
      return [...net.conns.values()].map((c) => ({ ...c.config, id: c.id, protocol: c.protocol }))
    },
    connect: (id: string) => {
      net.calls.push(['dial', id])
      return Promise.resolve()
    },
  }))(this)

  /** Apply a story's events before a frame, then let settled publishes' callbacks run. */
  async apply(events: NetEvent[]): Promise<void> {
    // What the codecs made since the last frame (decoded frames, encoded chunks): their callbacks
    // ran before this frame's messages, the clock they read (a key frame asked for) logged.
    if (this.clocked(() => this.codecs.land())) await this.clockedAsync(settle)
    // The OpenCV worker's answers to the last frame, each a message task of the browser's: what
    // they set going is done before this frame.
    const landed = this.cv.land()
    if (landed) {
      this.before.push({ cvLanded: landed })
      await settle()
    }
    // The MediaPipe loads due: what waited on them (a classification) is done before this frame.
    const loaded = this.mp.land()
    if (loaded) {
      this.before.push({ mpLanded: loaded })
      await settle()
    }
    // The AI service's answers to the last frame: what they set going is done before this frame,
    // and the clocks it read (a node timing its estimate, a .mid named) are logged with them, as no
    // recording runs.
    if (this.ai.waiting) {
      const perf = globalThis.performance
      const now = perf.now
      const date = Date.now
      const perfNow: number[] = []
      const dateNow: number[] = []
      perf.now = () => {
        const t = this.landing?.perfNow[perfNow.length] ?? now.call(perf)
        perfNow.push(t)
        return t
      }
      Date.now = () => {
        const t = this.landing?.dateNow?.[dateNow.length] ?? date()
        dateNow.push(t)
        return t
      }
      try {
        const aiLanded = this.ai.land()
        await settle()
        this.before.push(dateNow.length ? { aiLanded, perfNow, dateNow } : { aiLanded, perfNow })
      } finally {
        perf.now = now
        Date.now = date
      }
    }
    // ffmpeg.wasm's answers to earlier frames: what they set going (the job's files read, the
    // next job begun) is done before this frame.
    // The clock they read is logged with them (a zip's times), as no node is running.
    if (this.ffmpeg.waiting) {
      const now = Date.now
      const dateNow: number[] = []
      Date.now = () => {
        const t = now()
        dateNow.push(t)
        return t
      }
      try {
        const ffLanded = this.ffmpeg.land()
        await settle()
        this.before.push(dateNow.length ? { ffLanded, dateNow } : { ffLanded })
      } finally {
        Date.now = now
      }
    }
    // Recordings stopped and frames encoded in earlier frames: their files land, and what they
    // set going (a take's file named and saved, a frame added to the zip) is done before this
    // frame. The clock they read is logged with them, as no node is running.
    if (this.recorder.waiting) {
      const now = Date.now
      const dateNow: number[] = []
      Date.now = () => {
        const t = now()
        dateNow.push(t)
        return t
      }
      try {
        const recLanded = this.recorder.land()
        await settle()
        this.before.push(dateNow.length ? { recLanded, dateNow } : { recLanded })
      } finally {
        Date.now = now
      }
    }
    // The Live2D models asked for in the last frame, set up: what waited on them is done before this one.
    if (this.live2d.waiting) {
      const l2dLanded = this.live2d.land()
      await settle()
      this.before.push({ l2dLanded })
    }
    // The bitmaps asked for in the last frame, decoded between frames: each a task of Chrome's, so
    // what it sets going (a glTF's textures, then its model) is done before the next one, and the
    // frame. Enough microtasks for three's chain from the bitmap to the loaded model.
    const decoded = this.bitmaps.waiting ? this.clocked(() => this.bitmaps.settle()) : []
    if (decoded.length) {
      this.before.push(...decoded)
      for (let i = 0; i < 200; i++) await this.clockedAsync(() => Promise.resolve())
    }
    // A picture given an empty URL in the last frame: its `error`, queued as it was set, first.
    if (this.clocked(() => this.images.fireQueued())) {
      this.before.push({ emptyImagesFailed: true })
      for (let i = 0; i < 10; i++) await this.clockedAsync(() => Promise.resolve())
    }
    // MIDI requests from the last frame settle first, as a browser answers after the frame.
    for (const ask of this.midiAsks.splice(0)) {
      if (this.midiRefusal === null) {
        this.before.push({ midiReady: true })
        ask.resolve(this.midi)
      } else {
        const name = this.midiRefusal
        const e = new Error(`refused (${name})`)
        this.before.push({ midiRefused: name, message: e.message })
        e.name = name
        ask.reject(e)
      }
      // One stretch, not a window per step: how many steps on a refusal is noted is the page's own business.
      await this.clockedAsync(async () => {
        for (let i = 0; i < 10; i++) await Promise.resolve()
      })
    }
    // Asset lookups from the last frame too: IndexedDB answers after the frame.
    for (const ask of this.assetAsks.splice(0)) {
      const url = this.assets.has(ask.id) ? this.assets.get(ask.id)! : sampleAnswer(ask.id)
      this.before.push({ assetUrl: [ask.id, url] })
      ask.resolve(url)
      for (let i = 0; i < 10; i++) await this.clockedAsync(() => Promise.resolve())
    }
    // Video files opened in the last frame: loaded (or failed) since.
    this.cameras.landFiles()
    // Store's reads from the last frame too.
    for (const ask of this.rowAsks.splice(0)) {
      if (this.rowsOff) {
        this.before.push({ storeGot: [ask.id], failed: true })
        ask.reject(new Error('no database'))
      } else {
        this.before.push({ storeGot: ask.row.found ? [ask.id, ask.row.value] : [ask.id] })
        ask.resolve(ask.row.found ? { id: ask.id, value: ask.row.value } : undefined)
      }
      for (let i = 0; i < 10; i++) await this.clockedAsync(() => Promise.resolve())
    }
    // Stream Deck calls from the last frame, in order: a USB write takes its time.
    for (const w of this.decks.takeWaiting()) {
      this.before.push({ deckSettled: w.fail })
      w.settle()
      for (let i = 0; i < 10; i++) await this.clockedAsync(() => Promise.resolve())
    }
    for (const e of events) {
      if ('dateNow' in e) throw new Error('story: clock readings are logged by the fake, not scripted')
      if ('assetUrl' in e) throw new Error("story: the library's answers are logged by the fake; script `asset`")
      if ('emptyImagesFailed' in e) throw new Error('story: an empty picture URL fails by itself, logged by the fake')
      if ('storeGot' in e) throw new Error("story: the table's answers are logged by the fake; script `storeRow`")
      if ('asset' in e) {
        this.assets.set(e.asset[0], e.asset[1])
        continue
      }
      if ('storeRow' in e) {
        if (e.storeRow.length === 2) this.rows.set(e.storeRow[0], e.storeRow[1])
        else this.rows.delete(e.storeRow[0])
        continue
      }
      if ('storeOff' in e) {
        this.rowsOff = true
        continue
      }
      if ('assetRefuse' in e) {
        this.assetRefusal = e.assetRefuse
        this.before.push(e)
        continue
      }
      if ('hidOn' in e) throw new Error('story: WebHID is installed by the stories, not scripted')
      if ('deckSettled' in e) throw new Error('story: how deck calls end is logged by the fake, not scripted')
      if ('local' in e) {
        if (e.local[1] === null) this.locals.delete(e.local[0])
        else this.locals.set(e.local[0], e.local[1])
        this.before.push(e)
        continue
      }
      // A deck's script, which the replay applies too.
      if (this.decks.script(e)) {
        this.before.push(e)
        continue
      }
      // A story's Blob, made now: inputs that name it write it.
      if ('blob' in e) {
        this.blobs.set(e.blob[0], new Blob([new Uint8Array(e.blob[2])], { type: e.blob[1] }))
        continue
      }
      // ffmpeg.wasm's and the recorder's script: facts the replay needs.
      if (this.ffmpeg.script(e) || this.recorder.script(e)) {
        this.before.push(e)
        continue
      }
      // Whether there is geolocation is a fact the replay needs (no call shows it).
      if ('geoOn' in e) {
        this.geoOn = e.geoOn
        this.before.push(e)
        continue
      }
      // How a voice goes, and whether Kokoro was agreed to: only their answers would show it.
      if ('voiceNow' in e || 'kokoroAgreed' in e) {
        if ('voiceNow' in e) this.voiceNow = e.voiceNow
        else this.kokoroAgreed = e.kokoroAgreed
        this.before.push(e)
        continue
      }
      // The story runner puts the node in its flow; the replay reads it from here.
      if ('flow' in e) {
        this.before.push(e)
        continue
      }
      if (this.files.script(e)) {
        this.before.push(e)
        continue
      }
      if (this.scriptConduyt(e) || this.scriptBluetooth(e) || this.scriptGamepads(e)) continue
      if (this.emulators.script(e)) continue
      if (this.codecs.script(e)) continue
      if (this.cameras.script(e)) {
        // A camera's frame rate is a fact the replay needs; asks show in their outcomes.
        if ('camFps' in e) this.before.push(e)
        continue
      }
      if (this.gfx.script(e)) {
        // A story texture's size is a fact the replay needs; the rest show in the calls' outcomes.
        if ('texture' in e || 'textureUpload' in e) this.before.push(e)
        continue
      }
      this.before.push(e)
      this.clocked(() => this.act(e))
    }
    for (let i = 0; i < 50; i++) await Promise.resolve()
    await this.answerConduyt()
  }

  /** A Web Bluetooth script event (not logged: the calls' outcomes are). False for any other event. */
  private scriptGamepads(e: NetEvent): boolean {
    if ('gamepads' in e) this.pads = e.gamepads
    else if ('gamepadsFail' in e) this.padsFail = e.gamepadsFail
    else if ('outputWindowOpen' in e) this.windowOpen = e.outputWindowOpen
    else if ('sharedPicture' in e) this.theirPicture = e.sharedPicture
    else if ('shareFail' in e) this.shareFail = e.shareFail
    else return false
    return true
  }

  /** The pointers as the story has them (`getPointer()`, `getPagePointer()`). */
  private pointerState = blankPointer()
  private pageState = blankPointer()
  readonly getPointer = (): PointerState => this.pointerState
  readonly getPagePointer = (): PointerState => this.pageState

  /** `beginPointerFrame(frameKey)` over the story's output pointer: a press since the last frame is clicked for this one. */
  private lastPresses = 0
  private clickedThisFrame = false
  private lastFrameKey: number | undefined
  readonly beginPointerFrame = (frameKey: number): boolean => {
    if (frameKey !== this.lastFrameKey) {
      this.lastFrameKey = frameKey
      this.clickedThisFrame = this.pointerState.presses !== this.lastPresses
      this.lastPresses = this.pointerState.presses
    }
    return this.clickedThisFrame
  }

  /** `acquirePagePointer()`: a hold, and the release it hands back (which acts once). */
  acquirePagePointer(): () => void {
    this.calls.push(['pagePointer', true])
    let released = false
    return () => {
      if (released) return
      released = true
      this.calls.push(['pagePointer', false])
    }
  }

  /** `updateOutputSurface(id, texture)`: what an output shows this frame. */
  /** A Console node's print (services/debugPrint.ts). */
  consoleLog(line: string, value: unknown): void {
    this.calls.push(['consoleLog', line, value])
  }

  outputSurface(id: string, texture: unknown): void {
    this.calls.push(['outputSurface', id, texture ?? null])
  }

  /**
   * A node's voice made as samples (registry/ai/text-to-speech/madeVoice.ts): what it asks is
   * logged, its numbers as the player reads them, and it's going as the story says.
   */
  voice(node: string, ask: Record<string, unknown>): VoiceNow {
    this.calls.push(['voice', node, { ...ask, rate: Number(ask.rate), volume: Number(ask.volume) }])
    return { ...this.voiceNow }
  }

  voiceDrop(node: string): void {
    this.calls.push(['voiceDrop', node])
  }

  /** services/share/pictures.ts: a picture shared, and another app's, each logged with its answer. */
  sharePicture(node: string, ask: { name: string; flip: boolean } | null, texture: unknown): string | null {
    const error = ask && this.shareFail
    this.calls.push(['sharePicture', node, ask, texture ?? null, error])
    return error
  }

  /** The picture stands on a story's `<video>`, which the fake renderer numbers and sizes. */
  sharedPicture(node: string, ask: { source: string; flip: boolean } | null): { picture: { image: HTMLVideoElement; width: number; height: number } | null; error: string | null } {
    const error = ask && this.shareFail
    const size = ask && !error ? this.theirPicture : null
    const image = size && this.cameras.video(...size)
    const n = image && Number(this.cameras.numberOf(image))
    this.calls.push(['sharedPicture', node, ask, error ?? (size && [n!, ...size])])
    return { picture: image && { image, width: size![0], height: size![1] }, error }
  }

  /** `isOutputWindowOpen(id)`: logged with its answer. */
  outputWindowOpen(id: string): boolean {
    this.calls.push(['outputWindowOpen', id, this.windowOpen])
    return this.windowOpen
  }

  /** `holdScreenAwake()`: a hold, and the release it hands back (which acts once). */
  holdScreenAwake(): () => void {
    this.calls.push(['screenAwake', true])
    let released = false
    return () => {
      if (released) return
      released = true
      this.calls.push(['screenAwake', false])
    }
  }

  /** What `navigator.getGamepads` is while the fake is installed: each call logged with its list. */
  readonly getGamepads = (): Array<Gamepad | null> => {
    if (this.padsFail) {
      this.calls.push(['getGamepads', { error: this.padsFail }])
      const e = new Error(this.padsFail[1])
      e.name = this.padsFail[0]
      throw e
    }
    const pads = this.pads.map((p, index) =>
      p && {
        id: p.id,
        index,
        connected: p.connected ?? true,
        mapping: 'standard',
        timestamp: 0,
        buttons: (p.buttons ?? []).map((value) => ({ value, pressed: value > 0, touched: value > 0 })),
        axes: [...(p.axes ?? [])],
      },
    )
    this.calls.push(['getGamepads', { ok: pads.map((p) => p && { id: p.id, connected: p.connected, buttons: p.buttons.map((b) => b.value), axes: p.axes }) }])
    return pads as unknown as Array<Gamepad | null>
  }

  private scriptBluetooth(e: NetEvent): boolean {
    if ('bleDevice' in e) this.bluetooth.script(e.bleDevice)
    else if ('blePick' in e) this.bluetooth.pick = e.blePick
    else if ('bleFail' in e) this.bluetooth.fail(e.bleFail, e.error)
    else if ('bleLatency' in e) this.bluetooth.latency = e.bleLatency
    else return false
    return true
  }

  /** A CONDUYT script event (not logged: only the board's bytes are). False for any other event. */
  private scriptConduyt(e: NetEvent): boolean {
    if ('conduyt' in e) this.conduyt = new FakeConduytBoard(e.conduyt)
    else if ('conduytRounds' in e) this.conduytRounds = e.conduytRounds
    else {
      const b = this.conduyt
      const has = 'conduytSilent' in e || 'conduytRule' in e || 'conduytPin' in e || 'conduytModule' in e || 'conduytStream' in e || 'conduytPush' in e
      if (!has) return false
      if (!b) throw new Error('story: no CONDUYT board')
      if ('conduytSilent' in e) b.silent = e.conduytSilent
      else if ('conduytRule' in e) {
        if (e.conduytRule) b.rules.push(e.conduytRule)
        else b.rules = []
      } else if ('conduytPin' in e) b.pinValues.set(e.conduytPin, e.value)
      else if ('conduytModule' in e) b.moduleData.set(e.conduytModule, e.data)
      else if ('conduytStream' in e) b.streamData.set(e.conduytStream, e.data)
      else if ('conduytPush' in e) b.push(e.conduytPush[0], e.conduytPush.slice(1))
    }
    return true
  }

  /**
   * The board answers what the host wrote, in rounds: each round's bytes reach the page as one
   * read, and everything they set off (the next command written) settles before the next round.
   */
  private async answerConduyt(): Promise<void> {
    const b = this.conduyt
    const port = this.serialPort
    if (!b || !port) return
    await settle() // what the frame's timers set off (a board reopening) writes first
    for (let round = 0; round < (this.conduytRounds ?? 200); round++) {
      if (port.ended) return
      const bytes = b.answer()
      if (!bytes) return
      this.before.push({ serialData: bytes })
      port.data(bytes)
      await settle()
    }
  }

  /** One event, logged or not. */
  private act(e: NetEvent): void {
    // A picture's load settling fires its event, as the browser does between frames.
    if (this.images.script(e)) return
    if ('hdrLoaded' in e) return this.three.hdrSettle(e.hdrLoaded[0], { width: e.hdrLoaded[1], height: e.hdrLoaded[2] })
    if ('hdrFailed' in e) return this.three.hdrSettle(e.hdrFailed[0], { error: e.hdrFailed[1] })
    if ('when' in e) {
      if (e.when < this.sockets.length) throw new Error(`story: socket ${e.when} is already made`)
      this.plans.set(e.when, e.then)
    } else if ('pointer' in e) this.pointerState = { ...this.pointerState, ...e.pointer }
    else if ('pagePointer' in e) this.pageState = { ...this.pageState, ...e.pagePointer }
    // On the window, where Key Input listens (its target the window: not typed into a field).
    else if ('keyDown' in e) window.dispatchEvent(new KeyboardEvent('keydown', { key: e.keyDown }))
    else if ('keyUp' in e) window.dispatchEvent(new KeyboardEvent('keyup', { key: e.keyUp }))
    else if ('windowBlur' in e) window.dispatchEvent(new Event('blur'))
    else if ('ffmpegProgress' in e) this.ffmpeg.fireProgress(e.ffmpegProgress)
    // A phone's sensors, heard by whatever listens on the window then (services/input/motion.ts).
    else if ('deviceOrientation' in e) window.dispatchEvent(Object.assign(new Event('deviceorientation'), e.deviceOrientation))
    else if ('deviceMotion' in e) window.dispatchEvent(Object.assign(new Event('devicemotion'), e.deviceMotion))
    else if ('geoFix' in e) {
      const coords = { ...e.geoFix, altitudeAccuracy: null, heading: null } as GeolocationCoordinates
      for (const w of [...this.geoWatches.values()]) w.ok({ coords, timestamp: 0 } as GeolocationPosition)
    } else if ('geoError' in e) {
      const error = { code: e.geoError, message: '' } as GeolocationPositionError
      for (const w of [...this.geoWatches.values()]) w.fail?.(error)
    }
    else if ('conn' in e) this.upsert(e)
    else if ('drop' in e) this.conns.delete(e.drop)
    else if ('arrive' in e) {
      const c = this.conns.get(e.arrive)
      if (!c) throw new Error(`story: no connection ${e.arrive}`)
      const message = 'topic' in e ? { topic: e.topic, data: e.data } : { data: e.data }
      for (const listener of [...c.listeners.values()]) listener(message)
    } else if ('respond' in e) {
      const { status, contentType } = e
      // The body as `res.text()` reads it (UTF-8, a BOM dropped) and as `res.arrayBuffer()` does.
      const bytes = e.file !== undefined ? new Uint8Array(readFileSync(e.file)) : e.bytes ? new Uint8Array(e.bytes) : new TextEncoder().encode(e.body)
      const f = this.pendingFetch(e.respond)
      f.resolve(response(typeof f.url === 'string' ? f.url : '', status, e.statusText ?? '', contentType ?? null, bytes, e.body))
    } else if ('fail' in e) {
      this.pendingFetch(e.fail).reject(new TypeError(e.error))
    } else if ('sockOpen' in e) {
      const s = this.socket(e.sockOpen)
      s.readyState = 1
      handle(() => s.onopen?.({}))
    } else if ('sockMessage' in e) {
      handle(() => this.socket(e.sockMessage).onmessage?.({ data: new Uint8Array(e.bytes).buffer }))
    } else if ('sockError' in e) {
      const s = this.socket(e.sockError)
      s.readyState = 3
      handle(() => s.onerror?.({}))
    } else if ('sockClose' in e) {
      const s = this.socket(e.sockClose)
      s.readyState = 3
      handle(() => s.onclose?.({}))
    } else if ('abort' in e) {
      throw new Error('story: aborts are logged by the fake, not scripted')
    } else if ('answer' in e) {
      this.pendingAnswer(e.answer).resolve(e.data)
    } else if ('refuse' in e) {
      this.pendingAnswer(e.refuse).reject(new Error(e.error))
    } else if ('chatText' in e) {
      this.chatStep(e.chatText, { text: e.text })
    } else if ('chatEvent' in e) {
      this.chatStep(e.chatEvent, { event: e.event })
    } else if ('chatEnd' in e) {
      this.chatStep(e.chatEnd, { end: true })
    } else if ('chatFail' in e) {
      this.chatStep(e.chatFail, { error: e.error })
    } else if ('agent' in e) {
      this.agents.news(e.agent, e.news)
    } else if ('bleNotify' in e) {
      this.bluetooth.notify(e.bleNotify, e.char, e.bytes)
    } else if ('bleDrop' in e) {
      this.bluetooth.drop(e.bleDrop)
    } else if ('dateNow' in e || 'perfNow' in e || 'midiReady' in e || 'midiRefused' in e || 'midiOn' in e || 'serialOn' in e || 'bleOn' in e || 'bleKnown' in e) {
      throw new Error('story: readings and MIDI answers are logged by the fake, not scripted')
    } else if ('midiPlug' in e) {
      const ports = e.kind === 'input' ? this.midi.inputs : this.midi.outputs
      if (ports.get(e.midiPlug)?.state === 'connected') throw new Error(`story: MIDI port ${e.midiPlug} is plugged in`)
      const port = new FakePort(e.midiPlug, e.name, e.kind)
      if (e.kind === 'output') {
        const send = port.send.bind(port)
        port.send = (bytes, at) => {
          send(bytes, at)
          this.calls.push(at === undefined ? ['midiSend', port.id, [...bytes]] : ['midiSend', port.id, [...bytes], at])
        }
      }
      this.midi.plug(port)
    } else if ('midiUnplug' in e) {
      const port = this.midi.inputs.get(e.midiUnplug) ?? this.midi.outputs.get(e.midiUnplug)
      if (!port) throw new Error(`story: no MIDI port ${e.midiUnplug}`)
      this.midi.unplug(port)
    } else if ('midiIn' in e) {
      const port = this.midi.inputs.get(e.midiIn)
      if (!port) throw new Error(`story: no MIDI input ${e.midiIn}`)
      port.receive(e.bytes, e.timeStamp ?? 0)
    } else if ('cvLoadFail' in e) {
      this.cv.loadFail = e.cvLoadFail
    } else if ('cvLanded' in e) {
      throw new Error('story: OpenCV answers are logged by the fake, not scripted')
    } else if ('mpLoadFail' in e) {
      this.mp.loadFail = e.mpLoadFail
    } else if ('mpLoadFrames' in e) {
      this.mp.loadFrames = e.mpLoadFrames
    } else if ('mpLanded' in e) {
      throw new Error('story: MediaPipe loads are logged by the fake, not scripted')
    } else if ('mpBodies' in e) {
      this.mp.bodies = e.mpBodies
    } else if ('aiModel' in e) {
      this.ai.setModel(...e.aiModel)
    } else if ('aiLandFrames' in e) {
      this.ai.landFrames = e.aiLandFrames
    } else if ('aiDepthFail' in e) {
      this.ai.depthFail = e.aiDepthFail
    } else if ('aiDetections' in e) {
      this.ai.detections = e.aiDetections
    } else if ('aiDetectFail' in e) {
      this.ai.detectFail = e.aiDetectFail
    } else if ('aiAnswer' in e) {
      this.ai.inferAnswer = e.aiAnswer
    } else if ('aiInferFail' in e) {
      this.ai.inferFail = e.aiInferFail
    } else if ('vadFail' in e) {
      this.ai.vadFail = e.vadFail
    } else if ('aiProgress' in e) {
      this.ai.progress(e.aiProgress)
    } else if ('aiLanded' in e) {
      throw new Error('story: AI answers are logged by the fake, not scripted')
    } else if ('l2dModel' in e) {
      this.live2d.setModel(...e.l2dModel)
    } else if ('l2dViewFail' in e) {
      this.live2d.viewFail = e.l2dViewFail
    } else if ('l2dLanded' in e) {
      throw new Error('story: Live2D loads are logged by the fake, not scripted')
    } else if ('captureRefuse' in e) {
      this.audio.captureRefusal = e.captureRefuse
    } else if ('micRefuse' in e) {
      this.audio.micRefusal = e.micRefuse
    } else if ('midiRefuse' in e) {
      this.midiRefusal = e.midiRefuse
    } else if ('serialPick' in e) {
      if (typeof e.serialPick === 'number') this.listedPort(e.serialPick)
      this.serialPick = e.serialPick
    } else if ('serialPorts' in e) {
      this.listPorts(e.serialPorts)
    } else if ('serialOpenFail' in e) {
      if (e.port === undefined) this.serialOpenFail = e.serialOpenFail
      else if (e.serialOpenFail === null) this.serialOpenFails.delete(e.port)
      else this.serialOpenFails.set(e.port, e.serialOpenFail)
    } else if ('serialWriteHang' in e) {
      this.serialHang = e.serialWriteHang
    } else if ('kiosk' in e) {
      this.kiosk = e.kiosk
    } else if ('serialWriteFail' in e) {
      this.serialWriteFail = e.serialWriteFail
      if (this.serialPort) this.serialPort.writeError = e.serialWriteFail
    } else if ('serialData' in e) {
      if (!this.serialPort) throw new Error('story: no serial port is open')
      this.serialPort.data(e.serialData)
    } else if ('serialEnd' in e) {
      if (!this.serialPort) throw new Error('story: no serial port is open')
      this.serialPort.end(e.serialEnd, e.message)
    } else if ('settle' in e) {
      const p = this.publishes[e.settle]
      if (!p) throw new Error(`story: no publish ${e.settle}`)
      if (e.error === undefined) p.resolve()
      else p.reject(new Error(e.error))
    } else {
      throw new Error('story: CONDUYT events script the board; act() never sees them')
    }
  }

  /** Run `fn`, logging the `Date.now()` readings it causes when no node is running. */
  private clocked<T>(fn: () => T): T {
    if (this.framing) return fn()
    const now = Date.now
    Date.now = () => {
      const t = now()
      this.before.push({ dateNow: t })
      return t
    }
    const loud = quiet()
    try {
      return fn()
    } finally {
      Date.now = now
      loud()
    }
  }

  /**
   * Around a MIDI request settling: the `Date.now()` and `performance.now()` readings of what it
   * lets run (a refusal notes when). Only here: elsewhere the fake's own events (happy-dom's
   * `new Event` stamps itself) would log readings no node took.
   */
  private async clockedAsync(fn: () => Promise<void>): Promise<void> {
    if (this.framing) return fn()
    const now = Date.now
    const perf = performance.now
    Date.now = () => {
      const t = now()
      this.before.push({ dateNow: t })
      return t
    }
    performance.now = () => {
      const t = perf.call(performance)
      this.before.push({ perfNow: t })
      return t
    }
    const loud = quiet()
    try {
      await fn()
    } finally {
      Date.now = now
      performance.now = perf
      loud()
    }
  }

  /** A socket was made: play its plan, if the story has one, as soon as its maker returns. */
  private made(n: number): void {
    const plan = this.plans.get(n)
    if (!plan) return
    this.plans.delete(n)
    queueMicrotask(() => this.clocked(() => {
      for (const e of plan) this.act(e)
    }))
  }

  private socket(n: number): FakeSocket {
    const s = this.sockets[n]
    if (!s) throw new Error(`story: no socket ${n}`)
    return s
  }

  /**
   * What `WebSocket` is while the fake is installed, for nodes that open their own (OSC). A URL
   * that doesn't parse throws as Chrome's constructor does; otherwise the socket waits, connecting,
   * for the story's events.
   */
  readonly WebSocket = ((net: FakeNet) =>
    class implements FakeSocket {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readyState = 0
      binaryType = 'blob'
      onopen: FakeSocket['onopen'] = null
      onmessage: FakeSocket['onmessage'] = null
      onerror: FakeSocket['onerror'] = null
      onclose: FakeSocket['onclose'] = null
      private readonly n: number
      constructor(url: string, protocols?: string | string[]) {
        try {
          new URL(url)
        } catch {
          throw new SyntaxError(`Failed to construct 'WebSocket': The URL '${url}' is invalid.`)
        }
        this.n = net.sockets.length
        net.sockets.push(this)
        net.calls.push(protocols === undefined ? ['socket', url, this.n] : ['socket', url, this.n, protocols])
        net.made(this.n)
      }
      send(data: Uint8Array): void {
        net.calls.push(['socketSend', this.n, Array.from(data)])
      }
      close(): void {
        net.calls.push(['socketClose', this.n])
      }
    })(this)

  /**
   * Every fetch still waiting fails, unlogged: between the grid's cases, so three's FileLoader
   * lets go of the URLs it was waiting on (its table is the page's) and the next case fetches its
   * own, as a fresh native engine does. How many it let go of: a load waiting on one of them
   * (behind Spark's workers, all busy) may fetch once it ends, so the grid asks until none.
   */
  abandonFetches(): number {
    const waiting = this.fetches.slice(this.abandoned)
    this.abandoned = this.fetches.length
    for (const f of waiting) f.reject(new TypeError('abandoned between cases'))
    return waiting.length
  }

  /** The fetches `abandonFetches` has let go of: those before it in `fetches`. */
  private abandoned = 0

  private pendingFetch(n: number) {
    const f = this.fetches[n]
    if (!f) throw new Error(`story: no fetch ${n}`)
    return f
  }

  private chatStep(n: number, step: ChatStep): void {
    const c = this.chats[n]
    if (!c) throw new Error(`story: no reply ${n}`)
    c.steps.push(step)
    c.wake?.()
  }

  /**
   * An AI Endpoint handle's `stream` (AiEndpointAdapter.ts): logs the call and yields what the
   * story sends, as the adapter yields the chat engine's events; an abort is logged as the node's.
   */
  private chatStream(id: string, messages: unknown, opts?: { signal?: AbortSignal } & Record<string, unknown>): AsyncGenerator<object, void> {
    const n = this.chats.length
    const { signal, ...rest } = opts ?? {}
    this.calls.push(['chat', id, messages, rest, n])
    const c: FakeChat = { steps: [], wake: null, aborted: false }
    this.chats.push(c)
    signal?.addEventListener('abort', () => {
      this.calls.push(['chatAbort', n])
      c.aborted = true
      c.wake?.()
    })
    return (async function* () {
      for (;;) {
        while (!c.steps.length && !c.aborted) await new Promise<void>((r) => (c.wake = r))
        const step = c.aborted ? undefined : c.steps.shift()
        if (!step || 'end' in step) return
        if ('error' in step) throw new Error(step.error)
        yield 'text' in step ? { type: 'text', text: step.text } : step.event
      }
    })()
  }

  private chatAsk(id: string, imageUrl: unknown, question: unknown, opts?: { signal?: AbortSignal } & Record<string, unknown>): Promise<string> {
    const n = this.chats.length
    const { signal, ...rest } = opts ?? {}
    this.calls.push(['ask', id, imageUrl, question, rest, n])
    const c: FakeChat = { steps: [], wake: null, aborted: false }
    this.chats.push(c)
    return new Promise<string>((resolve, reject) => {
      let text = ''
      const pump = (): void => {
        for (let step = c.steps.shift(); step; step = c.steps.shift()) {
          if ('end' in step) return resolve(text)
          if ('error' in step) return reject(new Error(step.error))
          if ('text' in step) text += step.text
        }
        c.wake = pump
      }
      c.wake = pump
      signal?.addEventListener('abort', () => {
        this.calls.push(['chatAbort', n])
        c.aborted = true
        c.wake = null
        reject(signal.reason)
      })
    })
  }

  private pendingAnswer(n: number) {
    const a = this.answers[n]
    if (!a) throw new Error(`story: no request ${n}`)
    return a
  }

  /**
   * What `fetch` is while the fake is installed: logs the call and waits for the story. An abort
   * (the node's timeout, on the story's fake timers) is logged as happening before the frame that
   * sees it, and rejects as fetch does.
   */
  readonly fetch = (input: unknown, init?: { method?: unknown; headers?: unknown; body?: unknown; signal?: AbortSignal }): Promise<unknown> => {
    // A `Request` (three's FileLoader makes one): its URL resolved against the page, its method,
    // its headers as a plain object.
    const req = input instanceof Request ? input : undefined
    const url = req ? req.url : input
    if (req && this.inlineData && req.url.startsWith('data:')) {
      const comma = req.url.indexOf(',')
      const head = req.url.slice(5, comma)
      const data = decodeURIComponent(req.url.slice(comma + 1))
      const bytes = head.endsWith(';base64') ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(data)
      return Promise.resolve(response(req.url, 200, 'OK', head.replace(/;base64$/, ''), bytes))
    }
    // ImageBitmapLoader's: a picture written into the file (`data:`) or cut from its buffer (a
    // picture blob URL), answered at once and unlogged, as the page answers its own data.
    if (!req && this.inlinePictures && typeof url === 'string' && (url.startsWith('data:') || url.startsWith('blob:image/'))) {
      if (url.startsWith('blob:image/')) {
        const blob = this.files.imageBlob(url)
        if (!blob) return Promise.reject(new TypeError('Failed to fetch'))
        return blob.arrayBuffer().then((b) => response(url, 200, 'OK', blob.type, new Uint8Array(b)))
      }
      const comma = url.indexOf(',')
      const head = url.slice(5, comma)
      const data = decodeURIComponent(url.slice(comma + 1))
      const bytes = head.endsWith(';base64') ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(data)
      return Promise.resolve(response(url, 200, 'OK', head.replace(/;base64$/, ''), bytes))
    }
    const n = this.fetches.length
    const headers = req ? Object.fromEntries(req.headers) : init?.headers
    this.calls.push(['fetch', url, req ? req.method : init?.method, headers, init?.body, n])
    const signal = init?.signal ?? req?.signal
    return new Promise((resolve, reject) => {
      this.fetches.push({ url, resolve, reject })
      signal?.addEventListener('abort', () => {
        this.before.push({ abort: n })
        reject(new DOMException('This operation was aborted', 'AbortError'))
      })
    })
  }

  /** An event the runner logs with the frame (the clock Stop read). */
  note(e: NetEvent): void {
    this.before.push(e)
  }

  /** The traffic since the last take: the recorder's, once a frame. */
  take(): { before: NetEvent[]; calls: NetCall[] } {
    if (this.unread.size) throw new Error("a file's bytes were taken before they were read")
    const out = { before: this.before, calls: this.calls }
    this.taken.push(...this.calls)
    this.before = []
    this.calls = []
    return out
  }

  /** Every call since the last reset, whether the recorder took them or not: for a test's checks. */
  history(): NetCall[] {
    return [...this.taken, ...this.calls]
  }

  /** Socket `n`, for what can't be scripted (a text frame: the recorder keeps bytes only). */
  openedSocket(n: number): FakeSocket | undefined {
    return this.sockets[n]
  }

  /** A fresh network for the next case: no connections, numbering from 0, empty logs. */
  reset(): void {
    this.voiceNow = { speaking: false, level: 0, status: '', spoken: 0, error: '' }
    this.kokoroAgreed = false
    this.cv.reset()
    this.mp.reset()
    this.ai.reset()
    this.ffmpeg.reset()
    this.recorder.reset()
    this.blobs.clear()
    this.blobLists.clear()
    this.live2d.reset()
    this.pointerState = blankPointer()
    this.pageState = blankPointer()
    this.lastPresses = 0
    this.clickedThisFrame = false
    this.lastFrameKey = undefined
    this.pads = []
    this.padsFail = null
    this.windowOpen = false
    this.geoOn = false
    this.geoNext = 0
    this.geoWatches.clear()
    this.gfx.reset()
    this.three.reset()
    this.conns.clear()
    this.publishes = []
    this.fetches = []
    this.abandoned = 0
    this.inlineData = false
    this.inlinePictures = false
    this.bitmaps.reset()
    this.answers = []
    this.chats = []
    this.agents.reset()
    this.sockets = []
    this.plans.clear()
    this.nextListener = 0
    this.before = []
    this.calls = []
    this.taken = []
    this.midi = new FakeAccess()
    this.midiAsks = []
    this.assets.clear()
    this.assetAsks = []
    this.assetRefusal = null
    this.unread.clear()
    this.rows.clear()
    this.rowsOff = false
    this.rowAsks = []
    this.decks.reset()
    this.files.reset()
    this.cameras.reset()
    this.emulators.reset()
    this.codecs.reset()
    this.images.reset()
    this.audio.reset()
    this.locals.clear()
    this.midiRefusal = null
    this.serialPick = false
    this.serialOpenFail = null
    this.serialWriteFail = null
    this.serialPort = null
    this.serialListed = []
    this.serialMade = []
    this.serialOpenFails.clear()
    this.serialHang = false
    this.kiosk = false
    this.conduyt = null
    this.conduytRounds = null
    this.bluetooth.reset()
  }

  private upsert(e: Extract<NetEvent, { conn: string }>): void {
    let c = this.conns.get(e.conn)
    if (!c) {
      c = { id: e.conn, protocol: 'mqtt', status: 'disconnected', canConnect: true, listeners: new Map(), adapter: {}, config: {} }
      c.adapter = this.adapter(c)
      this.conns.set(e.conn, c)
    }
    if (e.protocol !== undefined) c.protocol = e.protocol
    if (e.status !== undefined) c.status = e.status
    if (e.canConnect !== undefined) c.canConnect = e.canConnect
    if (e.config !== undefined) c.config = e.config
  }

  /** The adapter surface the handles forward to (services/connections/ConnectionHandle.ts). */
  private adapter(c: Conn): object {
    const calls = (): NetCall[] => this.calls
    return {
      get protocol() {
        return c.protocol
      },
      get status() {
        return c.status
      },
      canConnect: () => c.canConnect,
      onStatusChange: () => () => {},
      subscribe: (topic: unknown, qos: unknown) => {
        calls().push(['subscribe', c.id, topic, qos])
      },
      unsubscribe: (topic: unknown) => {
        calls().push(['unsubscribe', c.id, topic])
      },
      onMessage: (listener: Listener) => {
        const n = this.nextListener++
        c.listeners.set(n, listener)
        calls().push(['listen', c.id, n])
        return () => {
          calls().push(['unlisten', c.id, n])
          c.listeners.delete(n)
        }
      },
      send: (data: unknown) => {
        calls().push(['send', c.id, data])
        return Promise.resolve()
      },
      request: (opts: { method?: unknown; path?: unknown; headers?: unknown; body?: unknown }) => {
        const n = this.answers.length
        calls().push(['request', c.id, opts.method, opts.path, opts.headers, opts.body, n])
        return new Promise((resolve, reject) => this.answers.push({ resolve, reject }))
      },
      executeTemplate: (templateId: unknown, params: unknown, opts?: unknown) => {
        const n = this.answers.length
        calls().push(['template', c.id, templateId, params, opts, n])
        return new Promise((resolve, reject) => this.answers.push({ resolve, reject }))
      },
      stream: (messages: unknown, opts?: { signal?: AbortSignal } & Record<string, unknown>) => this.chatStream(c.id, messages, opts),
      // An AI Endpoint's `ask` (a picture and a question): a reply numbered with the chats,
      // answered as one is (`chatText`, then `chatEnd` resolves with the text; `chatFail` rejects);
      // its abort (Stop, delete, the node's timeout) is logged as a chat's and rejects with the
      // signal's reason, as fetch does.
      ask: (imageUrl: unknown, question: unknown, opts?: { signal?: AbortSignal } & Record<string, unknown>) => this.chatAsk(c.id, imageUrl, question, opts),
      publish: (topic: unknown, data: unknown, opts?: { qos?: unknown }) => {
        const n = this.publishes.length
        calls().push(['publish', c.id, topic, data, opts?.qos, n])
        return new Promise<void>((resolve, reject) => this.publishes.push({ resolve, reject }))
      },
    }
  }
}

/** Install a fake network the recorder can find. */
export function installFakeNet(): FakeNet {
  const net = new FakeNet()
  ;(globalThis as { __latchNet?: FakeNet }).__latchNet = net
  return net
}
