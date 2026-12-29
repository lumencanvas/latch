/**
 * The vector grid (N0 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md, §4.1): runs each recorded
 * node (native/ported.json, or LATCH_VECTORS_NODES) over generated cases, so every native port is
 * checked against more than its hand-written tests. Only runs with LATCH_VECTORS=<dir>; the
 * recorder (tests/helpers/vectorRecorder.ts) writes the frames.
 *
 * Cases, all deterministic:
 * - defaults, 3 frames;
 * - each input over the value set for its port type (others unset), 3 frames, present on the
 *   first two;
 * - each pair of inputs over smaller value sets for their types, crossed (one frame each): the
 *   mixed cases (`'3abc'` beside `0.5`, NaN beside `'3'`) one input at a time never reaches;
 * - each control over its default, min, max and off-type values, with typical inputs;
 * - a 12-frame sequence with uneven (zero, negative, large) deltaTime, toggling triggers and
 *   changing values, once with defaults and once per option of each select control.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { nodeModules } from '../../helpers/nodeModules'
import type { NodeDefinition } from '@/stores/nodes'
import { runNode, freshNodeState, onCore, settleCore, type RunNodeOptions } from '../../helpers/testNode'
import { type FakeNet, installFakeNet, settle } from '../../helpers/fakeNet'
import { landWorkletModules } from '../../helpers/fakeAudio'
import { clearAllOverrides } from '@/engine/overrides'
import { __resetStoreForTest } from '@/services/data/store'
import { __clearSongCacheForTest } from '@latch/engine-ts/nodes/connectivity/midi-file-player'
import { __resetFileAccessForTest } from '@/services/files/fileAccess'
import { setSaveFile } from '@/services/capture/recorder'
import type { NodeVectors, Step } from '../../helpers/vectorScenarios'
import { NODE_STORIES } from '../../helpers/nodeStories'
import { parseUniformsFromCode, SHADER_PRESETS } from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { installFakeCanvas } from '../../helpers/fakeCanvas'
import { installFakeVideo } from '../../helpers/fakeCamera'
import { installFakeImage } from '../../helpers/fakeImage'
import { Objects3d } from '../../helpers/grid3d'
// Loaded up front: a lazily imported module draws random numbers and reads the clocks as it
// evaluates, and the first case to load it would record those as the node's.
import '@latch/engine-ts/executors/clasp'
import { installBlobBytes } from '../../helpers/fakeBlob'
import { __resetEngineForTest, __setCoreFetchForTest } from '@/services/media/ffmpeg'
import { __resetFfmpegRunsForTest } from '@latch/engine-ts/shared/ffmpeg/shared'

// The connections panel, empty: a node looking up a connection finds none (with no store at all it
// throws, and the console line it logs reads the clock).
const net = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('@/stores/connections', () => ({ useConnectionsStore: () => net.store }))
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
// (tests/helpers/fakeLive2D.ts), loaded before the cases, as net.test.ts has them.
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
  const faked = new Set<string | symbol>(['isModelLoaded', 'getModelInfo', 'estimateDepth', 'detectYolo', 'detectObjects', 'analyzeSentiment', 'generateText', 'extractFeatures', 'text2text', 'classifyImage', 'visionAction', 'captionImage', 'transcribe', 'vadProbs', 'releaseVad'])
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

// Main Output's host calls go to the fake's log, as in net.test.ts.
const output = vi.hoisted(() => ({
  fake: undefined as undefined | FakeNet,
}))
// The asset library: the fake's, which logs each lookup and answers it before the next frame.
vi.mock('@/services/assets/AssetStorage', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assetStorageManager: { getAssetUrl: (id: string) => output.fake!.assetUrl(id) },
}))
// Picked files: the fake's pickers and disk (a grid case's node is in no flow, so picks nothing).
vi.mock('browser-fs-access', () => ({
  fileOpen: (options?: { extensions?: string[] }) => output.fake!.files.open(options),
  fileSave: (blob: Blob, options?: { fileName?: string }, handle?: never, throwIfBad?: boolean) => output.fake!.files.save(blob, options, handle ?? null, throwIfBad),
}))
// Stream Decks: the fake's (none plugged in; a grid case's node is in no flow, so has no deck).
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
vi.mock('@/services/output/wakeLock', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  holdScreenAwake: () => output.fake!.holdScreenAwake(),
}))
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
// Audio: the fake's Tone pieces, master and Web Audio (tests/helpers/fakeAudio.ts), as in
// net.test.ts. The rest of Tone is Tone's.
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

const recorder = (globalThis as { __latchVectors?: { wants(id: string): boolean } }).__latchVectors

const NUM: unknown[] = [0, 1, -1, 0.5, 2.5, 100, 1e21, 1e-7, -0, NaN, Infinity, -Infinity, '', '3abc', ' 4 ', 'x', '0x10', '1e3', '-0', true, false, null, undefined, [], [5], [1, 2], {}]
const STR: unknown[] = ['', 'a', 'Hello, World', '3', '{"a":1}', '$&', '$1', 'ünï 😀', 42, -0, 0.1, 1e21, 1e-7, NaN, Infinity, true, null, undefined, [1, 2], [], [null, undefined, 'x'], [NaN, -0, [3]], { a: 1 }, { b: [1, { c: 'd' }], u: undefined }, { $k: 1, '2': 'two', '1': 'one' }]
const BOOL: unknown[] = [true, false, 1, 0, -1, 2, 0.5, 'true', '1', '', 'false', null, undefined, NaN]
const ANY: unknown[] = [0, 1, -0, NaN, 3.25, '', 'a', '3', true, false, null, undefined, [1, 2], [], { a: 1 }, { $k: [true] }]

/** Smaller sets for crossing two inputs: the values most likely to mix badly. */
const PAIR_NUM: unknown[] = [0, -0, 2.5, -1, NaN, Infinity, '3abc', ' 4 ', '', true, null, undefined, [5]]
const PAIR_STR: unknown[] = ['', 'a', '3', '$&', 42, -0, NaN, null, undefined, [1, 2], { a: 1 }]
const PAIR_BOOL: unknown[] = [true, false, 1, 0, 'true', '', null, undefined, NaN]
const PAIR_ANY: unknown[] = [0, -0, NaN, '', 'a', '3', true, null, undefined, [1, 2], { a: 1 }]

