/**
 * Whole-flow vectors for the native core (N1 of docs/agents/plans/RUST_REWORK_PLAN_2026-12.md §5):
 * each flow in `native/flows/`, and each gallery flow whose node types are all ported, runs through
 * the real ExecutionEngine (every built-in executor, every definition registered) on a mocked
 * clock. Every node's outputs and error badge (`lastError`) are recorded each frame, with the clock
 * reading, into `<LATCH_VECTORS>/_flows/<name>.json` together with the document that ran.
 * `latch-core`'s engine replays them. Only runs with LATCH_VECTORS=<dir>.
 *
 * A file may hold several flows (`exportedFlows`, as a flow that runs subflows is saved): it loads
 * as the app imports it (`migrateToExport`), the flow named by `activeFlowId` runs, and its Subflow
 * and Replicator nodes run the file's subflows. The nodes they expand into are recorded too, under
 * their expanded ids; past EXPANDED_IN_FULL nodes, only the Subflow and Replicator ones (what
 * reports the expansion's errors), to keep the file small.
 *
 * A file's top-level `testScript` sets and clears runtime overrides (`engine/overrides.ts`, as a
 * MIDI binding or a scene morph would) before given frames; each frame's record lists what was
 * applied, so the native replay applies the same. `{ "$undef": true }` stands for undefined. A
 * `restart` step stops the engine and starts it again (Stop then Play) before its frame; a `graph`
 * step replaces the running flow's nodes and edges (an edit in the editor: `updateGraph`), and the
 * record holds the edited document.
 *
 * The file's flows are the flows store's, the running one active, and the app's graph watcher
 * (composables/useExecutionEngine.ts) is set up as the app has it: a node's write to its own data
 * (`handleSpecialOutputs`: a Shader loading its preset) lands in the store and rebuilds the graph,
 * for a node in a subflow every copy of it. The engine keeps running the documents' own node
 * objects, as before.
 *
 * Each flow draws on its own scripted renderer (tests/helpers/fakeGfx.ts; its log isn't kept),
 * kept across Stop and Play as the app's is, so a texture output is the name the native replay's
 * renderer gives it. Main Output's surface and wake lock do nothing here.
 */
import { afterAll, beforeAll, describe, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick, watch } from 'vue'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'
import { nodeSpecs } from '@/registry/nodeRegistry'
import { ExecutionEngine } from '@/engine/ExecutionEngine'
import { engineApp } from '@/stores/engineApp'
import { HybridEngine, loadCore } from '@/engine/hybrid'
import { builtinExecutors } from '../../helpers/builtins'
import { collectedLifecycles } from '@/engine/nodeState'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { db } from '@/services/database'
import { useFlowsStore } from '@/stores/flows'
import { __setFlowsForTest, type FlowsLike } from '@/services/flowOfNode'
import { forgetAllPrunedWires } from '@/stores/flows/subflowOps'
import { usePresetsStore } from '@/stores/presets'
import { hostsSubflow } from '@/engine/expandGraph'
import { expandGraph } from '@/engine/expandGraph'
import { setOverride, clearOverride, clearAllOverrides } from '@/engine/overrides'
import { docToFlowState } from '@/services/flowDoc'
import { flowSnippets } from '@/data/flow-snippets'
import { snippetToDoc } from '@/utils/llmReference'
import { FORMAT_VERSION, migrateToExport, type LatchFlowDoc } from '@/services/fileFormat'
import type { FlowState } from '@/stores/flows'
import { prepareNodes } from '../../helpers/nodeStories'
import { encodeValue, freshThreeIds, fromThreeUuid, VECTOR_FORMAT } from '../../helpers/vectorRecorder'
import { FakeGfx } from '../../helpers/fakeGfx'
import { FakeCv } from '../../helpers/fakeCv'
import { FakeMediaPipe } from '../../helpers/fakeMediaPipe'
import { resetOpenCVNodeDisposal } from '@latch/engine-ts/executors/opencv'
import { installFakeCanvas } from '../../helpers/fakeCanvas'
import { FakeCameras, installFakeVideo, setCameraClock } from '../../helpers/fakeCamera'
import { FakeImages, installFakeImage } from '../../helpers/fakeImage'
import { FakeAudio, landWorkletModules } from '../../helpers/fakeAudio'
import { FakeThree } from '../../helpers/fakeThree'
import { response, settle } from '../../helpers/fakeNet'
import { FakeAi } from '../../helpers/fakeAi'
import { FakeLive2D } from '../../helpers/fakeLive2D'
import { FakeFfmpeg } from '../../helpers/fakeFfmpeg'
import { FakeRecorder } from '../../helpers/fakeRecorder'
import { FakeFiles } from '../../helpers/fakeFiles'
import { __resetEngineForTest, __setCoreFetchForTest } from '@/services/media/ffmpeg'
import { __resetFfmpegRunsForTest } from '@latch/engine-ts/shared/ffmpeg/shared'
import { setSaveFile } from '@/services/capture/recorder'
import type { FlowFrame, FlowVectorFile, RecordedStep, ScriptStep } from '../../helpers/vectorFormat'
import { installBlobBytes } from '../../helpers/fakeBlob'

