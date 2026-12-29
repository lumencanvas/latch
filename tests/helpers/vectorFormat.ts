/**
 * The files the vector recorders write and native/ replays: the TypeScript half of that contract,
 * types only. tests/helpers/vectorRecorder.ts writes node files; tests/unit/vectors/flows.test.ts
 * writes flow files. Their readers are native/crates/latch-nodes-pure/tests/vectors.rs and
 * flows.rs. Values in them are tagged JSON (`encodeValue`).
 */
import type { AgentAsk, AgentNews } from '@/services/agent/agentRun'
import type { ConduytConfig, ConduytRule } from './fakeConduyt'
import type { BleDeviceScript, BleOp } from './fakeBluetooth'
import type { PointerState } from '@/services/input/pointer'

/** `<LATCH_VECTORS>/<node type>/<test file>.json`: every case one test file ran on one type. */
export interface NodeVectorFile {
  format: number
  node: string
  source: string
  /** The zone `Date`'s local time was in while recording (IANA name, as Intl reports it). */
  timeZone: string
  /** The default locale `Intl` formatted and compared in (`Intl.NumberFormat().resolvedOptions()`). */
  locale: string
  cases: VectorCase[]
}

/** The frames one node id got between two `resetNodeState()` calls (see vectorRecorder.ts). */
export interface VectorCase {
  test: string
  nodeId: string
  /** Another node type used the id first in that span: the replay skips the case. */
  dirty: boolean
  /** A value couldn't be written as JSON: the replay skips the case. */
  opaque: boolean
  frames: VectorFrame[]
}

export interface VectorFrame {
  inputs: Record<string, unknown>
  controls: Record<string, unknown>
  dt: unknown
  t: unknown
  frame: unknown
  /** The outputs, or the error the executor threw (its message). */
  out?: Record<string, unknown>
  error?: string
  /** What `Math.random()`, `Date.now()` and `performance.now()` returned, in order. */
  random?: number[]
  dateNow?: number[]
  perfNow?: number[]
  /** The node's button presses waiting for the frame (`engine/nodePresses.ts`), which `ctx.trig`
   *  takes as a rising edge of the trigger of the same name. */
  presses?: string[]
  /** The node's actions run just before the frame (a button on its face: Choose interface…),
   *  which a native node, having no actions, takes as presses of the same name. */
  actions?: string[]
  /** Stopped and played again just before the frame: the node's state disposed, so the frame
   *  runs as Play's first (what its Stop did is in the frame's calls). */
  stopped?: true
  /**
   * The engine's frame hooks ran around the call: every lifecycle's `beginFrame` before it and
   * `endFrame` after (the outputs are as the node returned them, before `endFrame`).
   */
  hooks?: true
  /** The node's output ports with a wire (`ctx.connectedOutputs`), when any has one. */
  wired?: string[]
  /** Inputs and controls (`inputs.<port>`, `controls.<id>`) that are the very object the last
   *  frame had there, not an equal copy: `Object.is` and `!==` tell them apart. */
  same?: string[]
  /** `errorEvents.ts`, while it holds anything. */
  errors?: ErrorSnapshot
  /** Network traffic (tests/helpers/fakeNet.ts), when there was any. */
  net?: NetRecord
  /**
   * A node that ran first in the same frame, on these controls, its output fed to this one: a
   * CONDUYT Board (id `id`) whose `device` is this node's `board` input. Its clock readings come
   * first in the frame's.
   */
  companion?: { node: string; id: string; controls: Record<string, unknown> }
}

/**
 * Something that happened to the network before a frame, in a story (`node.vectors.ts`, `net`):
 * - `conn`: connection `conn` exists, with these fields changed (a new one is an MQTT connection,
 *   disconnected, that can take a dial);
 * - `drop`: the connection is gone;
 * - `arrive`: a message arrived on the connection, for every listener it has;
 * - `settle`: the case's `settle`-th publish (from 0) settled, refused with `error` if given.
 */
/** A controller in a story: its buttons' values (0..1, Standard Gamepad order) and its axes. */
export interface GamepadScript {
  id: string
  connected?: boolean
  buttons?: number[]
  axes?: number[]
}

/** A Stream Deck a story plugs in (`deckPlug`); the defaults are an MK.2's. */
export interface DeckScript {
  model?: string
  keys?: number
  /** Each key's feedback: 'lcd' and 'rgb' show colours and pictures; 'none' (a Pedal) doesn't. */
  feedback?: 'lcd' | 'rgb' | 'none'
  /** `calculateFillPanelDimensions()`: the keys' screens as one picture, or null. */
  panel?: [number, number] | null
}

/** A file's contents in a story: text (as UTF-8) or bytes; `size` may claim more, for the limits. */
export interface FileBody {
  text?: string
  bytes?: number[]
  size?: number
}