/**
 * A 3D port's typical value: a sentinel the case swaps for a fresh three.js object of that kind
 * (`grid3d`), one per case, since a node may change what it's given (Transform 3D moves it). The
 * editor wires a 3D port only to its own kind or to an `any` output, so the grid gives one an
 * object of its kind, `null` or nothing, not the "any" values.
 */
const GRID_3D: Record<string, { $grid3d: string }> = Object.fromEntries(
  ['object3d', 'scene3d', 'camera3d', 'material3d', 'light3d'].map((t) => [t, { $grid3d: t }]),
)
const SET_3D = (type: string): unknown[] => [GRID_3D[type], null, undefined]
const SEQ_3D: (keyof typeof GRID_3D | null | undefined)[] = ['x', 'x', null, 'x', undefined, 'x', 'x', null, 'x', 'x', undefined, 'x']


function pairSet(type: string): unknown[] {
  if (type in GRID_3D) return SET_3D(type)
  if (type === 'number') return PAIR_NUM
  if (type === 'string') return PAIR_STR
  if (type === 'boolean' || type === 'trigger') return PAIR_BOOL
  return PAIR_ANY
}

function inputSet(type: string): unknown[] {
  if (type in GRID_3D) return SET_3D(type)
  if (type === 'number') return NUM
  if (type === 'string') return STR
  if (type === 'boolean' || type === 'trigger') return BOOL
  return ANY
}

/**
 * The texture a node with a texture input sees as its typical input: the scripted renderer's
 * (tests/helpers/fakeGfx.ts), so an effect renders under every control sweep instead of stopping
 * at "no source".
 */
const GRID_TEXTURE = { $texture: 'grid' }
const GRID_TEXTURE_SIZE: [number, number] = [320, 240]

function typicalInput(type: string): unknown {
  if (type in GRID_3D) return GRID_3D[type]
  if (type === 'number') return 0.37
  if (type === 'texture') return GRID_TEXTURE
  if (type === 'string') return 'abc'
  if (type === 'boolean') return true
  if (type === 'trigger') return 0
  return 'A'
}

