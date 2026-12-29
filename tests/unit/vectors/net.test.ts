/**
 * Network stories (N3 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md): each recorded node's
 * `net` sequences from its `node.vectors.ts`, run on a scripted network (tests/helpers/fakeNet.ts)
 * that stands in for the connections store. The recorder keeps each frame's traffic, so the
 * native replay can play what arrived and check what the node sent. Only runs with
 * LATCH_VECTORS=<dir>.
 *
 * `Date.now()` reads 10 s apart from one case to the next: engine/connection.ts remembers its last
 * dial per connection for the life of the module, and a case must not inherit a dial from the one
 * before (a native replay starts each case with none).
 *
 * `fetch` is the fake's, and timers are fake, moved on to each frame's time before it: a node's
 * request timeout fires on the frame the story's clock says, every run.
 *
 * A story with a CONDUYT board (tests/helpers/fakeConduyt.ts) runs in a flow (the board's port is
 * kept per flow and node) and lets everything settle at the end of each frame, on the frame's
 * clock, so what the host writes lands in the frame that caused it, whatever the SDK's promise
 * depth. A pin or module node's story runs a Board node first each frame (`board`).
 */
import { afterAll, beforeAll, describe, it, vi } from 'vitest'
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import type { NodeSpec } from '@/engine/defineNode'
import { nodeModules } from '../../helpers/nodeModules'
import { runNode, freshNodeState, betweenCoreFrames, landCore, onCore, recordedLanding, settleCore, stopNodes, watchActions, type Readings } from '../../helpers/testNode'
import { collectedLifecycles } from '@/engine/nodeState'
import { type FakeNet, installFakeNet, settle } from '../../helpers/fakeNet'
import { landWorkletModules } from '../../helpers/fakeAudio'
import { FakeDevice } from '../../helpers/fakeBluetooth'
import { __setFlowsForTest, resourceKey } from '@/services/flowOfNode'
import { createExecutionContext } from '@/engine/ExecutionEngine'
import type { Step } from '../../helpers/vectorScenarios'
import { __setMidiAccessForTest } from '@/services/midi/midi'
import { __resetHandleClaimForTest } from '@/services/output/handleDrag'
import { clearAllOverrides } from '@/engine/overrides'
import { __resetStoreForTest } from '@/services/data/store'
import { __resetDecksForTest } from '@/services/hardware/streamDeck'
import type { VectorRecorder } from '../../helpers/vectorRecorder'
import { setSaveFile } from '@/services/capture/recorder'
import { __clearSongCacheForTest } from '@latch/engine-ts/nodes/connectivity/midi-file-player'
import { __resetFileAccessForTest } from '@/services/files/fileAccess'
import { resetMotion } from '@/services/input/motion'
import type { NodeVectors } from '../../helpers/vectorScenarios'
// Loaded up front, as in grid.test.ts: the first story would record the module's own draws.
import '@latch/engine-ts/executors/clasp'
import 'conduyt-js'
import 'conduyt-js/transports/web-serial'
import 'conduyt-js/modules/servo'
import 'conduyt-js/modules/neopixel'
import 'conduyt-js/modules/encoder'
import 'conduyt-js/modules/dht'
import 'conduyt-js/modules/oled'
import 'conduyt-js/modules/stepper'
import boardSpec from '@latch/engine-ts/nodes/conduyt/conduyt-board'
import { installFakeCanvas } from '../../helpers/fakeCanvas'
import { installFakeVideo, setCameraClock } from '../../helpers/fakeCamera'
import { installFakeImage } from '../../helpers/fakeImage'
import { Objects3d } from '../../helpers/grid3d'
import { installBlobBytes } from '../../helpers/fakeBlob'
import { __resetEngineForTest, __setCoreFetchForTest } from '@/services/media/ffmpeg'
import { __resetFfmpegRunsForTest } from '@latch/engine-ts/shared/ffmpeg/shared'

const net = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('@/stores/connections', () => ({ useConnectionsStore: () => net.store }))
// A story is a playing flow: what a button asks before it presses.
vi.mock('@/stores/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/stores/runtime')>()),
  useRuntimeStore: () => ({ isRunning: true }),
}))
// The shader renderer is the fake's (tests/helpers/fakeGfx.ts): no WebGL here, and its log is what
// the native replay checks a visual node's renders against.
const gfx = vi.hoisted(() => ({ renderer: undefined as unknown }))
vi.mock('@/services/visual/ThreeShaderRenderer', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getThreeShaderRenderer: () => gfx.renderer,
  peekThreeShaderRenderer: () => gfx.renderer,
}))