export type NetEvent =
  | { conn: string; protocol?: string; status?: 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error'; canConnect?: boolean; config?: Record<string, unknown> }
  | { drop: string }
  | { arrive: string; topic?: string; data: unknown }
  | { settle: number; error?: string }
  /**
   * Fetch n answers: a status (its text `statusText`, empty when unset), a content type (none when
   * unset) and a body, as text, as `bytes` (a .mid), or as a `file` of the repository's (a model
   * in public/samples, read where the recording is replayed).
   */
  | { respond: number; status: number; statusText?: string; contentType?: string; body: string; bytes?: never; file?: never }
  | { respond: number; status: number; statusText?: string; contentType?: string; bytes: number[]; body?: never; file?: never }
  | { respond: number; status: number; statusText?: string; contentType?: string; file: string; body?: never; bytes?: never }
  /** Fetch n rejects, with this message. */
  | { fail: number; error: string }
  /**
   * The asset library (tests/helpers/fakeNet.ts, `getAssetUrl`): `asset` scripts what an id answers
   * from now on (not logged: the answers are); `assetUrl` is an ask from the last frame answered,
   * the URL or `null` (not in the library), logged by the fake, never scripted.
   */
  | { asset: [string, string | null] }
  | { assetUrl: [string, string | null] }
  /** A worklet of LATCH's own posted this back to its node (a Looper's report), logged by the fake. */
  | { workletPost: [string, unknown] }
  /** An HDRI the host was asked for (`['hdrLoad', url, m]`) has loaded, at this size, or failed. */
  | { hdrLoaded: [number, number, number] }
  | { hdrFailed: [number, string] }
  /** Adding to the library (`uploadAsset`) fails from now on with this message; `null` mends it. */
  | { assetRefuse: string | null }
  /**
   * Picked files (tests/helpers/fakeFiles.ts), each as the story leaves it: what Open file… hands
   * over (a file, which is then on the disk too; `null`: cancelled; `{ error }`: the picker
   * fails); `handle: false` for a browser without the File System Access API, which can't read it
   * again. `disk` puts a file on the disk, changes it, makes reading it fail, or (`null`) deletes
   * it. `inPlace`: whether the browser saves in place (`showSaveFilePicker`). `savePick`: the name
   * the Save picker answers (`null`: cancelled).
   */
  | { pick: ({ name: string; handle?: boolean } & FileBody) | { error: string } | null }
  | { disk: [string, FileBody | { error: string } | null] }
  | { inPlace: boolean }
  | { savePick: string | null }
  /**
   * Store's table (`db.store`, services/data/store.ts): `storeRow` scripts a row (a value, or
   * none: `[id]`), `storeOff` makes the database fail from now on (private mode); neither is
   * logged. `storeGot` is a read from the last frame answered with the row as it stood when asked
   * (`[id, value]`, or `[id]` for none, or `failed`), logged by the fake, never scripted.
   */
  | { storeRow: [string, unknown] | [string] }
  | { storeOff: true }
  | { storeGot: [string, unknown] | [string]; failed?: true }
  /** The story's node is in flow `flow` (`flowOfNode`), from its first frame. */
  | { flow: string }
  /**
   * Stream Decks (tests/helpers/fakeStreamDeck.ts): a deck plugged in (numbered from 1), one the
   * page may already open (allowed on an earlier visit), what the chooser picks next (null:
   * cancelled), deck calls failing from now with a message (null: not), a key pressed (or
   * released, `up`) on a deck (1 unless `deck` says), and an error event on it.
   */
  | { deckPlug: DeckScript }
  | { deckAllow: number }
  | { deckPick: number | null }
  | { deckFail: string | null }
  | { deckKey: number; up?: true; deck?: number }
  | { deckError: string; deck?: number }
  /** A deck call made before this frame ended (the error's message, or null): logged by the fake
   *  in the order the calls were made, never scripted. */
  | { deckSettled: string | null }
  /** WebHID (`navigator.hid`) is there, from here: logged by the fake, never scripted. */
  | { hidOn: true }
  /** The page's localStorage as an earlier visit left it (null: no entry). */
  | { local: [string, string | null] }
  /** Fetch n was aborted: its node's timeout fired. Logged by the fake, never scripted. */
  | { abort: number }
  /** A request through an HTTP connection's handle answers with data, or refuses. */
  | { answer: number; data: unknown }
  | { refuse: number; error: string }
  /**
   * An AI Endpoint reply n (`handle.stream`): a chunk of its text, a `think` or `tool` event (which
   * no node shows), its end, or its failure with the message the adapter threw.
   */
  | { chatText: number; text: string }
  | { chatEvent: number; event: { type: 'think'; text: string } | { type: 'tool'; calls: unknown[] } }
  | { chatEnd: number }
  | { chatFail: number; error: string }
  /** News of Agent run n (tests/helpers/fakeAgents.ts). */
  | { agent: number; news: AgentNews }
  /** A node's own WebSocket n (`new WebSocket(url)`): opens, gets a binary message, errs, closes. */
  | { sockOpen: number }
  | { sockMessage: number; bytes: number[] }
  | { sockError: number }
  | { sockClose: number }
  /**
   * When socket n is made (during a frame, or by a node's timer between frames), these happen
   * at once: a handshake a frame waits on (CLASP's `connect()`), a reconnect's answer.
   */
  | { when: number; then: NetEvent[] }
  /**
   * `Date.now()` read while the network acted between frames (a CLASP client taking a WELCOME):
   * logged by the fake where it happened, never scripted.
   */
  | { dateNow: number }
  /** `performance.now()` read between frames (MIDI access refused): logged, never scripted. */
  | { perfNow: number }
  /**
   * Web MIDI. A port plugged in (or again) and unplugged, a message arriving at an input; the
   * story sets whether access requests are refused (an error name) or granted (null).
   */
  | { midiPlug: string; name: string; kind: 'input' | 'output' }
  | { midiUnplug: string }
  | { midiIn: string; bytes: number[]; timeStamp?: number }
  | { midiRefuse: string | null }
  /** Whether a microphone's next open is refused (an error name) or granted (null; the default). */
  | { micRefuse: string | null }
  /** AudioBufferService's next capture context is refused (an error name) or not (null; the default). */
  | { captureRefuse: string | null }
  /** The OpenCV service's next load fails with this message (tests/helpers/fakeCv.ts). */
  | { cvLoadFail: string }
  /** The MediaPipe service's loads fail with this message from now on, or work (null; the default)
   *  (tests/helpers/fakeMediaPipe.ts). */
  | { mpLoadFail: string | null }
  /** The MediaPipe service's next loads land this many frames on (1 unless a story says). */
  | { mpLoadFrames: number }
  /** What the MediaPipe service's cameras see from now on: each body's torso middle and size,
   *  0–1 of the image, in MediaPipe's order (none, the default). */
  | { mpBodies: Array<[number, number, number]> }
  /** The AI service's model of a task ('' its default) loaded, loading, or neither (null)
   *  (tests/helpers/fakeAi.ts); none is, unless a story says. */
  | { aiModel: [string, string, 'loaded' | 'loading' | null] }
  /** The AI service's answers land this many frames on from now (1 unless a story says). */
  | { aiLandFrames: number }
  /** The AI service's depth estimates fail with this message from now on, or work (null). */
  | { aiDepthFail: string | null }
  /** What the AI service's detectors answer from now on (YOLO's and the transformers one's), or
   *  noise again (null): tests/helpers/fakeAi.ts. */
  | { aiDetections: Array<{ label: unknown; score?: unknown; box: Record<string, unknown> }> | null }
  /** The AI service's detections fail with this message from now on, or work (null). */
  | { aiDetectFail: string | null }
  /** What the AI service's inferences answer from now on (tests/helpers/fakeAi.ts): kept for the requests after it. */
  | { aiAnswer: unknown }
  /** The AI service's inferences fail with this message from now on (null: they answer). */
  | { aiInferFail: string | null }
  /** Silero (the AI service's voice detection) fails with this message from now on (null: it answers). */
  | { vadFail: string | null }
  /** The YOLO model's download reports this percent to the newest detection's progress callback. */
  | { aiProgress: number }
  /** The AI service's answers to the last frame landed, this many, and the clocks read as they did
   *  (`Date.now()` only when read): logged by the fake, never scripted. */
  | { aiLanded: number; perfNow: number[]; dateNow?: number[] }
  /** What loading the Live2D model of this name answers from now on (tests/helpers/fakeLive2D.ts):
   *  what's in it, or the message it fails with; null for a model with nothing in it. */
  | { l2dModel: [string, import('./fakeLive2D').FakeLive2DModel | null] }
  /** Live2D views fail to be made with this message from now on, or are made (null). */
  | { l2dViewFail: string | null }
  /** The Live2D loads asked before this frame landed, this many: logged by the fake, never scripted. */
  | { l2dLanded: number }
  | { camFps: number }
  /** A story's own `<video>` (`{ $video: [w, h] }`) made, or a camera's turned: its stream's number and size. */
  | { videoMade: [number, number, number] }
  /** The story's node has an emulator (tests/helpers/fakeEmulator.ts) for this system; a game
   *  running or not; what it draws on (its size, or null for nothing); whether it has sound. */
  | { emulator: string }
  /** WebCodecs (tests/helpers/fakeCodecs.ts): the encoder's config not supported; frames waiting
   *  to encode; an encoded chunk's length. Logged, as the replay answers them. */
  | { codecUnsupported: boolean }
  | { encodeQueue: number }
  | { encodedSize: number }
  | { encodeError: boolean }
  /** Logged, not scripted: decoder n made frame k (its size); encoder n made a chunk (its type,
   *  timestamp and length); decoder n failed (and is closed). */
  | { codecFrame: [number, number, number, number] }
  | { codecChunk: [number, string, number, number] }
  | { codecError: number }
  | { emuReady: boolean }
  | { emuCanvas: [number, number] | null }
  | { emuAudio: boolean }
  /** What a video file's URL plays as (tests/helpers/fakeCamera.ts): its length in seconds and
   *  size, or null for one that fails to load. Not logged: the loads are. */
  | { videoFile: [string, [number, number, number] | null] }
  /** This many seconds of playing pass for every video file playing (not logged: the ticks are). */
  | { videoPlayed: number }
  /** Logged, not scripted: file video n loaded (its length and size), or failed to. */
  | { videoLoaded: [number, number, number, number] }
  | { videoFailed: number }
  /** Logged, not scripted: file video n played on to this time, and whether it's paused now. */
  | { videoTick: [number, number, boolean] }
  /** The MediaPipe service's loads landed before this frame, this many: logged by the fake, never scripted. */
  | { mpLanded: number }
  /** The OpenCV service's answers to the last frame landed, this many (a load's among them):
   *  logged by the fake, never scripted. */
  | { cvLanded: number }
  /** The page's MIDI request settled (at the start of the frame after it): logged, never scripted. */
  | { midiReady: true }
  /** Web MIDI exists on this page: the stories' fake (logged at a story's start, never scripted). */
  | { midiOn: true }
  | { midiRefused: string; message: string }
  /**
   * Web Serial. Whether the user picks a port at the next chooser (else it's cancelled), whether
   * the next opens and writes fail (with this message); bytes arriving on the open port, and its
   * stream ending (done when `serialEnd` is null, else a read failing with an error of that name).
   */
  /** Web Serial exists on this page: the stories' fake (logged at a story's start, never scripted). */
  | { serialOn: true }
  | { serialPick: boolean }
  /**
   * The ports the page may already use (`getPorts()`), numbered from 1 in the story: a script
   * lists a new one (its USB ids, whether it has `setSignals`, whether something else on the page
   * has it open already), a number keeps one listed before
   * (one left out is unplugged). The chooser picks a listed one by number. Their calls are
   * logged with the number (`serialPort*`).
   */
  | { serialPorts: Array<number | { usb?: string; signals?: boolean; open?: boolean }> }
  | { serialPick: number }
  /** Opens fail with this message from now on: every port's, or the listed port `port`'s. */
  | { serialOpenFail: string | null; port?: number }
  | { serialWriteFail: string | null }
  /** Writes to listed ports never finish (a stuck interface), until their writer is aborted. */
  | { serialWriteHang: boolean }
  /** Kiosk mode (`isKioskRunning()`): nodes may reopen the devices they remember. */
  | { kiosk: boolean }
  | { serialData: number[] }
  | { serialEnd: string | null; message?: string }
  /**
   * A CONDUYT board behind the serial port (tests/helpers/fakeConduyt.ts), which answers what the
   * host writes before each frame, its answers logged as `serialData`. These script it and are
   * never logged: its capabilities, whether it answers, rules NAKing commands (null clears them), a
   * pin's value, what a module's read answers, an event it sends unasked (`[type, ...payload]`), and
   * how many rounds of answers it gives before a frame (unset: until the host stops writing).
   */
  /**
   * Web Bluetooth. Scripted and not logged (their effects are, in the calls' outcomes): a device in
   * range, what the next chooser picks (null: cancelled), calls of one kind failing from now on
   * (null: working again). Logged: Web Bluetooth exists on this page (at a story's start), a
   * notification arriving, a link dropping.
   */
  | { bleDevice: BleDeviceScript }
  | { blePick: string | null }
  | { bleFail: BleOp; error: [string, string] | null }
  /** GATT operations settle this many ms after they're asked (null: at once). */
  | { bleLatency: number | null }
  /**
   * What `navigator.getGamepads()` lists from here: a slot per entry, a controller or empty
   * (not logged: each call's list is).
   */
  | { gamepads: Array<GamepadScript | null> }
  /** The machine's camera from here: its size, or none (`null`, as at the start of a story). */
  | { camera: [number, number] | null }
  /** The cameras running are this size from here: a phone turned on its side (logged as each `videoMade`). */
  | { cameraTurned: [number, number] }
  /** Asking for the camera fails from here with this `[name, message]` (a refused permission), or not. */
  | { cameraFail: [string, string] | null }
  /**
   * What a person picks when a node asks to share the screen (`getDisplayMedia`), from then on:
   * its size, what it is (`displaySurface`: monitor, window or browser) and whether its sound is
   * shared too; none (the default) is a refusal.
   */
  | { display: [number, number, string, boolean] | null }
  /** How the next ask to share the screen fails, `[name, message]` of its `DOMException`. */
  | { displayFail: [string, string] }
  /** The shared screen's own Stop sharing (the browser's bar): every live share's tracks end. */
  | { displayEnded: true }
  /** Logged, not scripted: share n's tracks ended by themselves (`displayEnded`). */
  | { displayEnd: number }
  /**
   * Picture load n (tests/helpers/fakeImage.ts) settles before this frame: loaded at `[w, h]`
   * (`load`), or not (`error`).
   */
  | { imageLoad: number; size: [number, number] }
  | { imageFail: number }
  /**
   * Logged, not scripted: a `createImageBitmap` of the last frame's (tests/helpers/fakeBitmaps.ts),
   * settled before this one: numbered in the order of its blob's bytes, its type and length, and
   * decoded at `[w, h]` or not.
   */
  | { bitmapLoad: number; type: string; bytes: number; size: [number, number] }
  | { bitmapFail: number; type: string; bytes: number }
  /**
   * Logged, not scripted: the pictures given an empty URL in the last frame fired their `error`
   * (queued as the URL was set; tests/helpers/fakeImage.ts).
   */
  | { emptyImagesFailed: true }
  /** `getGamepads()` throwing from here (a page whose permissions policy forbids it), or not. */
  | { gamepadsFail: [string, string] | null }
  /** How a node's voice made as samples is going from here (nothing said: silent), and whether Kokoro was agreed to. */
  | { voiceNow: { speaking: boolean; level: number; status: string; spoken: number; error: string } }
  | { kokoroAgreed: boolean }
  /** What the other apps share from here (Syphon, Spout), by its size, or nothing; and why sharing fails, or not. */
  | { sharedPicture: [number, number] | null }
  | { shareFail: string | null }
  /** Whether an Output Window's window is open from here (not logged: each query's answer is). */
  | { outputWindowOpen: boolean }
  /**
   * A Blob for `{ $blob: name }` inputs (an upstream recording's take, an FFmpeg result): its type
   * and bytes, made once so every frame given it gets the same one (not logged: inputs write it).
   */
  | { blob: [string, string, number[]] }
  /**
   * ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts), each sticky: the frames its answers take to land,
   * what a run's log says of its inputs, loads failing with a message, runs crashing with one, or
   * exiting with a code and log lines (null mends each). Progress fires at every live instance.
   */
  | { ffmpegLandFrames: number }
  | { ffmpegMedia: { duration: number; video: [string, number, number, number] | null; audio: string | null; frames: number } | null }
  | { ffmpegLoadFail: string | null }
  | { ffmpegCrash: string | null }
  | { ffmpegExit: [number, string[]] | null }
  | { ffmpegProgress: number }
  /**
   * Logged, not scripted: how many of ffmpeg.wasm's answers landed as the frame began, and the
   * `Date.now()` readings of what they set going (a zip's times), when there were any.
   */
  | { ffLanded: number; dateNow?: number[] }
  /**
   * The recorder (tests/helpers/fakeRecorder.ts), each sticky: the types MediaRecorder takes
   * (Chrome 150's until set), and the next recorder made throwing this `NotSupportedError`.
   */
  | { recTypes: string[] }
  | { recFail: string | null }
  /**
   * Logged, not scripted: how many of the recorder's files (a take's, a frame's PNG) landed as the
   * frame began, and the `Date.now()` readings of what they set going, when there were any.
   */
  | { recLanded: number; dateNow?: number[] }
  /** Logged, not scripted: the `Date.now()` readings of what Stop set going (a take finished), when there were any. */
  | { stopDateNow: number[] }
  /** The clock a WAV take's file read as it was made, before the frame (Record Audio). */
  | { pcmDates: number[] }
  /** A `deviceorientation` event on the window: its angles (null where unknown) and Safari's compass heading. */
  | { deviceOrientation: { alpha: number | null; beta: number | null; gamma: number | null; webkitCompassHeading?: number } }
  /** A `devicemotion` event on the window: each of its readings an `{ x, y, z }` / `{ alpha, beta, gamma }`, or null. */
  | {
      deviceMotion: {
        acceleration: { x: number | null; y: number | null; z: number | null } | null
        accelerationIncludingGravity: { x: number | null; y: number | null; z: number | null } | null
        rotationRate: { alpha: number | null; beta: number | null; gamma: number | null } | null
      }
    }
  /** Whether the page has geolocation (`navigator.geolocation`) from here: none until a story says. */
  | { geoOn: boolean }
  /** A position fix reaching every watch (`watchPosition`'s success callback), in the order they started. */
  | { geoFix: { latitude: number; longitude: number; accuracy: number; altitude: number | null; speed: number | null } }
  /** A `GeolocationPositionError` of this code reaching every watch (1 denied, 2 unavailable, 3 timed out). */
  | { geoError: number }
  /**
   * The output pointer (`getPointer()`: over Main Output and output windows) from here: these
   * fields changed, the others as they were. Logged, so the replay's host holds the same.
   */
  | { pointer: Partial<PointerState> }
  /** The whole-window pointer (`getPagePointer()`), the same way. */
  | { pagePointer: Partial<PointerState> }
  /** A `keydown` (repeats too) or `keyup` on the window with this `key`, or the window losing focus. Logged. */
  | { keyDown: string }
  | { keyUp: string }
  | { windowBlur: true }
  /**
   * A texture from upstream, `[name, width, height]`: `{ $texture: name }` in inputs. A render's
   * output (a shader's, a Webcam's), or with `'image'` an image's (a Webcam Snapshot's): uploaded
   * once, and again at each `textureUpload`, which moves its `version`.
   */
  | { texture: [string, number, number] | [string, number, number, 'image' | 'video'] }
  | { textureUpload: string }
  /** The renderer's next shader compile fails with this message (or doesn't, `null`). */
  | { gfxCompileFail: string | null }
  /** The renderer's GL context lost from here (renders answer `null`), or back. */
  | { gfxLost: boolean }
  /** The next pixel read started lands this many polls later than the one after it (the GPU slow). */
  | { gfxReadLate: number }
  /**
   * What the next pixel read started holds, instead of the fake's noise: every pixel `fill`, then
   * each spot's `[x, y, r, g, b, a]` (x from the left, y from the bottom row, as GL reads).
   */
  | { gfxPixels: { fill: [number, number, number, number]; spots?: Array<[number, number, number, number, number, number]> } }
  | { bleOn: true }
  /** A device handed to the node on a wire (`$bleDevice`): what the host knows of it. */
  | { bleKnown: { id: string; name: string | null } }
  | { bleNotify: string; char: string; bytes: number[] }
  | { bleDrop: string }
  | { conduyt: ConduytConfig }
  | { conduytSilent: boolean }
  | { conduytRule: ConduytRule | null }
  | { conduytPin: number; value: number }
  | { conduytModule: string; data: number[] }
  | { conduytStream: number; data: number[] }
  | { conduytPush: number[] }
  | { conduytRounds: number | null }

/**
 * Something a node did with a connection during a frame. Listeners and publishes are numbered from
 * 0 in each case, in the order they were made.
 */
export type NetCall =
  /** Audio (tests/helpers/fakeAudio.ts): graph nodes made, wired, set and disposed, and bellows' kernel's messages. */
  | ['audioNew', string, string, unknown]
  | ['audioConnect', string, string, number, number]
  | ['audioDisconnect', string, string | null]
  | ['audioSet', string, string, unknown]
  /** A source's `start()` or `stop()`. */
  | ['audioCall', string, string]
  /** A Player's `start` or `restart`, with the offset given (`null` for none). */
  | ['audioCall', string, string, number | null]
  /** A message posted to a worklet node's port. */
  | ['audioPost', string, unknown]
  | ['audioDispose', string]
  /** An analysis node read (an FFT's bins, a meter's level), as fakeAudio.ts reads it. */
  | ['audioRead', string]
  /** A file handed to `decodeAudioData`: its length in bytes, their FNV-1a, the rate (fakeDecode.ts). */
  | ['audioDecode', number, number, number]
  /** A microphone opened on a device (refused with the error named, or null), and a device's closed. */
  | ['micOpen', string, string, string | null]
  | ['micClose', string]
  | ['kernel', unknown]
  | ['dial', string]
  | ['subscribe', string, unknown, unknown]
  | ['unsubscribe', string, unknown]
  | ['listen', string, number]
  | ['unlisten', string, number]
  | ['publish', string, unknown, unknown, unknown, number]
  /** A WebSocket handle's `send(data)`. */
  | ['send', string, unknown]
  /**
   * `new WebSocket(url)` by a node itself (OSC, CLASP); such sockets number apart. The
   * subprotocols, when the node asks for any (CLASP: `"clasp"`), come fourth.
   */
  | ['socket', string, number]
  | ['socket', string, number, unknown]
  /** A binary frame sent on socket n, as bytes. */
  | ['socketSend', number, number[]]
  /** Socket n closed by its node (handlers removed first). */
  | ['socketClose', number]
  /** `fetch(url, init)`: url, method, headers and body as fetch got them; fetches number apart. */
  | ['fetch', unknown, unknown, unknown, unknown, number]
  /** An HTTP handle's `request(method, path, headers, body)`; handle requests number apart. */
  | ['request', string, unknown, unknown, unknown, unknown, number]
  /** An AI Endpoint's `ask(imageUrl, question, opts)` (its signal left out), a reply numbered with the chats. */
  | ['ask', string, unknown, unknown, unknown, number]
  /** An HTTP handle's `executeTemplate(templateId, params, opts)`. */
  | ['template', string, unknown, unknown, unknown, number]
  /**
   * An AI Endpoint handle's `stream(messages, opts)`, its options without the abort signal;
   * replies number apart. Then `chatAbort` when the node aborts it.
   */
  | ['chat', string, unknown, unknown, number]
  | ['chatAbort', number]
  /** An Agent's run started, and stopped (tests/helpers/fakeAgents.ts). */
  | ['agentStart', Omit<AgentAsk, 'brain'> & { brain: unknown }, number]
  | ['agentStop', number]
  /** `navigator.requestMIDIAccess()`: once per page, unless refused. */
  | ['midiAccess']
  /** `output.send(bytes, at)` on the port with this id (sent only when it's plugged in). */
  | ['midiSend', string, number[]]
  | ['midiSend', string, number[], number]
  /** `navigator.serial.requestPort()`: the chooser. */
  | ['serialRequest']
  /** `port.open({ baudRate })`, as given. */
  | ['serialOpen', unknown]
  /** A writer's `write(bytes)`. */
  | ['serialWrite', number[]]
  /** The port's reader cancelled (the node let go of the port). */
  | ['serialClose']
  /** `navigator.serial.getPorts()`: the listed ports, `[number, usb ids or null, open]` each. */
  | ['serialPorts', Array<[number, string | null, boolean]>]
  /** A listed port's `open(options)`, as given. */
  | ['serialPortOpen', number, unknown]
  /** A write on a listed port's writer. */
  | ['serialPortWrite', number, number[]]
  /** A listed port's `setSignals(signals)`. */
  | ['serialPortSignals', number, unknown]
  /** Its writer's `close()` (which waits for what's queued), and `abort()` (which drops it). */
  | ['serialPortFlush', number]
  | ['serialPortAbort', number]
  /** The port's `close()`. */
  | ['serialPortClose', number]
  /**
   * Web Bluetooth (tests/helpers/fakeBluetooth.ts): each promise with how it settled, last
   * (`{ ok: value }` or `{ error: [name, message] }`), so the replay answers native calls with it.
   */
  | ['bleRequest', unknown, unknown]
  | ['bleGetDevices', unknown]
  | ['bleForget', string, unknown]
  | ['bleConnect', string, unknown]
  /** `gatt.disconnect()` (no promise). */
  | ['bleDisconnect', string]
  | ['bleService', string, unknown, unknown]
  | ['bleServices', string, unknown]
  | ['bleCharacteristic', string, string, unknown, unknown]
  | ['bleCharacteristics', string, string, unknown]
  | ['bleRead', string, string, string, unknown]
  /** `writeValue` (any write the characteristic has), `…WithResponse`, `…WithoutResponse`. */
  | ['bleWrite' | 'bleWriteWithResponse' | 'bleWriteNoResponse', string, string, string, number[], unknown]
  | ['bleNotifyStart' | 'bleNotifyStop', string, string, string, unknown]
  /** A GATT operation logged `{ later: n }` settling: in the frame it lands in, ahead of the rest. */
  | ['bleAnswer', number, unknown]
  /** `navigator.getGamepads()`: the list it gave (`{ ok }`) or what it threw (`{ error }`). */
  | ['getGamepads', unknown]
  /**
   * ffmpeg.wasm, each call with its instance's number: `load()`, `terminate()`, a file written
   * (its name, size and FNV-1a), `exec(args)`, `listDir(path)`, a file read, a file deleted.
   */
  | ['ffLoad', number]
  | ['ffTerminate', number]
  | ['ffWrite', number, string, number, number]
  | ['ffExec', number, string[]]
  | ['ffList', number, string]
  | ['ffRead', number, string]
  | ['ffDelete', number, string]
  /**
   * A recorder made (fakeRecorder.ts): the take's number, then the type and video bit rate it was
   * asked for (null where not), its canvas's frame rate, size and what was drawn on it since it
   * was last taken (null with no canvas), and its audio tracks' nodes. Then `stop()`, with what
   * was drawn on the canvas during the take, and whether a button's action stopped it (its file
   * then comes at once, not as the next frame begins).
   */
  | ['recStart', number, { mime: string | null; bps: number | null; video: { fps: number | null; w: number; h: number; ops: unknown[] } | null; audio: string[] }]
  | ['recStop', number, unknown[] | null, boolean]
  /** `navigator.geolocation.watchPosition(…, options)`: the watch's id, then `enableHighAccuracy`, `maximumAge` and `timeout`. */
  | ['geoWatch', number, boolean, number | null, number | null]
  /** `navigator.geolocation.clearWatch(id)`. */
  | ['geoClear', number]
  /**
   * A shader compiled (`compileShader`): its fragment source's hash (`sourceHash`), the error it
   * failed with or `null`, then what else it was given: the custom vertex source's hash (`null` for
   * the default), Shadertoy mode as `if` reads it, and each uniform definition as
   * `[name, type, default, count]` (those two raw, `undefined` where absent).
   */
  | ['gfxCompile', string, string | null, { vertex: string | null; shadertoy: boolean; defs: [string, string, unknown, unknown][] }]
  /** An effect material made (`compileEffectShader`, once per key): the key, the source's hash, and `null` (the browser's never fails). */
  | ['gfxEffect', string, string, string | null]
  /**
   * A render under a render id: the output size, the renderer's time, `iFrame` and `iMouse` as it
   * set them (all but the size absent while the context is lost), the node's uniforms
   * (`[name, type, value]`, a sampler's value a texture or `null`), and the texture it answered.
   * For an effect material, the size and `material` instead: its uniforms as WebGL takes them.
   */
  | ['gfxRender', string, unknown, unknown]
  /** A render id's targets freed (`disposeVisualNode`, the visual GC). */
  | ['gfxFree', string]
  /** `deleteRenderTarget(id)`: every target whose key starts `${id}_` freed (Frame Delay's ring). */
  | ['gfxDelete', string]
  /** `createAsyncReader(webgl, w, h)`: a pixel reader, numbered from 1 in each case, and its size. */
  | ['gfxReader', number, number, number]
  /** `reader.read(target)`: the target asked for (ignored while a read is in flight). */
  | ['gfxRead', number, unknown]
  /** `reader.poll()`: the bytes of a read that landed (RGBA, bottom row first), or `null`. */
  | ['gfxPoll', number, Uint8Array | null]
  /** `reader.dispose()`. */
  | ['gfxReaderFree', number]
  /**
   * An overlay's canvas uploaded (`createTexture` or `updateTexture`): its texture, its size, and
   * what was done to it since its last upload, as made (tests/helpers/fakeCanvas.ts): calls
   * `[name, ...args]`, property sets `['set', name, value]`, size sets `['width' | 'height', value]`.
   */
  | ['gfxCanvas', unknown, { w: number; h: number; ops: unknown[][] }]
  /** A script's canvas drawn into another: what was done to it since it was last taken. */
  | ['gfxCanvasDrawn', unknown, { w: number; h: number; ops: unknown[][] }]
  /**
   * A drawn canvas read back (`getImageData` on a canvas holding no texture): the read's number in
   * the case, what was done to the canvas since it was last taken (as `gfxCanvas` logs it), and the
   * rectangle read, `[x, y, w, h]` with both sides positive, or the message of a read the browser
   * refused (its arguments). Its pixels are noise from the number.
   */
  | ['gfxCanvasRead', number, unknown[][], [number, number, number, number] | string]
  /**
   * A texture of pixels made on the CPU (`createDataTexture`, LUT FX's table): the texture, its
   * size, and its pixels' hash (`bytesHash`, FNV-1a over the RGBA bytes).
   */
  | ['gfxDataTexture', unknown, { w: number; h: number; pixels: string }]
  /**
   * A three.js draw (fakeThree.ts): the texture it made, then where it drew (a render target's
   * name, size and depth, or `null` for the canvas), its size, the renderer's tone mapping,
   * exposure, shadow map and output colour space, and the scene and camera described.
   */
  | ['threeRender', unknown, Record<string, unknown>]
  /** The last draw's depth as a picture (`DepthPicture`): its texture, its size, and the distance it is black at. */
  | ['threeDepth', unknown, { size: [number, number]; range: number }]
  /**
   * A PMREM (Environment 3D's light) made from a scene or an HDRI (fakeThree.ts), numbered from 1
   * in the case, and let go of; an HDRI asked for, numbered from 0, and its texture let go of.
   */
  | ['threeEnv', number, { from: unknown; size: number; sigma?: number; near?: number; far?: number }]
  | ['threeEnvFree', number]
  | ['hdrLoad', string, number]
  | ['hdrFree', number]
  /** A camera frame uploaded into a texture (fakeGfx's `uploadVideo`): the `<video>` and its size. */
  | ['gfxVideo', unknown, { w: number; h: number; video: string }]
  /**
   * `getUserMedia({ video })` (tests/helpers/fakeCamera.ts): the ideal size and device asked for
   * (`exact`: the device asked for exactly), and the stream's number and size or what was thrown.
   */
  | ['camOpen', { w: unknown; h: unknown; device: unknown; exact: boolean }, { ok: [number, number, number] } | { error: [string, string] }]
  /** A camera stream's track stopped. */
  | ['camClose', number]
  /** Asking to share the screen (`getDisplayMedia`), and how it went: the share's number, size, surface and whether its sound came too. */
  | ['displayOpen', { ok: [number, number, number, string, boolean] } | { error: [string, string] }]
  /** A share's tracks stopped. */
  | ['displayClose', number]
  /**
   * `img.src = url` (tests/helpers/fakeImage.ts): load n, the URL as set and the element's
   * `crossOrigin` as Chrome reflects it.
   */
  | ['imgSrc', number, string, string | null]
  /** A texture made of a loaded picture (`createTexture(img, owner)`): its size and the picture. */
  | ['gfxImage', unknown, { w: number; h: number; image: string }]
  /** Such a texture's `dispose()`. */
  | ['gfxDispose', unknown]
  /** The OpenCV service asked to load opencv.js (tests/helpers/fakeCv.ts). */
  | ['cvLoad']
  /** The MediaPipe service asked the library for a task (`createFromOptions`; tests/helpers/fakeMediaPipe.ts). */
  | ['mpLoad', 'audio' | 'pose' | 'face' | 'hand' | 'gesture' | 'object' | 'segmentation']
  /** A task closed (a frame's time gone back resets it) and a task's options set (Max People). */
  | ['mpClose', 'audio' | 'pose' | 'face' | 'hand' | 'gesture' | 'object' | 'segmentation']
  | ['mpSetOptions', 'pose', number]
  /** The pose landmarker asked to look: the look's number, the `<video>`, the frame time it was
   *  given (made to rise), how many it looks for and how many bodies it found. */
  | ['mpDetectPose', number, string, number, number, number]
  /** The face and hand landmarkers asked to look, as the pose's: how many faces or hands found. */
  | ['mpDetectFace', number, string, number, number]
  | ['mpDetectHands', number, string, number, number]
  /** A gesture recognizer's look, as a hand landmarker's. */
  | ['mpRecognizeGestures', number, string, number, number]
  /** The object detector's look, as the landmarkers': how many objects it found. */
  | ['mpDetectObjects', number, string, number, number]
  /** The segmenter's look: the mask's size and its bytes' hash (the mask is a handle, `mp-mask#<n>`). */
  | ['mpSegment', number, string, number, number, number, string]
  /**
   * The MediaPipe service's audio classifier asked to classify: the request's number, the samples'
   * count, their rate and their bytes' FNV-1a, and the categories it answered, highest first.
   */
  | ['mpClassifyAudio', number, number, number, string, Array<{ categoryName: string; score: number }>]
  /**
   * AudioBufferService's own context made (refused with the error named, or null), the stream it
   * listens to joined (its node), and closed (tests/helpers/fakeAudio.ts).
   */
  | ['captureNew', number, string | null]
  | ['captureSource', number, string]
  | ['captureClose', number]
  /**
   * A frame sent to the OpenCV worker: the request's number, the node, the op and its params, the
   * frame (the texture read back and the size read), and the answer (the frame's size and bytes'
   * FNV-1a, and the op's outputs; or the error).
   */
  | ['cvProcess', number, string, string, unknown, [string, number, number], { width: number; height: number; hash: string; extra: unknown } | { error: string }]
  /** The AI service (tests/helpers/fakeAi.ts): a depth estimate, its number, the model, what was
   *  read and its size, and the answer's hash or its error. */
  | ['aiDepth', number, string, string, number, number, string | { error: string }]
  /** A detection asked (tests/helpers/fakeAi.ts): its number, YOLO's or the transformers one's,
   *  the model, threshold and IoU (null for the transformers one), the texture read, its size, and
   *  the boxes answered or the error. */
  | ['aiDetect', number, 'yolo' | 'objects', string, unknown, unknown, string, number, number, unknown]
  | ['aiInfer', number, string, string, string, unknown[], unknown]
  /** The node's emulator (tests/helpers/fakeEmulator.ts): its component's Load, Stop or Reset; an
   *  input injected (seat, index, value); torn down. */
  | ['emuCall', 'start' | 'stop' | 'reset']
  /** WebCodecs (tests/helpers/fakeCodecs.ts): codec n made; its config; a chunk to decode (type,
   *  timestamp, bytes); a frame to encode (and whether as a key frame); reset; closed; a config
   *  asked about; frame k made from a canvas (its size, what was drawn on it, its timestamp). */
  | ['codecNew', number, 'decoder' | 'encoder']
  /** A canvas captured as a stream (tests/helpers/fakeCamera.ts): its number (with the cameras'),
   *  the frame rate asked for and its size then; the stream's track stopped. */
  | ['canvasCapture', number, unknown, number, number]
  | ['canvasCaptureStop', number]
  | ['codecConfigure', number, Record<string, unknown>]
  | ['codecDecode', number, string, number, number[]]
  | ['codecEncode', number, unknown, boolean]
  | ['codecReset', number]
  | ['codecClose', number]
  | ['codecSupported', Record<string, unknown>]
  | ['frameNew', number, { w: number; h: number; ops: unknown[] }, number]
  | ['emuInput', number, number, number]
  | ['emuTeardown']
  /** A `<video>` given a file (tests/helpers/fakeCamera.ts): its number, the URL and the properties
   *  set before (`loop`, `playbackRate`, `volume`, `muted`); closed as its `src` is emptied; its
   *  `play()` or `pause()`; a property or `currentTime` written. */
  | ['videoOpen', number, string, { loop: boolean; playbackRate: number; volume: number; muted: boolean }]
  | ['videoClose', number]
  | ['videoCall', number, 'play' | 'pause']
  | ['videoSet', number, string, unknown]
  /** Worker call `n` cancelled (Split Stems' separation, aborted on Stop and deletion). */
  | ['aiCancel', number]
  /** Silero asked (tests/helpers/fakeAi.ts): its number, the stream (by first use in the case), the
   *  frames' samples as `{ samples, hash }`, and each frame's probability or the error. */
  | ['aiVad', number, number, { samples: number; hash: string }, unknown]
  /** A stream's Silero state freed. */
  | ['aiVadRelease', number]
  /** A Live2D view made (tests/helpers/fakeLive2D.ts): its number and size, or the error it threw. */
  | ['l2dView', number, number, number]
  | ['l2dView', number, number, number, { error: string }]
  /** A view's load: the view, the load's number, the model's name and its .model3.json's hash. */
  | ['l2dLoad', number, number, string, string]
  /** A view's motion played: the group and the one in it (null: any). */
  | ['l2dPlay', number, string, number | null]
  /** A view's expression set (null: cleared). */
  | ['l2dExpression', number, string | null]
  /** A view moved on and drawn: dt, the parameter values, mouth, where it looks, blink, breath,
   *  idle, then zoom, x and y. */
  | ['l2dFrame', number, number, Array<[string, number]>, number, [number, number], boolean, boolean, boolean, number, number, number]
  /** A view's model let go of (`unload`). */
  | ['l2dUnload', number]
  /** A view freed. */
  | ['l2dDispose', number]
  /**
   * `assetStorageManager.getAssetUrl(id)`: the library asked for a file. The answer comes after
   * the frame, as IndexedDB's does, logged before the next (`assetUrl` event).
   */
  | ['assetUrl', string]
  /**
   * A file added to the library (`assetStorageManager.uploadAsset(file)`): its name, type and
   * bytes. It lands at once, or fails as `assetRefuse` says.
   */
  | ['assetAdd', string, string, number[]]
  /** A download (`saveFile(blob, name)`, services/capture/recorder.ts): its name and bytes. */
  | ['saveFile', string, number[]]
  /** Open file…'s picker (`fileOpen`), offering these extensions (none: any file). */
  | ['fileOpen', string[]]
  /** A picked file read again through its handle (`getFile()`: Reload, and a save in place first). */
  | ['fileRead', string]
  /** The Save picker (`showSaveFilePicker`), suggesting this name. */
  | ['savePick', string]
  /** A picked file written in place: its name and bytes. */
  | ['fileWrite', string, number[]]
  /** `URL.revokeObjectURL` of a picked file's URL (`blob:latch/<n>` in the stories). */
  | ['urlRevoke', string]
  /**
   * Store's table: `db.store.get(id)`, answered after the frame (`storeGot` event); `put` with the
   * value (its row's scope and key are in the id; its time is the page's own); `delete`.
   */
  | ['storeGet', string]
  | ['storePut', string, unknown]
  | ['storeDelete', string]
  /**
   * Stream Decks: the chooser (`requestStreamDecks`), the listing of decks the page may open
   * (`getStreamDecks`), and each handle's calls, handles numbered from 1 as the library gives
   * them out: a key's colour (`fillKeyColor(key, r, g, b)`), a picture over the keys (its byte
   * count and FNV-1a), `clearPanel`, `close`.
   */
  | ['deckRequest']
  | ['deckList']
  | ['deckKeyColor', number, number, number, number, number]
  | ['deckPanel', number, number, string]
  | ['deckClear', number]
  | ['deckClose', number]
  /** `localStorage.setItem(key, value)`. */
  | ['localSet', string, string]
  /** `printToConsole(line, value)`: a Console node's print, `[label]` and the value. */
  | ['consoleLog', string, unknown]
  /** `updateOutputSurface(id, texture)`: an output's texture this frame, or `null` for none. */
  | ['outputSurface', string, unknown]
  /** `playVoice(node, ask)`: what a node asks of its voice made as samples in a frame. */
  | ['voice', string, Record<string, unknown>]
  /** That voice let go of: the system voice picked, Stop, deletion. */
  | ['voiceDrop', string]
  /** `sharePicture(node, ask, texture)` (Syphon / Spout Out), and what was wrong. */
  | ['sharePicture', string, { name: string; flip: boolean } | null, unknown, string | null]
  /** `sharedPicture(node, ask)` (Syphon / Spout In), and its answer: the picture's `video#n` and size, or what was wrong. */
  | ['sharedPicture', string, { source: string; flip: boolean } | null, [number, number, number] | string | null]
  /** `isOutputWindowOpen(id)`, and its answer. */
  | ['outputWindowOpen', string, boolean]
  /** `holdScreenAwake()` (`true`) and its release (`false`). */
  | ['screenAwake', boolean]
  /** `acquirePagePointer()` (`true`) and its release (`false`). */
  | ['pagePointer', boolean]

/** A frame's traffic, values tagged: what happened before it, and what the node did. */
export interface NetRecord {
  before?: NetEvent[]
  calls?: NetCall[]
}

/** What `errorEvents.ts` holds: the run start, the recent events and the current errors. */
export interface ErrorSnapshot {
  runStart: number
  recent: Array<{ seq: number; nodeId: string; node: string; type: string; message: string | null }>
  current: Array<[string, { message: string; node: string; type: string }]>
}

/** `<LATCH_VECTORS>/_flows/<name>.json`: one flow run frame by frame through the engine. */
export interface FlowVectorFile {
  format: number
  name: string
  source: string
  /** The flow file as loaded, its `testScript` included. */
  doc: unknown
  /** `Date.now()` is this plus the frame clock, rounded down. */
  dateOrigin: number
  /** The zone `Date`'s local time was in while recording (IANA name, as Intl reports it). */
  timeZone: string
  /** The default locale `Intl` formatted and compared in. */
  locale: string
  frames: FlowFrame[]
}

export interface FlowFrame {
  /** The clock reading the frame ran at, in ms. */
  now: number
  /** Each recorded node's outputs (tagged), or null for none yet. */
  outputs: Record<string, Record<string, unknown> | null>
  /** Each recorded node's error badge, where it has one. */
  errors?: Record<string, string>
  /** Every `Math.random()` of the frame, in the order nodes drew them. */
  random?: number[]
  /** The script steps applied before the frame. */
  script?: RecordedStep[]
  /**
   * How many Store reads had settled before the frame, where that changed (the recorder has no
   * IndexedDB: each read fails, some ticks after it's made).
   */
  storeSettled?: number
}

/**
 * A `testScript` step in a flow file: before frame `frame`, set an override, clear one or a node's,
 * clear them all, Stop and Play, or edit the running flow (its nodes and edges replaced, as the
 * editor's updateGraph does).
 */
export type ScriptStep =
  | { frame: number; set: [string, string, unknown] }
  | { frame: number; clear: [string] | [string, string] }
  | { frame: number; clearAll: true }
  | { frame: number; restart: true }
  | { frame: number; graph: { nodes: unknown[]; edges: unknown[] } }

/**
 * A step as the record keeps it: the script's shape without its frame, a set value tagged, an
 * edit's graph as the load normalized it (the whole document).
 */
export type RecordedStep =
  | { set: [string, string, unknown] }
  | { clear: [string] | [string, string] }
  | { clearAll: true }
  | { restart: true }
  | { graph: unknown }

/** How a scripted `fetch` answers in an adapter case. */
export type AdapterReply =
  | { status: number; contentType?: string; body: string }
  | { fail: string }
  | { timeout: true }

/** One call into a connection adapter, as `<Adapter>.vectors.ts` gives it. */
export interface AdapterCase {
  /** The connection's saved config. */
  config: Record<string, unknown>
  /** Whether it is connected when called (default true). */
  connected?: boolean
  /** `request(options)`, or `executeTemplate(templateId, params, overrides)`. */
  call: { request: Record<string, unknown> } | { template: [unknown, unknown?, unknown?] }
  /** How fetch answers, if the call gets that far (default: 200, empty text). */
  reply?: AdapterReply
}

/**
 * `<LATCH_VECTORS>/_adapters/<protocol>.json`: each case with what the adapter did, values tagged.
 * `fetch` is null when the adapter threw before fetching; `timeout` is what it gave
 * `AbortSignal.timeout`.
 */
/**
 * What one request to an AI Endpoint gets back: a status and its body in the chunks it arrives in
 * (text, or bytes, to split a character), or no response (fetch rejects with this message).
 */
export type ChatReplyScript = { status: number; chunks: Array<string | number[]> } | { fail: string }

/** A case of AiEndpointAdapter.vectors.ts: replies streamed in turn on one connection. */
export interface AiEndpointCase {
  name: string
  config: { api: 'openai' | 'anthropic'; baseUrl: string; model: string; apiKey?: string }
  turns: Array<{ messages: Array<{ role: string; content: string }>; opts: Record<string, unknown>; replies: ChatReplyScript[] }>
}

/** `_adapters/ai-endpoint.json`: each case's turns as the adapter ran them. */
export interface AiEndpointVectorFile {
  format: number
  protocol: 'ai-endpoint'
  cases: Array<{
    name: string
    config: unknown
    turns: Array<{
      messages: unknown
      opts: unknown
      replies: ChatReplyScript[]
      /** Each request, as fetch got it. */
      fetches: Array<{ url: unknown; method: unknown; headers: unknown; body: unknown }>
      /** The reply's events but its last (`done`, whose result is `end`). */
      events: unknown[]
      /** How it ended: the result without its timings (`stats`), or the error's message. */
      end: { ok: unknown } | { err: string }
    }>
  }>
}

/** What the Stream Deck recording does to each model, in order (streamDeck.vectors.ts). */
export type DeckStep =
  | { clear: true }
  | { color: [number, number, number, number] }
  /** The panel's pixels, made by `panelPixel` at the size the library asks for. */
  | { panel: true }
  /** A report as the device sends it; only report 1 carries keys. */
  | { input: number[]; reportId?: number }

/** A packet a Stream Deck was sent: its length, first bytes and FNV-1a hash. */
export interface DeckWrite { feature: boolean; len: number; head: number[]; hash: number }

/** `_adapters/stream-deck.json`: each model as @elgato-stream-deck/webhid drives it. */
export interface StreamDeckVectorFile {
  format: number
  protocol: 'stream-deck'
  steps: DeckStep[]
  models: Array<{
    productId: number
    /** What the library makes of the model, or why it wouldn't open it. */
    open: { name: string; buttons: Array<{ index: number; feedback: string }>; panel: [number, number] | null } | { err: string }
    steps: Array<{ writes: DeckWrite[]; err?: string; events?: Array<{ key: number; down: boolean }> }>
  }>
  /** Feature reports as the wrapper pads them for a device that describes them as longer. */
  padding: { length: number; writes: DeckWrite[] }
}

export interface AdapterVectorFile {
  format: number
  protocol: string
  cases: Array<{
    config: unknown
    connected: boolean
    call: ['request', unknown] | ['template', unknown, unknown, unknown]
    reply?: AdapterReply
    fetch: { url: unknown; method: unknown; headers: unknown; body: unknown; timeout: unknown } | null
    result: { ok: unknown } | { err: string }
  }>
}