type Control = NonNullable<NodeDefinition['controls']>[number]

function optionValues(c: Control): unknown[] {
  const opts = (c.props as { options?: unknown[] } | undefined)?.options ?? []
  return opts.map((o) => (o !== null && typeof o === 'object' && 'value' in o ? (o as { value: unknown }).value : o))
}

function controlSet(c: Control): unknown[] {
  const props = (c.props ?? {}) as { min?: unknown; max?: unknown }
  const out: unknown[] = [c.default]
  switch (c.type) {
    case 'number':
    case 'slider':
      out.push(props.min, props.max, 0, -1, 0.5, 1e21, -0, NaN, '', '2', '3abc', ' 4 ', null, true, 'x')
      break
    case 'select':
      // Numbers too: an index past either end, a fraction (a node that takes an index clamps and rounds).
      out.push(...optionValues(c), 'bogus', '', null, 0, 2, 99, -1, 1.5)
      break
    case 'text':
    case 'textarea':
    case 'code':
      out.push('', 'x', '{a}', 'Hello {a}, {b}, {c}, {d}!', '{{a}}', '{e}{A}{ a}', '$&{a}$1', 5, null, true, [])
      // Patterns, separators and JSON, for the regex, split and parse controls.
      out.push('(b)', '[a-c]+', 'a|', '[', ',', '\\n', 'b', 'gi', 'y', 'x', '{"a":1}', '[1,2]', '42', 'a.b')
      break
    case 'data':
      out.push('[]', '[{"operator":">","value":"0.5"},{"operator":"otherwise"}]', '[{"operator":"matches regex","value":"^a"}]', '[{"operator":"==","value":5}]', '[null]', 'null', '5', '"abc"', '{"length":2,"0":{"operator":"is true"}}', 'not json', [], {}, null)
      break
    case 'toggle':
    case 'checkbox':
    case 'boolean':
      out.push(true, false, 1, 0, 'true', null)
      break
    case 'color':
      // CSS as three's `Color.setStyle` and the canvas read it: hex long and short, a channel on
      // either side of sRGB's linear segment (11 and 12 of 255), keywords (an inherited name
      // too), rgb() whole and in percent, hsl(), alpha, and what isn't a colour.
      out.push('#ff8800', '#0b0b0b', '#0c0c0c', '#AbC', 'RebeccaPurple', 'constructor', 'rgb(255, 0, 128)', 'rgba(10,20,30,0.5)')
      out.push('rgb(50%, 25%, 100%)', 'hsl(120, 50%, 50%)', 'hsl(-30,100%,25%)', 'hsla(200, 30%, 60%, 0.2)', '#12345', 'bogus', '', 0xff8800, NaN, null)
      break
    default:
      out.push(null)
  }
  return out.filter((v, i) => v !== undefined || i === 0)
}

const SEQ_DT = [1 / 60, 0.1, 0, 0.5, -0.016, 1 / 30, 0.25, 1 / 60, 2, 1 / 120, 0.05, 1 / 60]
const SEQ_NUM: unknown[] = [0, 0.25, 1, -3, '2', NaN, 7.5, 7.5, undefined, 1e21, ' 4 ', -0.5]
const SEQ_TRIG: unknown[] = [0, 1, 1, 0, 1, 0, 0, 1, true, false, 2, 0]
const SEQ_ANY: unknown[] = [1, 'a', { a: 1 }, undefined, null, [1], 2, 2, 'b', -0, NaN, 'end']
const SEQ_STR: unknown[] = ['a', '', 'b{a}', 3, null, undefined, 'c', 'c', [1], { x: 1 }, 'd', '$&']

function seqValue(type: string, f: number): unknown {
  if (type in GRID_3D) return SEQ_3D[f] === 'x' ? GRID_3D[type] : SEQ_3D[f]
  if (type === 'number') return SEQ_NUM[f]
  if (type === 'boolean' || type === 'trigger') return SEQ_TRIG[f]
  if (type === 'string') return SEQ_STR[f]
  return SEQ_ANY[f]
}

type Frame = Omit<RunNodeOptions, 'nodeId'>