// Pixel reads (Pixel At, Analyze Image) go to the fake's reader: `getWebGLRenderer()` is the fake's.
// The OpenCV service: the fake's (tests/helpers/fakeCv.ts), the app's worker on the real opencv.js.
vi.mock('@/services/visual/OpenCVService', () => ({
  openCVService: new Proxy(
    {},
    {
      get: (_t, k) => {
        const cv = output.fake!.cv as unknown as Record<string | symbol, unknown>
        const v = cv[k]
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(cv) : v
      },
    },
  ),
}))
// The MediaPipe service: the fake's (tests/helpers/fakeMediaPipe.ts) for what it models (the
// audio classifier), the app's for the rest.
vi.mock('@/services/ai/MediaPipeService', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const service = real.mediaPipeService as Record<string | symbol, unknown>
  return {
    ...real,
    mediaPipeService: new Proxy(
      {},
      {
        get: (_t, k) => {
          const mp = output.fake!.mp as unknown as Record<string | symbol, unknown>
          const from = k in mp ? mp : service
          const v = from[k]
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(from) : v
        },
      },
    ),
  }
})
// Live2D: Cubism Core and the renderer the Framework draws with, the fake's
// (tests/helpers/fakeLive2D.ts); loaded before the stories, as natively they're there from the start.
vi.mock('@/registry/characters/live2d/core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadCore: () => Promise.resolve(0x05010000),
}))
// An Agent's runs: the fake's (tests/helpers/fakeAgents.ts), which the story tells the news of.
vi.mock('@/services/agent/agentRun', () => ({
  startAgentRun: (...run: Parameters<typeof import('@/services/agent/agentRun')['startAgentRun']>) => output.fake!.agents.start(...run),
}))
// ffmpeg.wasm: the fake's instances (tests/helpers/fakeFfmpeg.ts).
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: function FFmpeg() {
    return output.fake!.ffmpeg.make()
  },
}))
vi.mock('@/registry/characters/live2d/runtime', () => ({
  startLive2D: () => Promise.resolve(0x05010000),
  Live2DView: function Live2DView(width: number, height: number) {
    return output.fake!.live2d.view(width, height)
  },
}))
// The AI service: the fake's (tests/helpers/fakeAi.ts) for what it models (whether a model is
// loaded, a depth estimate), the app's for the rest.
vi.mock('@/services/ai/AIInference', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const service = real.aiInference as Record<string | symbol, unknown>
  const faked = new Set<string | symbol>(['isModelLoaded', 'getModelInfo', 'estimateDepth', 'detectYolo', 'detectObjects', 'analyzeSentiment', 'generateText', 'extractFeatures', 'text2text', 'classifyImage', 'visionAction', 'captionImage', 'generateImage', 'segment', 'segmentEverything', 'audioToMidi', 'separateStems', 'cloneVoice', 'transcribe', 'vadProbs', 'releaseVad'])
  return {
    ...real,
    aiInference: new Proxy(
      {},
      {
        get: (_t, k) => {
          const from = faked.has(k) ? (output.fake!.ai as unknown as Record<string | symbol, unknown>) : service
          const v = from[k]
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(from) : v
        },
      },
    ),
  }
})
vi.mock('@/services/visual/readback', () => ({
  createAsyncReader: (webgl: { reader(w: number, h: number): unknown }, w: number, h: number) => webgl.reader(w, h),
}))
// Main Output's host calls go to the fake's log: what it shows, and its hold on the screen.
const output = vi.hoisted(() => ({
  fake: undefined as undefined | FakeNet,
}))
// The asset library: the fake's, which logs each lookup and answers it before the next frame.
vi.mock('@/services/assets/AssetStorage', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assetStorageManager: {
    getAssetUrl: (id: string) => output.fake!.assetUrl(id),
    uploadAsset: (file: File) => output.fake!.assetAdd(file),
  },
}))
// Stream Decks: the fake's (tests/helpers/fakeStreamDeck.ts).
// Picked files: the fake's pickers and disk (tests/helpers/fakeFiles.ts).
vi.mock('browser-fs-access', () => ({
  fileOpen: (options?: { extensions?: string[] }) => output.fake!.files.open(options),
  fileSave: (blob: Blob, options?: { fileName?: string }, handle?: never, throwIfBad?: boolean) => output.fake!.files.save(blob, options, handle ?? null, throwIfBad),
}))
vi.mock('@elgato-stream-deck/webhid', () => ({
  requestStreamDecks: () => output.fake!.decks.lib.requestStreamDecks(),
  getStreamDecks: () => output.fake!.decks.lib.getStreamDecks(),
}))
// Store's table: the fake's, which logs each read and write and answers reads before the next frame.
vi.mock('@/services/database', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  db: { store: { get: (id: string) => output.fake!.storeTable.get(id), put: (row: { id: string; value: unknown }) => output.fake!.storeTable.put(row), delete: (id: string) => output.fake!.storeTable.delete(id) } },
}))
// Voices made as samples: the fake's, which logs what a node asks of its voice (tests/helpers/fakeNet.ts).
vi.mock('@/registry/ai/text-to-speech/madeVoice', async () => {
  const { defineNodeState } = await import('@/engine/nodeState')
  const madeVoices = defineNodeState<{ node: string }>({ label: 'tts-voice', dispose: ({ node }) => output.fake!.voiceDrop(node) })
  return {
    madeVoices,
    playVoice: (node: string, ask: Record<string, unknown>) => {
      madeVoices.getOrCreate(node, () => ({ node }))
      return output.fake!.voice(node, ask)
    },
  }
})
vi.mock('@/services/ai/kokoro', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  kokoroAgreed: () => output.fake?.kokoroAgreed ?? false,
}))
// A Console node's print: logged as the fake's call.
vi.mock('@/services/debugPrint', () => ({
  printToConsole: (line: string, value: unknown) => output.fake?.consoleLog(line, value),
}))
vi.mock('@/services/output/frames', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  updateOutputSurface: (id: string, texture: unknown) => output.fake?.outputSurface(id, texture),
}))
// Whether an Output Window's window is open: the fake's answer, logged.
vi.mock('@/services/output/windows', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isOutputWindowOpen: (id: string) => output.fake?.outputWindowOpen(id) ?? false,
}))
// Pictures shared with other apps: the fake's answers, logged.
vi.mock('@/services/share/pictures', () => ({
  sharePicture: (node: string, ask: { name: string; flip: boolean } | null, texture: unknown) => output.fake?.sharePicture(node, ask, texture) ?? null,
  sharedPicture: (node: string, ask: { source: string; flip: boolean } | null) => output.fake?.sharedPicture(node, ask) ?? { picture: null, error: null },
}))
// The pointers: the story's, which the replay's host holds too.
vi.mock('@/services/input/pointer', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPointer: () => output.fake!.getPointer(),
  getPagePointer: () => output.fake!.getPagePointer(),
  acquirePagePointer: () => output.fake!.acquirePagePointer(),
  beginPointerFrame: (frameKey: number) => output.fake!.beginPointerFrame(frameKey),
}))
// Depth to 3D's Export downloads through utils/download: logged as the fake's saveFile.
vi.mock('@/utils/download', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  downloadBlob: (blob: Blob, name: string) => output.fake?.saveFile(blob, name),
}))
vi.mock('@/services/output/wakeLock', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  holdScreenAwake: () => output.fake!.holdScreenAwake(),
}))
// Kiosk mode, as the story sets it (`{ kiosk }`).
vi.mock('@/services/kiosk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isKioskRunning: () => output.fake?.kiosk ?? false,
}))
// Keeping the engine running while the page is hidden: the browser's concern (a native host
// isn't throttled), so nothing to log. Still a promise, as the app's is.
vi.mock('@/services/engineAwake', () => ({
  holdEngineAwake: async () => () => {},
}))