const gfx = vi.hoisted(() => ({ renderer: undefined as unknown }))
const cvHold = vi.hoisted(() => ({ cv: undefined as unknown }))
const mpHold = vi.hoisted(() => ({ mp: undefined as unknown }))
const aiHold = vi.hoisted(() => ({ ai: undefined as unknown }))
const l2dHold = vi.hoisted(() => ({ live2d: undefined as unknown as FakeLive2D }))
// ffmpeg.wasm (tests/helpers/fakeFfmpeg.ts): each flow's own, its log not kept.
const ffHold = vi.hoisted(() => ({ ff: undefined as unknown as FakeFfmpeg }))
vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: function FFmpeg() {
    return ffHold.ff.make()
  },
}))
// three.js itself, its WebGLRenderer faked (tests/helpers/fakeThree.ts) as the grid has it: the
// app's ThreeRenderer runs on real scenes, and each flow numbers its draws from 1, as a native
// run's host does (its log isn't kept: a flow's outputs are what's compared).
const threes = vi.hoisted(() => ({ fake: undefined as unknown as FakeThree }))
vi.mock('three', async (importOriginal) => {
  const three = await importOriginal<typeof import('three')>()
  return {
    ...three,
    WebGLRenderer: function WebGLRenderer(params?: { canvas?: HTMLCanvasElement }) {
      return threes.fake.renderer(three, params)
    },
    // Environment 3D's light: three's generator, its passes one logged call.
    PMREMGenerator: function PMREMGenerator(renderer: import('three').WebGLRenderer) {
      return threes.fake.pmrem(three, renderer)
    },
  }
})
// Environment 3D's HDRI: the host's load, settled by the story (fakeThree.ts).
vi.mock('three/examples/jsm/loaders/HDRLoader.js', () => ({
  HDRLoader: class {
    loadAsync(url: string) {
      return threes.fake.hdrLoad(url)
    }
  },
}))
// The asset library as a browser that has kept nothing: a sample is read from the site, its URL
// answered at once (as the native replay's host answers it), and anything else isn't there.
vi.mock('@/services/assets/AssetStorage', async (importOriginal) => {
  const { isSampleId, sampleById, sampleUrl } = await import('@/services/assets/samples')
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    assetStorageManager: {
      getAssetUrl: async (id: string) => {
        const sample = isSampleId(id) ? sampleById(id) : undefined
        return sample ? sampleUrl(sample) : null
      },
    },
  }
})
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
// Audio (tests/helpers/fakeAudio.ts), as net.test.ts has it: Tone's pieces, the master and Web
// Audio are the flow's fake (its log isn't kept: a flow's outputs are what's compared), and each
// flow with an audio node gets a fresh bellowsjs, as a native run starts fresh.
const sound = vi.hoisted(() => ({
  fake: undefined as unknown as { tone: Record<string, unknown>; audioManager: Record<string, unknown> },
  current: undefined as undefined | Record<string, unknown>,
  loaded: undefined as undefined | Record<string, unknown>,
  flows: 0,
}))
vi.mock('tone', async (importOriginal) => {
  const tone = await importOriginal<Record<string, unknown>>()
  const audio = () => sound.fake.tone as Record<string, (...a: unknown[]) => unknown>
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
  const fake = () => sound.fake.audioManager as Record<string, (...a: unknown[]) => unknown>
  return {
    ...mod,
    audioManager: new Proxy(mod.audioManager, {
      get: (target, key) => (typeof key === 'string' && key in fake() ? fake()[key] : Reflect.get(target, key)),
    }),
  }
})
vi.mock('@/services/audio/microphones', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>()
  return { ...mod, microphones: new Proxy({}, { get: (_, key) => (sound.fake.microphones as Record<string | symbol, unknown>)[key] }) }
})
vi.mock('bellowsjs', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>()
  sound.current ??= mod
  sound.loaded = mod
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(mod)) Object.defineProperty(out, key, { enumerable: true, get: () => sound.current![key] })
  return out
})
vi.mock('bellowsjs/bellows.wasm?url', async () => {
  const fs = await import('node:fs')
  return { default: new WebAssembly.Module(fs.readFileSync('node_modules/bellowsjs/dist/bellows.wasm')) }
})
/**
 * The audio nodes: bellows' kernel boots through promises the fake answers at once, so each one's
 * run settles before the next node's (natively the boot lands as the node that asked returns).
 */