/** Each node's own scenarios (`node.vectors.ts` beside its `node.ts`), by node id. */
const VECTORS: Record<string, NodeVectors> = NODE_STORIES

function sequenceCases(id: string): Frame[][] {
  return (VECTORS[id]?.sequences ?? []).map((frames) =>
    frames.map(({ inputs, controls, dt, t, frame, perfNow, dateNow }, f) => ({
      inputs,
      controls,
      deltaTime: dt ?? 0.1,
      totalTime: t ?? 1 + f * 0.1,
      frameCount: frame ?? f,
      perfNow,
      dateNow,
    })),
  )
}

function extraCases(id: string): Frame[][] {
  return (VECTORS[id]?.extra ?? []).map(({ inputs, controls }) => [
    { inputs, controls, deltaTime: 1 / 60, totalTime: 1, frameCount: 1 },
    { inputs, controls, deltaTime: 1 / 60, totalTime: 1.02, frameCount: 2 },
  ])
}

/**
 * Control values the grid leaves out, by node, for bugs of the app's (in docs/agents/HANDOFF.md),
 * not behaviours to record:
 * - three.js allocates per segment, these controls have no maximum, and 1e21 segments runs the
 *   tab out of memory;
 * - Instances 3D's two colours are module-level, shared by every Instances 3D node: a colour three
 *   can't read keeps the one set last, by whichever node, in whichever case ran before.
 */
const UNREADABLE_COLOURS = ['#12345', 'bogus', '', 0xff8800, NaN]
const GRID_OMIT: Record<string, Record<string, unknown[]>> = {
  'sphere-3d': { widthSegments: [1e21], heightSegments: [1e21] },
  'cylinder-3d': { radialSegments: [1e21] },
  'torus-3d': { radialSegments: [1e21], tubularSegments: [1e21] },
  'instances-3d': { color: UNREADABLE_COLOURS, color2: UNREADABLE_COLOURS },
}

function gridCases(def: NodeDefinition): Frame[][] {
  const inputs = def.inputs ?? []
  const controls = def.controls ?? []
  const defaults: Record<string, unknown> = Object.fromEntries(controls.map((c) => [c.id, c.default]))
  const typical: Record<string, unknown> = Object.fromEntries(inputs.map((p) => [p.id, typicalInput(p.type)]))
  const three = (ins: Record<string, unknown>, ctl: Record<string, unknown>): Frame[] => {
    const dts = [1 / 60, 0.05, 0.016]
    let t = 0
    return dts.map((dt, f) => {
      t += dt
      return { inputs: f < 2 ? ins : {}, controls: ctl, deltaTime: dt, totalTime: t, frameCount: f }
    })
  }
  const sequence = (ctl: Record<string, unknown>): Frame[] => {
    let t = 3.7
    return SEQ_DT.map((dt, f) => {
      t += dt
      return {
        inputs: Object.fromEntries(inputs.map((p) => [p.id, seqValue(p.type, f)])),
        controls: ctl,
        deltaTime: dt,
        totalTime: t,
        frameCount: 100 + f,
      }
    })
  }

  const cases: Frame[][] = [three({}, defaults)]
  for (const p of inputs) for (const v of inputSet(p.type)) cases.push(three({ [p.id]: v }, defaults))
  const one = (ins: Record<string, unknown>): Frame[] => [{ inputs: ins, controls: defaults, deltaTime: 1 / 60, totalTime: 1 / 60, frameCount: 0 }]
  for (let i = 0; i < inputs.length; i++) {
    for (let j = i + 1; j < inputs.length; j++) {
      const [p, q] = [inputs[i], inputs[j]]
      for (const v of pairSet(p.type)) for (const w of pairSet(q.type)) cases.push(one({ [p.id]: v, [q.id]: w }))
    }
  }
  const omit = GRID_OMIT[def.id] ?? {}
  for (const c of controls) {
    for (const v of controlSet(c)) if (!omit[c.id]?.includes(v)) cases.push(three(typical, { ...defaults, [c.id]: v }))
  }
  cases.push(sequence(defaults))
  for (const c of controls) {
    if (c.type === 'select') for (const v of optionValues(c)) cases.push(sequence({ ...defaults, [c.id]: v }))
  }
  return cases
}