// A dragged handle's commit (`commitControls`) records an undo step: the editor's, not the node's
// (a native host has no undo). Here it takes the history's no-flow path, the edit and nothing else.
// The store it commits through is loaded up front: Vitest's loader reads the clock when it fetches
// a module, which a lazy import inside a frame would record as the node's.
vi.mock('@/composables/useFlowHistory', () => ({
  useFlowHistory: () => ({ recordParamEdit: (_node: string, _what: string, mutate: () => void) => mutate() }),
}))
// Audio: the fake's Tone pieces, master and Web Audio (tests/helpers/fakeAudio.ts), forwarded to the
// fake in place (the mocks are made before it is). The rest of Tone is Tone's.
// three.js itself, with its WebGLRenderer faked (tests/helpers/fakeThree.ts): the app's
// ThreeRenderer runs as it is, and each draw is logged with the scene and camera described.
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>()
  return {
    ...three,
    WebGLRenderer: function WebGLRenderer(params?: { canvas?: HTMLCanvasElement }) {
      return output.fake!.three.renderer(three, params)
    },
    // Environment 3D's light: three's generator, its passes one logged call.
    PMREMGenerator: function PMREMGenerator(renderer: import('three').WebGLRenderer) {
      return output.fake!.three.pmrem(three, renderer)
    },
  }
})
// Environment 3D's HDRI: the host's load, settled by the story (fakeThree.ts).
vi.mock('three/examples/jsm/loaders/HDRLoader.js', () => ({
  HDRLoader: class {
    loadAsync(url: string) {
      return output.fake!.three.hdrLoad(url)
    }
  },
}))
// Render 3D's post effects and depth: the fake renderer's draw with them logged (fakeThree.ts).
vi.mock('@/services/visual/postfx', async (importOriginal) => {
  const fx = await importOriginal<typeof import('@/services/visual/postfx')>()
  const { fakePostFx } = await import('../../helpers/fakeThree')
  return { ...fx, PostFx: fakePostFx(fx) }
})
vi.mock('@/services/visual/depthPicture', async (importOriginal) => {
  const depth = await importOriginal<typeof import('@/services/visual/depthPicture')>()
  const { fakeDepthPicture } = await import('../../helpers/fakeThree')
  return { ...depth, DepthPicture: fakeDepthPicture() }
})
vi.mock('tone', async (importOriginal) => {
  const tone = await importOriginal<Record<string, unknown>>()
  const audio = () => output.fake!.audio.tone as Record<string, (...a: unknown[]) => unknown>
  return {
    ...tone,
    Gain: function Gain(...a: unknown[]) { return new (audio().Gain as unknown as new (...a: unknown[]) => object)(...a) },
    Signal: function Signal(...a: unknown[]) { return new (audio().Signal as unknown as new (...a: unknown[]) => object)(...a) },
    FFT: function FFT(...a: unknown[]) { return new (audio().FFT as unknown as new (...a: unknown[]) => object)(...a) },
    Meter: function Meter(...a: unknown[]) { return new (audio().Meter as unknown as new (...a: unknown[]) => object)(...a) },
    Follower: function Follower(...a: unknown[]) { return new (audio().Follower as unknown as new (...a: unknown[]) => object)(...a) },
    WaveShaper: function WaveShaper(...a: unknown[]) { return new (audio().WaveShaper as unknown as new (...a: unknown[]) => object)(...a) },
    Waveform: function Waveform(...a: unknown[]) { return new (audio().Waveform as unknown as new (...a: unknown[]) => object)(...a) },
    FeedbackDelay: function FeedbackDelay(...a: unknown[]) { return new (audio().FeedbackDelay as unknown as new (...a: unknown[]) => object)(...a) },
    Reverb: function Reverb(...a: unknown[]) { return new (audio().Reverb as unknown as new (...a: unknown[]) => object)(...a) },
    Noise: function Noise(...a: unknown[]) { return new (audio().Noise as unknown as new (...a: unknown[]) => object)(...a) },
    Panner3D: function Panner3D(...a: unknown[]) { return new (audio().Panner3D as unknown as new (...a: unknown[]) => object)(...a) },
    PanVol: function PanVol(...a: unknown[]) { return new (audio().PanVol as unknown as new (...a: unknown[]) => object)(...a) },
    Filter: function Filter(...a: unknown[]) { return new (audio().Filter as unknown as new (...a: unknown[]) => object)(...a) },
    Oscillator: function Oscillator(...a: unknown[]) { return new (audio().Oscillator as unknown as new (...a: unknown[]) => object)(...a) },
    Distortion: function Distortion(...a: unknown[]) { return new (audio().Distortion as unknown as new (...a: unknown[]) => object)(...a) },
    BitCrusher: function BitCrusher(...a: unknown[]) { return new (audio().BitCrusher as unknown as new (...a: unknown[]) => object)(...a) },
    Compressor: function Compressor(...a: unknown[]) { return new (audio().Compressor as unknown as new (...a: unknown[]) => object)(...a) },
    AmplitudeEnvelope: function AmplitudeEnvelope(...a: unknown[]) { return new (audio().AmplitudeEnvelope as unknown as new (...a: unknown[]) => object)(...a) },
    // Audio Player's: Tone's player and buffer on the fake's clock (`now`, with Tone's lookahead).
    Player: function Player(...a: unknown[]) { return new (audio().Player as unknown as new (...a: unknown[]) => object)(...a) },
    ToneAudioBuffer: function ToneAudioBuffer(...a: unknown[]) { return new (audio().ToneAudioBuffer as unknown as new (...a: unknown[]) => object)(...a) },
    now: () => audio().now(),
    connect: (...a: unknown[]) => audio().connect(...a),
    disconnect: (...a: unknown[]) => audio().disconnect(...a),
    getContext: () => audio().getContext(),
    start: () => audio().start(),
  }
})
vi.mock('@/services/audio/AudioManager', async (importOriginal) => {
  const mod = await importOriginal<{ audioManager: Record<string, unknown> }>()
  const fake = () => output.fake!.audio.audioManager as Record<string, (...a: unknown[]) => unknown>
  return {
    ...mod,
    audioManager: new Proxy(mod.audioManager, {
      get: (target, key) => (typeof key === 'string' && key in fake() ? fake()[key] : Reflect.get(target, key)),
    }),
  }
})
vi.mock('@/services/audio/microphones', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>()
  return { ...mod, microphones: new Proxy({}, { get: (_, key) => (output.fake!.audio.microphones as Record<string | symbol, unknown>)[key] }) }
})
// bellowsjs keeps a page's state in its module (the boot count its kernels' seeds number from, the
// interned param names): each story gets a fresh copy, as a native run starts fresh.
const bellows = vi.hoisted(() => ({ current: undefined as undefined | Record<string, unknown>, loaded: undefined as undefined | Record<string, unknown>, cases: 0 }))
vi.mock('bellowsjs', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>()
  bellows.current ??= mod
  bellows.loaded = mod
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(mod)) Object.defineProperty(out, key, { enumerable: true, get: () => bellows.current![key] })
  return out
})
// The module bellows boots its kernel on, compiled once (any module serves the fake worklet node).
vi.mock('bellowsjs/bellows.wasm?url', async () => {
  const fs = await import('node:fs')
  return { default: new WebAssembly.Module(fs.readFileSync('node_modules/bellowsjs/dist/bellows.wasm')) }
})
await import('@/stores/bindings')
await import('@/composables/useFlowHistory')