const AUDIO_NODES = new Set(['audio-output', 'bellows-instrument', 'synth', 'poly-voice', 'bellows-reverb', 'bellows-modulation', 'bellows-delay', 'bellows-dynamics', 'bellows-filter', 'bellows-saturator', 'bellows-eq', 'bellows-spectral', 'bellows-workstation', 'bellows-speak', 'bellows-singer', 'bellows-beatbox', 'bellows-vocal-keys', 'bellows-mouth-voice'])
/** The voice nodes (singerManager.ts), whose page keeps the pronouncing dictionary once loaded. */
const VOICE_NODES = new Set(['bellows-speak', 'bellows-singer', 'bellows-beatbox', 'bellows-vocal-keys', 'bellows-mouth-voice'])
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
        const cv = cvHold.cv as unknown as Record<string | symbol, unknown>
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
          const mp = mpHold.mp as unknown as Record<string | symbol, unknown>
          const from = k in mp ? mp : service
          const v = from[k]
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(from) : v
        },
      },
    ),
  }
})
// The AI service: the fake's (tests/helpers/fakeAi.ts) for what it models (no model loaded, the
// detectors' noise boxes, landing as the next frame starts), the app's for the rest.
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
          const from = faked.has(k) ? (aiHold.ai as Record<string | symbol, unknown>) : service
          const v = from[k]
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(from) : v
        },
      },
    ),
  }
})
// Live2D: Cubism Core and the renderer, the fake's (tests/helpers/fakeLive2D.ts), loaded before
// the flows as natively they're there from the start.
vi.mock('@/registry/characters/live2d/core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadCore: () => Promise.resolve(0x05010000),
}))
vi.mock('@/registry/characters/live2d/runtime', () => ({
  startLive2D: () => Promise.resolve(0x05010000),
  Live2DView: function Live2DView(width: number, height: number) {
    return l2dHold.live2d.view(width, height)
  },
}))
vi.mock('@/services/visual/readback', () => ({
  createAsyncReader: (webgl: { reader(w: number, h: number): unknown }, w: number, h: number) => webgl.reader(w, h),
}))
vi.mock('@/services/output/frames', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  updateOutputSurface: () => {},
}))
vi.mock('@/services/output/wakeLock', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  holdScreenAwake: () => () => {},
}))

// A flow's session token (services/flowOfNode.ts) is drawn with Math.random the first time a
// node's resources are looked up in it (a CONDUYT Board finding its port): the host's bookkeeping,
// not a node's, so the draw isn't handed to the native engine, whose host keys resources its own way.
const host = vi.hoisted(() => ({ quiet: 0 }))
vi.mock('@/services/flowOfNode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/flowOfNode')>()
  const quietly =
    <A extends unknown[], R>(f: (...a: A) => R) =>
    (...a: A): R => {
      host.quiet++
      try {
        return f(...a)
      } finally {
        host.quiet--
      }
    }
  return { ...actual, resourceKey: quietly(actual.resourceKey), resourceAlive: quietly(actual.resourceAlive) }
})

const dir = process.env.LATCH_VECTORS
/**
 * LATCH_ENGINE=hybrid: run each flow on the browser's Rust core (engine/hybrid, `npm run
 * build:core` first) with the page's nodes beside it, and compare every frame with the TypeScript
 * engine's recording in `_flows/<name>.json` (made by a run without it), its random draws replayed.
 */
const hybrid = process.env.LATCH_ENGINE === 'hybrid'
/**
 * The Rust core's math is the `libm` crate's, not V8's: a sine can land a few ulps away, and what
 * it reaches shows the drift. The native replay allows it downstream of those nodes (DRIFT,
 * latch-nodes tests/common); here it's allowed anywhere, in numbers and in numbers in text, and
 * near zero as an absolute DRIFT.
 */