// Always runs: a misspelled node, input or control id in a node.vectors.ts would run nothing (an
// unknown input is never read, an unknown control is never looked at) and pass. Private keys
// (`_expandError`, `_dynamicOutputs`) are the engine's and aren't declared.
describe('vector grid tables', () => {
  it('name real nodes, inputs and controls', async () => {
    const problems: string[] = []
    // Wired on purpose though undeclared (a file can wire any port id): template's built-in
    // {{time}} and {{frame}} win over inputs of those names; Graph's points past the first, ports
    // its view adds as Points goes up (to 8).
    const graphPoints = [1, 2, 3, 4, 5, 6, 7].flatMap((i) => [`x${i}`, `y${i}`])
    // The Workstation's level inlets, one per track (`_dynamicInputs`).
    const levels = Array.from({ length: 8 }, (_, i) => `level_t${i + 1}`)
    const undeclared: Record<string, string[]> = { template: ['time', 'frame'], graph: graphPoints, 'bellows-workstation': levels }
    // Read though undeclared (the engine hands an executor all of a node's data): Visual
    // Gamepad's touches, which its component writes to `node.data.interactive`; Transform 2D's
    // pivot, which it reads but declares no control for (so only saved data can set it); Mesh
    // Warp's grid, saved as `points` because fifty number fields would be no use; EEG Classify's
    // trained model, which Train saves in its data; DMX Out's interface's USB ids, which Choose
    // interface… saves for kiosk mode; the voice nodes' Reverb Send, gone in 1.4.0, which flows
    // saved before keep and `resolveVoiceConfig` still reads (the nodes zero it); Audio Input's
    // Enabled, which it reads though no version declared it.
    const undeclaredControls: Record<string, string[]> = {
      'audio-input': ['enabled'],
      'bellows-instrument': ['sendLevel'],
      'poly-voice': ['sendLevel'],
      'dmx-out': ['usb'],
      'eeg-classify': ['model'],
      'gamepad-visual': ['interactive'],
      'transform-2d': ['pivotX', 'pivotY'],
      'mesh-warp': ['points'],
    }
    // Shader's uniforms are its ports and controls (`_dynamicInputs`, `_dynamicControls`): the
    // ones its frame's code declares, or a preset's.
    const presetUniforms = [...SHADER_PRESETS, ...FX_PRESETS].flatMap((p) => p.uniforms.map((u) => u.name))
    const uniformsOf = (id: string, f: Step): string[] =>
      id !== 'shader' ? [] : [...presetUniforms, ...(typeof f.controls?.code === 'string' ? parseUniformsFromCode(f.controls.code).map((u) => u.name) : [])]
    const tables: Array<[string, Step[]]> = Object.entries(VECTORS).map(([id, v]) => [id, [...(v.extra ?? []), ...(v.sequences ?? []).flat(), ...(v.net ?? []).flat()]])
    for (const [id, frames] of tables) {
      const load = nodeModules[id]
      if (!load) {
        problems.push(`${id}: no such node`)
        continue
      }
      const def = (await load()).definition
      const inputs = new Set((def.inputs ?? []).map((p) => p.id))
      const controls = new Set((def.controls ?? []).map((c) => c.id))
      for (const f of frames) {
        const uniforms = uniformsOf(id, f)
        for (const k of Object.keys(f.inputs ?? {})) if (!inputs.has(k) && !k.startsWith('_') && !undeclared[id]?.includes(k) && !uniforms.includes(k)) problems.push(`${id}: no input ${k}`)
        for (const k of Object.keys(f.controls ?? {})) if (!controls.has(k) && !k.startsWith('_') && !undeclaredControls[id]?.includes(k) && !uniforms.includes(k)) problems.push(`${id}: no control ${k}`)
      }
    }
    expect([...new Set(problems)]).toEqual([])
    // It imports every ported node's module: slow under a full run's load.
  }, 60_000)
})

/**
 * The nodes on bellows' shared kernel. bellowsjs keeps a page's state in its module (the boot count
 * its kernels' seeds number from, the param names it has interned), and a grid case is a fresh
 * page: each would need its own copy of bellowsjs, thousands of imports. Their stories
 * (`node.vectors.ts`) take them through odd values instead.
 */