const recorder = (globalThis as { __latchVectors?: Pick<VectorRecorder, 'wants' | 'startedAt'> }).__latchVectors

const VECTORS: Record<string, NodeVectors> = Object.fromEntries(
  Object.entries(import.meta.glob<{ default: NodeVectors }>('/src/renderer/registry/**/node.vectors.ts', { eager: true })).map(
    ([file, m]) => [file.split('/').at(-2) ?? '', m.default],
  ),
)

/** A story whose node keeps a port across frames (a CONDUYT board, DMX Out's interface): its
 *  promises settle fully around frames, and it runs in a flow, for the node's resource key. */
/**
 * File Open and Save File: what they read and write of a picked file, which the fake's disk
 * answers at once, is done before the next frame (a small file's is, in a browser); settling logs
 * it with the frame that began it, whatever its promise depth. Their Choose isn't a board's.
 */
const FILE_NODES = new Set(['file-open', 'file-save'])
const usesConduyt = (story: Step[]): boolean =>
  story.some((s) => s.choose || s.board || s.net?.some((e) => 'conduyt' in e || 'serialPorts' in e))
/** A Web Bluetooth story: a node may leave a GATT call chain running past its frame (BLE
 *  Characteristic connects and reads off the frame). The fake answers at once, so in a browser
 *  the chain is done before the next frame; settling logs its calls in the frame that began it,
 *  whatever its promise depth. */
/**
 * Audio nodes (tests/helpers/fakeAudio.ts): bellows' kernel boots through promises the fake
 * answers at once, so a frame settles before it is recorded and what the boot posts lands in the
 * frame that began it (natively the host boots it at the end of the node's run).
 */