const DRIFT = 1e-12
const NUMBER_IN_TEXT = /-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi
function closeNumbers(a: number, b: number): boolean {
  if (Object.is(a, b)) return true
  if (a === 0 || b === 0 || !Number.isFinite(a) || !Number.isFinite(b)) return false
  // Relative, with a floor: a quaternion's near-zero part carries its neighbours' absolute drift.
  return Math.abs(a - b) <= DRIFT * Math.max(Math.abs(a), Math.abs(b), 1)
}
/** Where two recorded values first differ: a path and both values, short. */
function firstDiff(a: unknown, b: unknown, at = ''): string | null {
  if (sameWithin(a, b)) return null
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    for (const k of keys) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`)
      if (d) return d
    }
    return `${at}: key order ${JSON.stringify(Object.keys(a)).slice(0, 120)} → ${JSON.stringify(Object.keys(b)).slice(0, 120)}`
  }
  return `${at}: ${JSON.stringify(a)?.slice(0, 160)} → ${JSON.stringify(b)?.slice(0, 160)}`
}
/**
 * Flows where something lands a frame later on the core, and how many frames in a row may differ for
 * it, the next being the recording's again: new splats, in the description taken between frames, one;
 * Boxy's card, whose address and bytes are asked for a frame apart, two (its Done pulse is late too).
 * Their three.js objects are numbered by frame, since the recording numbered them in the order it
 * first saw them.
 */
const LANDS_LATER: Record<string, number> = { splats: 1, 'gallery-splat-galaxy': 1, 'gallery-talk-with-boxy': 2 }
function numberedByFrame<T>(outputs: T): T {
  const ids = new Map<number, number>()
  return JSON.parse(JSON.stringify(outputs), (k, v) => {
    if (k !== 'id' || typeof v !== 'number') return v
    if (!ids.has(v)) ids.set(v, ids.size + 1)
    return ids.get(v)
  })
}
/** Equal as the recording has it, numbers within DRIFT. */
function sameWithin(a: unknown, b: unknown): boolean {
  // The core's own object (a board, a physics world) is its name to a page.
  if (typeof b === 'string' && a && typeof a === 'object' && '$handle' in a) return b === `handle:${a.$handle}`
  if (typeof a === 'number' && typeof b === 'number') return closeNumbers(a, b)
  if (typeof a === 'string' && typeof b === 'string') {
    if (a === b) return true
    const [na, nb] = [a.match(NUMBER_IN_TEXT) ?? [], b.match(NUMBER_IN_TEXT) ?? []]
    return na.length === nb.length && a.replace(NUMBER_IN_TEXT, '#') === b.replace(NUMBER_IN_TEXT, '#') && na.every((x, i) => closeNumbers(Number(x), Number(nb[i])))
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameWithin(x, b[i]))
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const [ka, kb] = [Object.keys(a), Object.keys(b)]
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameWithin((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  }
  return a === b
}
const CORE_WASM = path.resolve('src/renderer/engine/hybrid/pkg/core_bg.wasm')
const recorder = (globalThis as { __latchVectors?: { wants(id: string): boolean } }).__latchVectors

const FRAMES = 120
/** A gallery snippet runs as long as the N1 exit test asks (RUST_REWORK_PLAN §5). */
const GALLERY_FRAMES = 600
/** Milliseconds between frames, cycled: steady, uneven, a stall (clamped to 0.25 s) and a repeat. */
const STEPS = [16, 16, 17, 33, 16, 300, 0, 16, 8, 50]
/**
 * The wall clock (`Date.now()`) at frame clock 0: it moves with the frame clock, so a flow's run
 * crosses a second, a minute and an hour a few seconds in (in UTC, as CI records, a day and a
 * year too).
 */
const DATE_ORIGIN = Date.UTC(2026, 11, 31, 23, 59, 56)
/** Up to this many expanded nodes, every one is recorded. */
const EXPANDED_IN_FULL = 1000

interface ScriptHost {
  restart(): void
  /** Run the edited graph; returns the edited document as a load normalizes it. */
  regraph(graph: { nodes: unknown[]; edges: unknown[] }): unknown
}

/** A single document, or several in one file with the one to run named. */
type FlowFile = (LatchFlowDoc | { activeFlowId?: string; exportedFlows: LatchFlowDoc[] }) & { testScript?: ScriptStep[] }

const UNDEF = (v: unknown) => (v && typeof v === 'object' && (v as { $undef?: unknown }).$undef === true ? undefined : v)

/** Apply a frame's script steps; returns them as the record lists them. */
function applyScript(script: ScriptStep[] | undefined, frame: number, host: ScriptHost): RecordedStep[] {
  const applied: RecordedStep[] = []
  for (const step of script ?? []) {
    if (step.frame !== frame) continue
    if ('set' in step) {
      const [node, control, value] = step.set
      setOverride(node, control, UNDEF(value))
      applied.push({ set: [node, control, encodeValue(UNDEF(value))] })
    } else if ('clear' in step) {
      clearOverride(step.clear[0], step.clear[1])
      applied.push({ clear: step.clear })
    } else if ('restart' in step) {
      host.restart()
      applied.push({ restart: true })
    } else if ('graph' in step) {
      applied.push({ graph: host.regraph(step.graph) })
    } else {
      clearAllOverrides()
      applied.push({ clearAll: true })
    }
  }
  return applied
}

/**
 * Types that dial a server of their own accord (a URL in the node, not a connection the panel
 * holds): a gallery flow with one would reach the real relay from the test run. Their stories on
 * the scripted network (`node.vectors.ts`) cover them.
 */
const DIALS = new Set(['clasp-connection'])

/** Flows whose node types are all ported that wait on something else (native/flows-waiting.json). */
const WAITING = (JSON.parse(fs.readFileSync(path.resolve('native/flows-waiting.json'), 'utf8')) as { flows: Record<string, string> }).flows

function flowsToRecord(): Array<{ name: string; source: string; doc: FlowFile; frames: number }> {
  const out: Array<{ name: string; source: string; doc: FlowFile; frames: number }> = []
  const native = path.resolve('native/flows')
  for (const file of fs.readdirSync(native).filter((f) => f.endsWith('.latch')).sort()) {
    out.push({ name: file.replace(/\.latch$/, ''), source: `native/flows/${file}`, doc: JSON.parse(fs.readFileSync(path.join(native, file), 'utf8')), frames: FRAMES })
  }
  for (const s of flowSnippets) {
    // snippetToDoc builds the same document an export writes; its return type is a plain record.
    const doc = snippetToDoc(s, FORMAT_VERSION, (t) => nodeSpecs[t]?.version ?? 1) as unknown as LatchFlowDoc
    if (Object.hasOwn(WAITING, `gallery-${s.id}`)) continue
    if (doc.flow.nodes.length && doc.flow.nodes.every((n) => recorder?.wants(n.type) && !DIALS.has(n.type))) {
      out.push({ name: `gallery-${s.id}`, source: `gallery: ${s.id}`, doc, frames: GALLERY_FRAMES })
    }
  }
  return out
}

/**
 * Nodes whose loads run to their end within the frame they start (their executor settled after
 * it, as an audio node's is): 3D Model, Gaussian Splat and Avatar, whose files the site answers at
 * once, have them by the next frame, as a native run does.
 */
const MODEL_NODES = new Set(['gltf-loader', 'splat-3d', 'avatar', 'avatar-motion'])
/**
 * FFmpeg's and the recorder's nodes: what a run sets going (the core fetched, a file read) gets as
 * far as it can before the next node runs, as in their stories; the host's answers land as frames
 * begin.
 */
const MEDIA_NODES = new Set(['ffmpeg-probe', 'ffmpeg-convert', 'ffmpeg-trim', 'ffmpeg-extract-frames', 'ffmpeg-frames-to-video', 'record-video'])

/**
 * A file three's loaders fetch: one of the site's (public/), or a 404; a `data:` one (a glTF's
 * buffer written into it) its bytes, which the native loader decodes in place; another site's
 * never settles.
 */
function siteFile(url: string): Promise<unknown> {
  const origin = 'http://localhost:3000/'
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',')
    const head = url.slice(5, comma)
    const data = decodeURIComponent(url.slice(comma + 1))
    const bytes = head.endsWith(';base64') ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(data)
    return Promise.resolve(response(url, 200, 'OK', head.replace(/;base64$/, ''), bytes))
  }
  if (!url.startsWith(origin)) return new Promise(() => {})
  const file = path.join(process.cwd(), 'public', decodeURIComponent(new URL(url).pathname))
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return Promise.resolve(response(url, 404, '', null, new Uint8Array()))
  return Promise.resolve(response(url, 200, '', null, new Uint8Array(fs.readFileSync(file))))
}

describe.skipIf(!dir || !recorder)('flow vectors', () => {
  // The overlays' 2D canvases (happy-dom has none): each flow's renderer takes their uploads and
  // reads.
  let flowGfx = new FakeGfx(() => {})
  installFakeCanvas((ops, rect) => flowGfx.canvasRead(ops, rect), {
    drawn: (c) => flowGfx.drawnScriptCanvas(c),
    upload: (c, t) => flowGfx.uploadScriptCanvas(c, t),
  })
  threes.fake = new FakeThree(() => {})
  // OpenCV: the app's worker on the real opencv.js, its log not kept (the outputs are compared).
  const flowCv = new FakeCv(() => {})
  cvHold.cv = flowCv
  const flowMp = new FakeMediaPipe(() => {})
  mpHold.mp = flowMp
  beforeAll(() => flowCv.prepare(), 120_000)
  // Every Blob made keeps its bytes, for the recorder (tests/helpers/fakeBlob.ts).
  let restoreBlobs: () => void = () => {}
  beforeAll(() => {
    restoreBlobs = installBlobBytes()
  })
  afterAll(() => restoreBlobs())
  l2dHold.live2d = new FakeLive2D(() => {})
  beforeAll(async () => {
    await (await import('@/registry/characters/live2d/renderer')).loadLive2D()
  })
  // A 640 × 480 camera, which the native replay's host has too when nothing is scripted.
  let cameras = new FakeCameras(() => {})
  Object.defineProperty(navigator, 'mediaDevices', { get: () => cameras.mediaDevices, configurable: true })
  installFakeVideo()
  // Pictures: a flow scripts none, so a load never settles (here and in the replay).
  const images = new FakeImages(() => {})
  installFakeImage(() => images)
  // Recording (tests/helpers/fakeRecorder.ts): a take's file and a frame's PNG land as the next
  // frame begins. A download goes nowhere (the replay's host saves nothing either).
  const flowRec = new FakeRecorder(() => {})
  flowRec.install()
  // Blob URLs named as the stories name them (fakeFiles.ts), counted from 1 for each flow as a
  // native run's host counts them.
  const flowFiles = new FakeFiles(() => {}, async () => {})
  setSaveFile(() => {})
  // FFmpeg's core is the app's to fetch: a URL at once, as the stories have it.
  beforeAll(() => __setCoreFetchForTest(async () => 'blob:core'))
  // When the flow before has ended. One whose time is up goes on: a flow starting beside it would take
  // its clock and its Math.random for the real ones, and record what the nodes make of that.
  let ended: Promise<void> = Promise.resolve()
  it.each(flowsToRecord())('$name', async ({ name, source, doc, frames: frameCount }) => {
    await ended
    const recordedFile = path.join(dir!, '_flows', `${name}.json`)
    // Every flow the TypeScript run records is replayed: a missing recording is a gap, not a pass.
    if (hybrid && !fs.existsSync(recordedFile)) throw new Error(`${name}: no recording at ${recordedFile} (record with LATCH_VECTORS)`)
    const recording = hybrid ? (JSON.parse(fs.readFileSync(recordedFile, 'utf8')) as FlowVectorFile) : null
    const mismatches: string[] = []
    /** What differed in the frames up to this one, each of them, while something may still be landing. */
    let landing: string[][] = []
    setActivePinia(createPinia())
    const store = useNodesStore()
    for (const d of allNodes) store.register(d)
    const file = migrateToExport(doc)
    const flows: FlowState[] = file.exportedFlows.map((d) => {
      const { flow: f, errors } = docToFlowState(d, (t) => store.getDefinition(t))
      if (errors.length) throw new Error(`${source}: ${errors.join('; ')}`)
      return f
    })
    let flow = flows.find((f) => f.id === file.activeFlowId) ?? flows[0]
    // A lazily loaded library (YAML's) arrives some frames into a run in the app, and is there
    // from the first natively: load it first, so the recording doesn't depend on when it lands. And
    // before the page's blob URLs and fetch are taken over: Draco's worker starts from one.
    await prepareNodes(flows.flatMap((f) => f.nodes.map((n) => n.data?.nodeType as string | undefined)))
    // Only subflows, as the app's resolver allows.
    const resolve = (id: string) => {
      const f = flows.find((x) => x.id === id)
      return f?.isSubflow ? f : undefined
    }
    const recordedIds = (f: FlowState): string[] => {
      const visible = new Set(f.nodes.map((n) => n.id))
      const expanded = expandGraph(f.nodes, f.edges, resolve).nodes.filter((n) => !visible.has(n.id))
      return [
        ...visible,
        ...(expanded.length <= EXPANDED_IN_FULL ? expanded : expanded.filter((n) => n.data?.nodeType === 'subflow' || n.data?.nodeType === 'replicator')).map((n) => n.id),
      ]
    }
    let recorded = recordedIds(flow)
    const activeDoc = file.exportedFlows.find((d) => d.flow.id === flow.id) ?? file.exportedFlows[0]

    threes.fake.reset()
    flowCv.reset()
    flowMp.reset()
    // Three people in front of the camera, the nearest on the left (the native replay's too).
    flowMp.bodies = [[0.34, 0.56, 0.26], [0.66, 0.52, 0.22], [0.5, 0.47, 0.16]]
    // A run starts with Play, whose start hook clears the OpenCV nodes' disposed guard; the flows
    // here aren't started, so the last flow's Stop would keep this one's nodes (the same ids)
    // flagged, and their answers dropped.
    resetOpenCVNodeDisposal()
    // Its three.js objects numbered in the order its outputs are written, frame by frame, as the
    // replay describes them.
    freshThreeIds()
    const audio = new FakeAudio(() => {})
    audio.reset()
    audio.install()
    sound.fake = audio
    if (flows.some((f) => f.nodes.some((n) => AUDIO_NODES.has(n.data?.nodeType as string)))) {
      sound.current = await import(/* @vite-ignore */ `/node_modules/bellowsjs/dist/bellows.js?flow=${++sound.flows}`)
    }
    // A flow of voice nodes starts on a fresh page too: the pronouncing dictionary not loaded yet.
    if (flows.some((f) => f.nodes.some((n) => VOICE_NODES.has(n.data?.nodeType as string)))) {
      (await import('@latch/engine-ts/nodes/audio/bellows-singer/singerManager')).__resetSingersForTest()
    }

    // A fresh page's recorder and FFmpeg: nothing loaded, no runs kept, takes counted from 1.
    flowRec.reset()
    flowFiles.reset()
    flowFiles.install()
    ffHold.ff = new FakeFfmpeg(() => {})
    __resetEngineForTest()
    __resetFfmpegRunsForTest()
    // A fresh AI service: its requests count from 1, as a native run's do.
    const flowAi = new FakeAi(() => {})
    l2dHold.live2d = new FakeLive2D(() => {})
    aiHold.ai = flowAi
    let clock = 1000
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => Math.floor(DATE_ORIGIN + clock))
    // Every Math.random() of a frame, in the order nodes drew them: the native engine is handed
    // the same numbers. three.js's uuid draws aren't a node's (vectorRecorder.ts).
    const random = Math.random
    let draws: number[] = []
    /** The recording's draws for this frame, handed out again (LATCH_ENGINE=hybrid). */
    let replayDraws: number[] = []
    const randomSpy = vi.spyOn(Math, 'random').mockImplementation(() => {
      if (host.quiet || fromThreeUuid(8)) return random()
      const d = replayDraws.shift() ?? random()
      draws.push(d)
      return d
    })
    // A restart step calls start(), which would schedule the requestAnimationFrame loop.
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    // A browser's, which happy-dom lacks: the 3D nodes test `instanceof WebGLTexture` first.
    vi.stubGlobal('WebGLTexture', class WebGLTexture {})
    // Fetches: a flow scripts none, so one never settles (here and in the replay), as pictures;
    // happy-dom's own would go to the network, or fail at once for the site's own files. But for
    // the files three's loaders and Spark's worker fetch (a `Request`, as FileLoader makes) and a
    // sample read by its path: the site's own (public/) are answered at once, as the dev server
    // would, a missing one with a 404.
    const sample = (input: unknown) => typeof input === 'string' && input.startsWith('/samples/')
    vi.stubGlobal('fetch', (input: unknown) =>
      input instanceof Request ? siteFile(input.url) : sample(input) ? siteFile(new URL(input as string, 'http://localhost:3000/').href) : new Promise(() => {}),
    )
    flowGfx = new FakeGfx(() => {})
    gfx.renderer = flowGfx.renderer
    cameras = new FakeCameras(() => {})
    cameras.script({ camera: [640, 480] })
    // Store's reads: the recorder has no IndexedDB, so each fails, some ticks after it's made. How
    // many have settled before each frame is recorded (`storeSettled`), and the native host lands
    // as many, oldest first.
    let storeSettled = 0
    let storeSettledRecorded = 0
    const realGet = db.store.get.bind(db.store) as (...a: unknown[]) => Promise<unknown>
    const getSpy = vi.spyOn(db.store, 'get').mockImplementation(((...a: unknown[]) => {
      const p = realGet(...a)
      p.then(
        () => storeSettled++,
        () => storeSettled++,
      )
      return p
    }) as unknown as typeof db.store.get)
    const engine = hybrid ? new HybridEngine(engineApp(), () => loadCore(fs.readFileSync(CORE_WASM)), { awaitAnswers: true }) : new ExecutionEngine(engineApp())
    if (engine instanceof HybridEngine) {
      if (!(await engine.ready)) throw new Error('the Rust core is not built: npm run build:core')
      // The recordings have bellows' worklets loaded as the first node that plays asks for them.
      for (const m of ['bellows-kernel', 'bellows-voice']) await engine.host.audio.worklets.load(m)
    }
    engine.setSubflowResolver(resolve)
    const runtime = useRuntimeStore()
    const flowsStore = useFlowsStore()
    flowsStore.flows = flows
    flowsStore.activeFlowId = flow.id
    // Which flow a node is in (Store's scopes, kept resources), from this flow's store at once: the
    // app has the flows store loaded before anything runs, where flowOfNode's lazy import would
    // keep the first flow's store for every later one and answer nothing for the first frames.
    __setFlowsForTest(flowsStore as unknown as FlowsLike)
    // The running flow's scenes for Scene Morph, as App.vue connects them.
    usePresetsStore().connect()
    // Subflow and Replicator nodes take their subflows' ports as App.vue keeps them in step: on the
    // load, and after an edit that changes a subflow's ports or which subflow a node runs. A
    // fresh store: no wire removed while recording another flow comes back here.
    forgetAllPrunedWires()
    const unwatchPorts = watch(() => flowsStore.subflowPortsSignature, () => flowsStore.syncSubflowInstances(), { immediate: true })
    /** `referencedSubflows()`: the subflows the running flow runs, nested ones too. */
    const referenced = (): unknown[] => {
      const seen = new Set<string>()
      const out: unknown[] = []
      const visit = (nodes: Array<{ data?: Record<string, unknown> }> | undefined) => {
        for (const n of nodes ?? []) {
          const id = hostsSubflow(n.data?.nodeType) ? n.data?.subflowId : undefined
          if (typeof id !== 'string' || seen.has(id)) continue
          seen.add(id)
          const sub = flowsStore.getFlowById(id)
          if (!sub) continue
          out.push(sub.nodes, sub.edges, sub.subflowInputs, sub.subflowOutputs)
          visit(sub.nodes)
        }
      }
      visit(flowsStore.activeFlow?.nodes)
      return out
    }
    const unwatch = watch(
      () => [flowsStore.activeFlow?.nodes, flowsStore.activeFlow?.edges, ...referenced()],
      () => engine.updateGraph(flow.nodes, flow.edges),
      { deep: true },
    )
    let end = () => {}
    ended = new Promise((resolve) => (end = resolve))
    try {
      for (const [type, fn] of Object.entries(builtinExecutors)) {
        engine.registerExecutor(type, AUDIO_NODES.has(type) || MODEL_NODES.has(type) || MEDIA_NODES.has(type) ? async (ctx) => {
          const out = await fn(ctx)
          await settle()
          return out
        } : fn)
      }
      engine.registerLifecycles(collectedLifecycles())
      engine.updateGraph(flow.nodes, flow.edges)
      const frames: FlowFrame[] = []
      let regraphed = false
      for (let f = 0; f < frameCount; f++) {
        clock += STEPS[f % STEPS.length]
        draws = []
        replayDraws = [...(recording?.frames[f]?.random ?? [])]
        const script = applyScript(doc.testScript, f, {
          restart: () => {
            engine.stop()
            engine.start() // its frame loop is stubbed out: the test drives the frames
          },
          regraph: (graph) => {
            const edited = migrateToExport({ ...activeDoc, flow: { ...activeDoc.flow, ...graph } }).exportedFlows[0]
            const { flow: next, errors } = docToFlowState(edited, (t) => store.getDefinition(t))
            if (errors.length) throw new Error(`${source} frame ${f}: ${errors.join('; ')}`)
            // The editor keeps what an edit didn't change: untouched nodes are the same objects and
            // an edited node's data is spread from its old data (stores/flows.ts applyNodeData), so a
            // value that didn't change stays the same reference (a Constant's list stays === itself).
            const before = new Map(flow.nodes.map((n) => [n.id, n]))
            for (const n of next.nodes) {
              const old = before.get(n.id)?.data as Record<string, unknown> | undefined
              const data = n.data as Record<string, unknown>
              if (!old) continue
              for (const key of Object.keys(data)) {
                if (key in old && isDeepStrictEqual(old[key], data[key])) data[key] = old[key]
              }
            }
            flow = next
            flowsStore.flows = flows.map((f) => (f.id === next.id ? next : f))
            recorded = recordedIds(flow)
            engine.updateGraph(flow.nodes, flow.edges)
            regraphed = true
            return edited
          },
        })
        // An edit settles before the next frame, as one in the editor does before the next
        // animation frame: the watchers (the subflow sync, the graph's) run first.
        if (regraphed) {
          regraphed = false
          await nextTick()
        }
        const settled = storeSettled
        // bellows' clock timer, once a frame (fakeAudio.ts `tickClocks`).
        audio.tickClocks()
        // The OpenCV worker's answers to the last frame, each a message task: done before this one.
        if (flowCv.land()) for (let i = 0; i < 20; i++) await Promise.resolve()
        // The MediaPipe loads due, and what waited on them.
        if (flowMp.land()) for (let i = 0; i < 20; i++) await Promise.resolve()
        // The AI worker's answers to the last frame, read at this frame's time.
        if (flowAi.land()) for (let i = 0; i < 20; i++) await Promise.resolve()
        if (l2dHold.live2d.land()) for (let i = 0; i < 20; i++) await Promise.resolve()
        // ffmpeg.wasm's answers, then the recorder's files: what they set going (a run's next
        // step, a take named and kept) is done before this frame.
        if (ffHold.ff.waiting) {
          ffHold.ff.land()
          await settle()
        }
        if (flowRec.waiting) {
          flowRec.land()
          await settle()
        }
        setCameraClock(clock / 1000)
        await engine.executeFrame()
        // LATCH's own worklet modules finish loading after the frame (fakeAudio.ts).
        await landWorkletModules()
        if (engine instanceof HybridEngine) {
          // What the page loads for the core's nodes lands with the frame: a file, then its decoding.
          for (let i = 0; i < 3; i++) {
            await settle()
            await landWorkletModules()
            engine.settle()
          }
        }
        const outputs: FlowFrame['outputs'] = {}
        const errors: Record<string, string> = {}
        for (const id of recorded) {
          const o = engine.getNodeOutputs(id)
          outputs[id] = o ? Object.fromEntries([...o].map(([k, v]) => [k, encodeValue(v)])) : null
          const e = runtime.getNodeMetrics(id)?.lastError
          if (e != null) errors[id] = e
        }
        if (recording) {
          const want = recording.frames[f]
          const late = LANDS_LATER[name] ?? 0
          const [mine, theirs] = late ? [numberedByFrame(outputs), numberedByFrame(want?.outputs ?? {})] : [outputs, want?.outputs ?? {}]
          const differ: string[] = []
          for (const id of recorded) {
            if (mismatches.length + differ.length >= 8) break
            const got = JSON.stringify(mine[id])
            const was = JSON.stringify(theirs[id] ?? null)
            const diff = got === was ? null : firstDiff(JSON.parse(was), JSON.parse(got ?? 'null'))
            if (diff) differ.push(`frame ${f} ${id} (${flow.nodes.find((n) => n.id === id)?.data?.nodeType ?? 'inner'}) ${diff}`)
            else if (!sameWithin(want?.errors?.[id] ?? null, errors[id] ?? null)) differ.push(`frame ${f} ${id}: error ${want?.errors?.[id]} → ${errors[id]}`)
          }
          if (differ.length) landing.push(differ)
          if (landing.length > late) mismatches.push(...landing.flat())
          if (!differ.length || landing.length > late) landing = []
          if (draws.length !== (want?.random?.length ?? 0)) mismatches.push(`frame ${f}: ${want?.random?.length ?? 0} draws → ${draws.length}`)
          continue
        }
        frames.push({
          now: clock,
          outputs,
          ...(Object.keys(errors).length ? { errors } : {}),
          ...(draws.length ? { random: draws } : {}),
          ...(script.length ? { script } : {}),
          ...(settled !== storeSettledRecorded ? { storeSettled: settled } : {}),
        })
        storeSettledRecorded = settled
      }
      if (recording) {
        mismatches.push(...landing.flat())
        if (mismatches.length) throw new Error(`${name} on the Rust core differs from its recording:\n${mismatches.join('\n')}`)
        // A core that gave up mid-run hands the flow back to the TypeScript engine, which would
        // then pass by matching itself.
        if (engine instanceof HybridEngine && !engine.usingCore) throw new Error(`${name}: the Rust core gave up during the run`)
        return
      }
      const out = path.join(dir!, '_flows')
      fs.mkdirSync(out, { recursive: true })
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
      const locale = new Intl.NumberFormat().resolvedOptions().locale
      fs.writeFileSync(
        path.join(out, `${name}.json`),
        JSON.stringify({ format: VECTOR_FORMAT, name, source, doc, dateOrigin: DATE_ORIGIN, timeZone, locale, frames } satisfies FlowVectorFile),
      )
    } finally {
      flowFiles.reset()
      unwatch()
      unwatchPorts()
      engine.stop()
      if (engine instanceof HybridEngine) engine.dispose()
      // The next flow runs on a fresh page, as each native replay's engine is new: the marks this
      // Stop left (the AI and OpenCV modules' disposed nodes, which only Play clears) go with it,
      // or a node of the same id there would drop every answer it gets.
      for (const l of collectedLifecycles()) l.onStart?.()
      clearAllOverrides()
      spy.mockRestore()
      getSpy.mockRestore()
      __setFlowsForTest(null)
      dateSpy.mockRestore()
      randomSpy.mockRestore()
      vi.unstubAllGlobals()
      end()
    }
  }, 120_000) // the node-budget flow runs ~5,000 nodes a frame
})