const KERNEL_NODES = ['bellows-instrument', 'synth', 'poly-voice', 'bellows-delay', 'bellows-dynamics', 'bellows-eq', 'bellows-filter', 'bellows-modulation', 'bellows-reverb', 'bellows-saturator', 'bellows-spectral', 'bellows-workstation', 'bellows-speak', 'bellows-singer', 'bellows-beatbox', 'bellows-vocal-keys', 'bellows-mouth-voice', 'bellows-soundfont', 'bellows-granular', 'sfz-instrument']

/**
 * Nodes left to their stories (their generated cases skipped): CLASP Connection dials on its own
 * and waits for the relay within the frame, so every grid case would sit out its ten-second
 * connect on a socket that never opens; Graph makes a point for each count below Points, which
 * the grid sets to 1e21 and Infinity; Store's writes wait on a 200 ms timer, which the grid's
 * page timers never fire within a case while its frame times jump seconds; Audio Player's file
 * loads through the network and the decoder, which its stories script; Record Audio's WAV takes
 * run on its worklet and the page's clock (their length, their file's name), which its stories
 * script and the grid doesn't.
 */
/** Nodes on a worklet of LATCH's own (an audio tap, the Looper's). */
const WORKLET_NODES = new Set(['loudness', 'key-detect', 'audio-features', 'looper', 'audio-code'])
const NO_GRID = new Set(['clasp-connection', 'graph', 'store', 'audio-player', 'record-audio', ...KERNEL_NODES])
/**
 * Nodes whose load starts with a promise chain that reaches the network before the frame ends
 * natively (3D Model: three's FileLoader fetches after a few awaits; Gaussian Splat: Spark's
 * worker, run in this thread; the FFmpeg nodes, whose runs read a source and load ffmpeg.wasm a
 * few promises on): settled after the call, so the fetch is logged in the frame that
 * made it, as net.test.ts settles them, and their fetches go to the scripted network (which
 * answers none here) rather than happy-dom's.
 */
const MODEL_NODES = new Set(['gltf-loader', 'splat-3d', 'ffmpeg-probe', 'ffmpeg-convert', 'ffmpeg-trim', 'ffmpeg-extract-frames', 'ffmpeg-frames-to-video'])