// Audio stories each get a fresh bellowsjs (its boot count and interned params are per page).
const AUDIO_NODES = new Set(['audio-output', 'bellows-instrument', 'synth', 'poly-voice', 'bellows-reverb', 'bellows-modulation', 'bellows-delay', 'bellows-dynamics', 'bellows-filter', 'bellows-saturator', 'bellows-eq', 'bellows-spectral', 'bellows-workstation', 'bellows-speak', 'bellows-singer', 'bellows-beatbox', 'bellows-vocal-keys', 'bellows-mouth-voice', 'bellows-soundfont', 'bellows-granular', 'sfz-instrument'])
/** The voice nodes (singerManager.ts), whose page keeps the pronouncing dictionary once loaded. */
const VOICE_NODES = new Set(['bellows-speak', 'bellows-singer', 'bellows-beatbox', 'bellows-vocal-keys', 'bellows-mouth-voice'])
/** Nodes on a worklet of LATCH's own (an audio tap, the Looper's), made after their first frame. */
const WORKLET_NODES = new Set(['loudness', 'key-detect', 'audio-features', 'looper', 'audio-code', 'record-audio'])
/**
 * Nodes whose loads `import()` a library before they fetch (Text 3D's opentype.js). The browser
 * resolves that once the frame's tasks have run, before the next frame; settled, the fetch is the
 * frame's that asked for it, as the native port makes it then.
 */
const LAZY_NODES = new Set(['text-3d'])
/**
 * Nodes that load a file through a chain of promises: 3D Model (three's loader starts the fetch a
 * promise after the node returns; a buffer written into the file is fetched as a `data:` URL,
 * which the page answers itself), Bellows SoundFont (its font read once the fetch's bytes
 * arrive), Bellows Granular (its file handed to the decoder once they arrive) and SFZ Instrument
 * (its .sfz read, and each sample decoded, as they arrive), Audio Player (Tone's player fetches
 * and decodes its file; its pitch shifts, timers and recordings land through promises too), Avatar
 * (its library's fetch, then three's loader and three-vrm's plugins on the bytes), and the FFmpeg
 * nodes (a run reads its source, loads ffmpeg.wasm through an `import()`, writes the files and
 * starts, a few promises apart), Audio to MIDI and Split Stems (the file fetched, decoded and
 * handed to the worker, whose answer the node writes out or plays).
 * Settled after the node runs and again
 * after the frame's events, what arrived is loaded before the node runs, as the browser has it
 * between frames and the native loader does it at the start of the node's run.
 */
const FFMPEG_NODES = ['ffmpeg-probe', 'ffmpeg-convert', 'ffmpeg-trim', 'ffmpeg-extract-frames', 'ffmpeg-frames-to-video']
const MODEL_NODES = new Set(['gltf-loader', 'bellows-soundfont', 'bellows-granular', 'sfz-instrument', 'audio-player', 'avatar', 'audio-to-midi', 'stem-split', 'clone-voice', ...FFMPEG_NODES])
const usesBluetooth = (story: Step[]): boolean => story.some((s) => s.net?.some((e) => 'bleDevice' in e))

/**
 * `spec`, with what its frame set going settled before the frame is recorded: what the host
 * writes lands in the frame that caused it (the native port settles at the end of a node's run).
 */
function settled(spec: NodeSpec): NodeSpec {
  return {
    ...spec,
    executor: async (ctx) => {
      const out = await spec.executor(ctx)
      // LATCH's own worklet modules load after the frame (an audio tap's, a Looper's).
      await landWorkletModules()
      settleCore()
      await landCore(settle)
      await settle()
      return out
    },
  }
}

/**
 * `spec` for a Bluetooth story: an executor still awaiting a GATT answer holds the frame, as the
 * engine's frame loop awaits each executor. The fake's clock runs on a millisecond at a time, each
 * step's reactions settled, until it returns; `hold.ms` is how long that took.
 */
function held(spec: NodeSpec, hold: { ms: number }): NodeSpec {
  return {
    ...spec,
    executor: async (ctx) => {
      let done = false
      const out = Promise.resolve(spec.executor(ctx)).finally(() => {
        done = true
      })
      out.catch(() => {})
      await settle()
      while (!done) {
        if (hold.ms >= 10_000) throw new HeldForGood()
        vi.advanceTimersByTime(1)
        hold.ms += 1
        await settle()
      }
      const result = await out
      await settle()
      return result
    },
  }
}

/** A frame whose executor never returned: the story's mistake, not the node's error. */
class HeldForGood extends Error {
  constructor() {
    super('a frame held for 10 s: its executor awaits what never settles')
  }
}

/** `spec` with a CONDUYT Board run first on `controls`, its Board output into `board`. */
function withBoard(spec: NodeSpec, boardId: string, controls: Record<string, unknown>, step: { inputs: Record<string, unknown>; dt: number; t: number; frame: number }): NodeSpec {
  return {
    ...spec,
    executor: async (ctx) => {
      const b = createExecutionContext({ nodeId: boardId, inputs: new Map(), controls: new Map(Object.entries(controls)), definition: boardSpec.definition, deltaTime: step.dt, totalTime: step.t, frameCount: step.frame })
      const out = (await onCore(boardSpec).executor(b)) as Map<string, unknown>
      // Recorded as an input (a handle, or null), so the replay knows what reached the node.
      step.inputs.board = out.get('device')
      ctx.inputs.set('board', out.get('device'))
      return spec.executor(ctx)
    },
  }
}