describe.skipIf(!recorder)('vector grid', () => {
  // A node that opens its own socket (OSC) gets the scripted network's, which never connects: the
  // grid stays off the real network, and the replay sees the same dials.
  const fake = installFakeNet()
  net.store = fake.store
  gfx.renderer = fake.gfx.renderer
  // The overlays' 2D canvases (happy-dom has none), logged into the renderer's uploads and reads.
  installFakeCanvas((ops, rect) => fake.gfx.canvasRead(ops, rect), {
    drawn: (c) => fake.gfx.drawnScriptCanvas(c),
    upload: (c, t) => fake.gfx.uploadScriptCanvas(c, t),
  })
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
  fake.audio.install()
  vi.stubGlobal('WebSocket', fake.WebSocket)
  // A browser's, which happy-dom lacks: the 3D nodes test `instanceof WebGLTexture` before a
  // canvas, and nothing on a wire is one.
  vi.stubGlobal('WebGLTexture', class WebGLTexture {})
  // The Gamepad node lists the scripted pads (none here), not whatever the test DOM has.
  Object.defineProperty(navigator, 'getGamepads', { value: fake.getGamepads, configurable: true })
  // The Webcam asks the scripted camera (none here) and plays it in a fake <video>.
  Object.defineProperty(navigator, 'mediaDevices', { value: fake.cameras.mediaDevices, configurable: true })
  // Location watches the scripted geolocation (none here), not the test DOM's.
  Object.defineProperty(navigator, 'geolocation', { get: fake.geolocation, configurable: true })
  installFakeVideo()
  // CLASP Video Send's and Receive's codecs.
  fake.codecs.install()
  // Image Loader's pictures: logged, and never settling (a grid scripts none).
  installFakeImage(() => fake.images)
  // Downloads: the fake's, which logs each file.
  setSaveFile((blob, name) => fake.saveFile(blob, name))
  // Ends the last case as a Stop does, and lets what Stop began finish (MIDI File Recorder writes
  // its take after an await) before the log is cleared: it is the last case's, not the next one's.
  const teardown = async () => {
    freshNodeState()
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
    fake.reset()
  }
  const ids = Object.keys(nodeModules)
    .map((id) => ({ id }))
    .filter(({ id }) => recorder?.wants(id))

  it.each(ids)('$id', async ({ id }) => {
    const loaded = onCore(await nodeModules[id]())
    // A node on a worklet of LATCH's own makes it after its first call: settled within the frame,
    // as the native port makes it then.
    const spec = WORKLET_NODES.has(id) || MODEL_NODES.has(id) ? { ...loaded, executor: async (ctx: Parameters<typeof loaded.executor>[0]) => {
      const out = await loaded.executor(ctx)
      if (WORKLET_NODES.has(id)) await landWorkletModules()
      settleCore()
      await settle()
      return out
    } } : loaded
    if (spec.definition.id !== id) throw new Error(`${file} defines ${spec.definition.id}, not ${id}`)
    await VECTORS[id]?.prepare?.()
    const cases = [...(NO_GRID.has(id) ? [] : gridCases(spec.definition)), ...extraCases(id), ...sequenceCases(id)]
    const textured = spec.definition.inputs.some((p) => p.type === 'texture')
    // The grid texture, also as a node's own sequences name it (`{ $texture: 'grid' }`).
    const isGridTexture = (v: unknown) =>
      v === GRID_TEXTURE || (typeof v === 'object' && v !== null && Object.keys(v).length === 1 && (v as { $texture?: unknown }).$texture === GRID_TEXTURE.$texture)
    // This case's 3D objects, made on first use (outside the node's call, so three's uuid draws
    // aren't the node's).
    let objects = new Objects3d()
    const object3d = (v: unknown): unknown => objects.resolve(v)
    const withTextures = (inputs: Record<string, unknown> | undefined) =>
      inputs && Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, isGridTexture(v) ? fake.gfx.texture(GRID_TEXTURE.$texture) : object3d(v)]))
    const pageFetch = globalThis.fetch
    const pageBitmap = globalThis.createImageBitmap
    if (MODEL_NODES.has(id)) {
      globalThis.fetch = fake.fetch as typeof fetch
      globalThis.createImageBitmap = fake.bitmaps.create as typeof createImageBitmap
    }
    try {
      // Three's FileLoader keeps the URLs it waits on for the page: each case's fail after it,
      // and those of the loads that were waiting for one of Spark's workers.
      const letGo = async () => {
        if (!MODEL_NODES.has(id)) return
        freshNodeState()
        fake.abandonFetches()
        await settle()
        while (fake.abandonFetches() > 0) await settle()
      }
      for (let i = 0; i < cases.length; i++) {
        await letGo()
        await teardown()
        fake.inlineData = MODEL_NODES.has(id)
        fake.inlinePictures = id === 'gltf-loader'
        // Store's values, MIDI File Player's songs and the picked files: a module's, which a fresh engine's native
        // side starts without.
        __resetStoreForTest()
        __clearSongCacheForTest()
        __resetFileAccessForTest()
        // A fresh page's FFmpeg: nothing loaded, no runs kept.
        __resetEngineForTest()
        __resetFfmpegRunsForTest()
        clearAllOverrides()
        // The grid texture's size, which the replay learns from the case's first frame.
        if (textured) await fake.apply([{ texture: [GRID_TEXTURE.$texture, ...GRID_TEXTURE_SIZE] }])
        objects = new Objects3d()
        for (const frame of cases[i]) {
          // The audio context's clock: the frame's time, as the replay reads it.
          fake.audio.time = frame.totalTime ?? 0
          try {
            await runNode(spec, { ...frame, inputs: withTextures(frame.inputs), nodeId: `grid-${i}` })
          } catch {
            // Recorded as an error frame, which the native side must fail the same way. The case
            // goes on: the engine runs a node again the frame after it throws, on whatever state
            // the throw left, so what a node does after an error is recorded too.
          }
        }
      }
      await letGo()
      await teardown()
    } finally {
      globalThis.fetch = pageFetch
      globalThis.createImageBitmap = pageBitmap
    }
    // A node whose file imports its editor component (Function's) takes a while to load.
  }, 60_000)
})