/** `spec` with another node (a step's `before`) run first on `controls`, its outputs not wired. */
function withBefore(spec: NodeSpec, other: NodeSpec, otherId: string, controls: Record<string, unknown>, step: { dt: number; t: number; frame: number }): NodeSpec {
  return {
    ...spec,
    executor: async (ctx) => {
      const b = createExecutionContext({ nodeId: otherId, inputs: new Map(), controls: new Map(Object.entries(controls)), definition: other.definition, deltaTime: step.dt, totalTime: step.t, frameCount: step.frame })
      await other.executor(b)
      return spec.executor(ctx)
    },
  }
}

describe.skipIf(!recorder)('network stories', () => {
  const fake = installFakeNet()
  net.store = fake.store
  gfx.renderer = fake.gfx.renderer
  // The overlays' 2D canvases (happy-dom has none), logged into the renderer's uploads and reads.
  installFakeCanvas((ops, rect) => fake.gfx.canvasRead(ops, rect), {
    drawn: (c) => fake.gfx.drawnScriptCanvas(c),
    upload: (c, t) => fake.gfx.uploadScriptCanvas(c, t),
  })
  installFakeVideo()
  installFakeImage(() => fake.images)
  fake.codecs.install()
  fake.audio.install()
  fake.recorder.install()
  output.fake = fake
  beforeAll(() => fake.cv.prepare(), 120_000)
  // FFmpeg's core is the app's to fetch, not a story's: a URL at once (revoked unlogged).
  beforeAll(() => __setCoreFetchForTest(async () => 'blob:core'))
  // Every Blob made keeps its bytes, for the recorder (tests/helpers/fakeBlob.ts).
  let restoreBlobs: () => void = () => {}
  beforeAll(() => {
    restoreBlobs = installBlobBytes()
  })
  afterAll(() => restoreBlobs())
  beforeAll(async () => {
    await (await import('@/registry/characters/live2d/renderer')).loadLive2D()
  })
  // Downloads: the fake's, which logs each file.
  setSaveFile((blob, name) => fake.saveFile(blob, name))
  const ids = Object.keys(nodeModules)
    .map((id) => ({ id }))
    .filter(({ id }) => VECTORS[id]?.net?.length && recorder?.wants(id))
  let epoch = 1_800_000_000_000

  it.each(ids)('$id', async ({ id }) => {
    vi.stubGlobal('fetch', fake.fetch)
    // A glTF's textures (three's ImageBitmapLoader): decoded between frames, logged.
    vi.stubGlobal('createImageBitmap', fake.bitmaps.create)
    vi.stubGlobal('WebSocket', fake.WebSocket)
    Object.defineProperty(navigator, 'serial', { value: fake.serial, configurable: true })
    Object.defineProperty(navigator, 'bluetooth', { value: fake.bluetooth.api, configurable: true })
    vi.stubGlobal('BluetoothDevice', FakeDevice)
    Object.defineProperty(navigator, 'getGamepads', { value: fake.getGamepads, configurable: true })
    Object.defineProperty(navigator, 'mediaDevices', { value: fake.cameras.mediaDevices, configurable: true })
    Object.defineProperty(navigator, 'hid', { value: {}, configurable: true })
    Object.defineProperty(navigator, 'geolocation', { get: fake.geolocation, configurable: true })
    vi.stubGlobal('localStorage', fake.localStorage)
    // A browser's, which happy-dom lacks: a 3D node given a story's texture tests `instanceof
    // WebGLTexture` before the canvas it reads the texture into (as the grid stubs it).
    vi.stubGlobal('WebGLTexture', class WebGLTexture {})
    const spec = onCore(await nodeModules[id]())
    const stories = VECTORS[id].net ?? []
    // The nodes the stories run first (`before`), by type.
    const befores = new Map<string, NodeSpec>()
    for (const step of stories.flat()) {
      const other = step.before?.node
      if (other && !befores.has(other)) {
        if (!nodeModules[other]) throw new Error(`${id}: no node ${other} to run before it`)
        befores.set(other, onCore(await nodeModules[other]()))
      }
    }
    // Whether the last story put its node in a flow of its own (`{ flow }`), to take it out.
    let inFlow = false
    for (let i = 0; i < stories.length; i++) {
      freshNodeState()
      // What the last story's Stop set going (a CONDUYT node's cleanup) lands before the reset,
      // not in this story's first frame.
      await settle()
      fake.reset()
      // The press a dragged handle claimed, the overrides a node left and Store's values: a
      // module's, which a fresh engine's native side starts without.
      __resetHandleClaimForTest()
      clearAllOverrides()
      __resetStoreForTest()
      __resetDecksForTest()
      __clearSongCacheForTest()
      __resetFileAccessForTest()
      // A fresh page's FFmpeg: nothing loaded, no runs kept.
      __resetEngineForTest()
      __resetFfmpegRunsForTest()
      // The motion readings are the page's (kept across Stop): a fresh page's each story.
      resetMotion()
      fake.files.install()
      fake.inlineData = MODEL_NODES.has(id)
      fake.inlinePictures = id === 'gltf-loader' || id === 'avatar'
      // What a running flow has ready and the native port always has (a lazily loaded library),
      // after the resets (the Stream Deck's lets go of its library).
      await VECTORS[id].prepare?.()
      const audio = AUDIO_NODES.has(id)
      bellows.current = audio ? await import(/* @vite-ignore */ `/node_modules/bellowsjs/dist/bellows.js?story=${++bellows.cases}`) : bellows.loaded
      // A voice node's story starts on a fresh page too: the pronouncing dictionary not loaded yet.
      if (VOICE_NODES.has(id)) (await import('@latch/engine-ts/nodes/audio/bellows-singer/singerManager')).__resetSingersForTest()
      // Bellows SoundFont's fonts are the page's (kept across Stop), so each story's start without.
      if (id === 'bellows-soundfont') (await import('@latch/engine-ts/nodes/audio/bellows-soundfont/soundfontManager')).__resetSoundfontsForTest()
      if (id === 'bellows-granular') (await import('@latch/engine-ts/nodes/audio/bellows-granular/granularManager')).__resetGranularForTest()
      if (id === 'sfz-instrument') (await import('@latch/engine-ts/nodes/audio/sfz-instrument/sfzManager')).__resetSfzForTest()
      // Web MIDI is the fake's, a fresh page's access each story.
      __setMidiAccessForTest(() => fake.requestMidi() as never)
      fake.midiOn()
      fake.serialOn()
      fake.bleOn()
      fake.hidOn()
      BleAdapter.resetForTest()
      epoch = recorder?.startedAt(id, 10_000_000) ?? epoch + 10_000_000
      vi.useFakeTimers({ toFake: VECTORS[id].intervals ? ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] : ['setTimeout', 'clearTimeout'] })
      let timersAt: number | undefined
      const files = FILE_NODES.has(id)
      const frameHooks = VECTORS[id].frameHooks === true
      const conduyt = !files && usesConduyt(stories[i])
      const bluetooth = usesBluetooth(stories[i])
      const nodeId = `net-${i}`
      const boardId = `${nodeId}-board`
      fake.emulators.node = nodeId
      // A story may put its node in a flow (`{ flow }`, Store's "This flow"), from its first frame.
      const flow = stories[i][0]?.net?.find((e): e is { flow: string } => 'flow' in e)?.flow
      if (flow !== undefined) {
        __setFlowsForTest({ activeFlowId: flow, flows: [{ id: flow, nodes: [{ id: nodeId }] }] })
        // The flow's session token (resourceKey's) is drawn at its first lookup: the page's, before
        // any frame, not the node's draw.
        resourceKey(nodeId)
      } else if (inFlow) __setFlowsForTest(null)
      inFlow = flow !== undefined
      if (conduyt) {
        __setFlowsForTest({ activeFlowId: 'F', flows: [{ id: 'F', nodes: [{ id: nodeId }, { id: boardId }] }] })
        // The flow's session token is drawn at its first lookup (Math.random): the page's, before
        // any frame, not the node's draw.
        resourceKey(nodeId)
      }
      let boardChosen = false
      let nodeThrew = false
      const objects = new Objects3d()
      try {
        for (const [f, step] of stories[i].entries()) {
          const t = step.t ?? 1 + f * 0.1
          // A Bluetooth node's handlers stamp what they hear with `performance.now()` (the Muse's
          // blink refractory), which the native host reads as the frame's time: no story's own.
          if (bluetooth && step.perfNow !== undefined && step.perfNow !== t * 1000) {
            throw new Error(`frame ${f}: a Bluetooth story's performance.now() is its frame time`)
          }
          // The frame's clock from its timers on, so what a timer's callback or its promise
          // reactions read is never the wall clock: a recording comes out the same every time.
          const clock = vi.spyOn(Date, 'now').mockReturnValue(epoch + t * 1000)
          const perfNow = step.perfNow ?? (bluetooth ? t * 1000 : undefined)
          const perf = perfNow === undefined ? undefined : vi.spyOn(performance, 'now').mockReturnValue(perfNow)
          const dt = step.dt ?? 0.1
          const frame = step.frame ?? f
          try {
            // To the nanosecond: the fake clock floors whole milliseconds, so a step of 1.22 → 1.23 s
            // (9.999999999999773 ms) would leave it a millisecond behind from then on.
            if (timersAt !== undefined && t * 1000 < timersAt) throw new Error(`frame ${f} comes before the last frame's hold ended`)
            if (timersAt !== undefined) vi.advanceTimersByTime(Math.round((t * 1000 - timersAt) * 1e6) / 1e6)
            // A browser runs a timer's promise reactions before the next event: what a Bluetooth
            // node's timer resumed (the Buzz's init, a reconnect) is done before the frame's events.
            if (timersAt !== undefined && bluetooth) {
              // The core's time is this frame's before anything settles.
              await betweenCoreFrames(settle, t * 1000)
              await settle()
            }
            timersAt = t * 1000
            fake.audio.time = t
            setCameraClock(t)
            fake.audio.tickClocks()
            if (id === 'record-audio') {
              // A WAV take's last block (or its 200 ms wait) makes its file before the frame: the
              // clock that reads (the file's name) is logged with the frame, as no node is running.
              const now = Date.now
              const pcmDates: number[] = []
              Date.now = () => {
                const t = now()
                pcmDates.push(t)
                return t
              }
              try {
                await settle()
              } finally {
                Date.now = now
              }
              if (pcmDates.length) fake.note({ pcmDates })
            }
            if (step.stop) {
              await settle()
              // What Stop sets going reads the frame's clock (a take finished and named), logged
              // as no node is running.
              const now = Date.now
              const stopDateNow: number[] = []
              Date.now = () => {
                const t = now()
                stopDateNow.push(t)
                return t
              }
              try {
                stopNodes()
                await settle()
              } finally {
                Date.now = now
              }
              if (stopDateNow.length) fake.note({ stopDateNow })
            }
            fake.landing = recordedLanding(id, nodeId)
            if (conduyt || id.startsWith('clasp-')) await betweenCoreFrames(settle, t * 1000)
            await fake.apply(step.net ?? [])
            if (MODEL_NODES.has(id)) await settle()
            // The node's Choose button (Open file… on File Open), or the button a step names
            // (`action`): its action, given the frame's controls as the node's face does, and
            // recorded with the frame when it has one.
            const button = step.action ?? (spec.actions?.choose ? 'choose' : 'open')
            const pressed = step.choose || step.action !== undefined
            const actions = pressed && spec.actions?.[button] ? [button] : undefined
            let actionReadings: Readings | undefined
            if (pressed) {
              // The runner awaits the action, so what it awaits settles at once (a Stream Deck's
              // calls, a take's file). One that fails shows it on its button (nodeActions.ts), not
              // on the node. What it reads is the frame's.
              fake.decks.acting = true
              fake.recorder.acting = true
              try {
                actionReadings = await watchActions(() => spec.actions?.[button]?.(nodeId, step.controls ?? {}))
              } finally {
                fake.decks.acting = false
                fake.recorder.acting = false
              }
            }
            if (step.board && !boardChosen) {
              boardChosen = true
              await boardSpec.actions?.choose?.(boardId, {})
            }
            // `{ $bleDevice: id }`: the scripted device, as a BLE Scanner's output hands it on.
            // `{ $texture: name }`: a story texture, as an upstream visual node's output.
            // `{ $grid3d: kind }`: the story's three.js object of that kind, as the grid's.
            // `{ $video: [w, h] }`: a camera's `<video>`, as an upstream Webcam's output.
            // `{ $blob: name }`: the story's Blob of that name, the same one every frame;
            // `{ $blobs: names }`: a list of them, the same list every frame.
            const inputs = Object.fromEntries(Object.entries(step.inputs ?? {}).map(([k, v]) => {
              const blob = (v as { $blob?: string } | null)?.$blob
              if (typeof blob === 'string') return [k, fake.blob(blob)]
              const blobs = (v as { $blobs?: string[] } | null)?.$blobs
              if (Array.isArray(blobs)) return [k, fake.blobList(blobs)]
              const id = (v as { $bleDevice?: string } | null)?.$bleDevice
              const tex = (v as { $texture?: string } | null)?.$texture
              const sound = (v as { $audio?: string } | null)?.$audio
              const video = (v as { $video?: [number, number] } | null)?.$video
              return [k, id !== undefined ? fake.bleWired(id) : tex !== undefined ? fake.gfx.texture(tex) : sound !== undefined ? fake.audio.source(sound) : video !== undefined ? fake.cameras.video(...video) : objects.resolve(v)]
            }))
            const beforeId = `${nodeId}-before`
            const paired = step.board
              ? withBoard(spec, boardId, step.board, { inputs, dt, t, frame })
              : step.before
                ? withBefore(spec, befores.get(step.before.node) as NodeSpec, beforeId, step.before.controls, { dt, t, frame })
                : spec
            const companion = step.board
              ? { node: 'conduyt-board', id: boardId, controls: step.board }
              : step.before
                ? { node: step.before.node, id: beforeId, controls: step.before.controls }
                : undefined
            const hold = { ms: 0 }
            const run = bluetooth ? held(paired, hold) : conduyt || files || audio || WORKLET_NODES.has(id) || LAZY_NODES.has(id) || MODEL_NODES.has(id) ? settled(paired) : paired
            fake.framing = true
            try {
              nodeThrew = true
              if (frameHooks) for (const l of collectedLifecycles()) l.beginFrame?.()
              await runNode(run, { inputs, controls: step.controls, deltaTime: dt, totalTime: t, frameCount: frame, perfNow, dateNow: step.dateNow, nodeId, actions, actionReadings, stopped: step.stop, wired: step.wired, companion, hooks: frameHooks })
              if (frameHooks) for (const l of collectedLifecycles()) l.endFrame?.()
              nodeThrew = false
            } finally {
              fake.framing = false
              timersAt = t * 1000 + hold.ms
            }
          } finally {
            clock.mockRestore()
            perf?.mockRestore()
          }
        }
      } catch (e) {
        // The node threw: recorded as an error frame, which the native side must fail the same way.
        // Anything else (a story that goes back in time, a bad script event) is the story's own
        // mistake, and would otherwise cut it short without a word.
        if (!nodeThrew || e instanceof HeldForGood) throw e
      } finally {
        freshNodeState()
        vi.useRealTimers()
      }
    }
    fake.reset()
    __setFlowsForTest(null)
    __setMidiAccessForTest(null)
    delete (navigator as { serial?: unknown }).serial
    delete (navigator as { bluetooth?: unknown }).bluetooth
    delete (navigator as { getGamepads?: unknown }).getGamepads
    delete (navigator as { mediaDevices?: unknown }).mediaDevices
    delete (navigator as { hid?: unknown }).hid
    delete (navigator as { geolocation?: unknown }).geolocation
    vi.unstubAllGlobals()
    // All of a node's stories in one test: the Thermal Printer's 274 frames take about 4 s alone,
    // past the default 5 s once the whole suite shares the machine.
  }, 30_000)
})
