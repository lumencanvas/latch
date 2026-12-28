/**
 * A model load that runs out of memory leaves what transformers.js had loaded in the worker, and
 * that worker then can't make the small sessions generation needs (std::bad_alloc on Generate).
 * The generative worker is replaced, and the models it held are marked not loaded.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Msg = { type: string; id: number; task?: string; model?: string }
type Reply = (msg: Msg) => Record<string, unknown> | null

/** A worker whose answers each test scripts; every one made is kept, in order. */
class ScriptedWorker {
  static made: ScriptedWorker[] = []
  static reply: Reply = () => null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  terminated = false
  posted: Msg[] = []
  constructor() {
    ScriptedWorker.made.push(this)
  }
  postMessage(msg: Msg) {
    this.posted.push(msg)
    const answer = ScriptedWorker.reply(msg)
    if (answer) queueMicrotask(() => this.onmessage?.({ data: { id: msg.id, ...answer } }))
  }
  terminate() {
    this.terminated = true
  }
  addEventListener() {}
  removeEventListener() {}
}

const SMOL = 'HuggingFaceTB/SmolVLM-256M-Instruct'
const JANUS = 'onnx-community/Janus-Pro-1B-ONNX'
const DEPTH = 'onnx-community/depth-anything-v2-small'
const BAD_ALLOC = `${JANUS}: every rung failed: webgpu {} (unknown). webgpu: Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc. Out of memory.`

async function freshService() {
  vi.resetModules()
  const { aiInference } = await import('@/services/ai/AIInference')
  return aiInference
}

/** What a worker was asked, but for the setting each is started with. */
const asked = (w: ScriptedWorker) => w.posted.filter((m) => m.type !== 'setCache').map((m) => m.task)
const GENERATIVE = ['image-to-text', 'image-text-to-text', 'text-to-image']
const generativeWorkers = () => ScriptedWorker.made.filter((w) => asked(w).some((t) => GENERATIVE.includes(t!)))
const otherWorkers = () => ScriptedWorker.made.filter((w) => !generativeWorkers().includes(w))

beforeEach(() => {
  ScriptedWorker.made = []
  ScriptedWorker.reply = (msg) => (msg.type === 'load' ? { type: 'loaded', success: true, used: null, failures: [] } : null)
  vi.stubGlobal('Worker', ScriptedWorker)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a generative model load that runs out of memory', () => {
  it('replaces the generative worker and forgets the models it held', async () => {
    const ai = await freshService()
    await ai.loadModel('image-to-text', SMOL)
    await ai.loadModel('depth-estimation', DEPTH) // the other worker: untouched
    expect(ai.isModelLoaded('image-to-text', SMOL)).toBe(true)
    const [first] = generativeWorkers()
    expect(asked(first)).toEqual(['image-to-text'])

    ScriptedWorker.reply = (msg) => (msg.type === 'load' ? { type: 'loaded', success: false, error: BAD_ALLOC } : null)
    const err = await ai.loadModel('image-text-to-text', JANUS).catch((e: Error) => e)
    expect(String(err)).toContain('std::bad_alloc')
    expect(String(err)).toContain('restarted to free its memory')
    expect(first.terminated).toBe(true)
    expect(ai.isModelLoaded('image-to-text', SMOL)).toBe(false)
    expect(ai.isModelLoaded('depth-estimation', DEPTH)).toBe(true)
    expect(otherWorkers().map((w) => w.terminated)).toEqual([false])
    expect(ai.getModelInfo('image-text-to-text', JANUS)?.error).toContain('restarted')

    // The next load goes to a new worker.
    ScriptedWorker.reply = (msg) => (msg.type === 'load' ? { type: 'loaded', success: true, used: null, failures: [] } : null)
    await ai.loadModel('text-to-image', JANUS)
    expect(generativeWorkers()).toHaveLength(2)
    expect(asked(generativeWorkers()[1])).toEqual(['text-to-image'])
  })

  it('other load failures leave the worker and its models alone', async () => {
    const ai = await freshService()
    await ai.loadModel('image-to-text', SMOL)
    ScriptedWorker.reply = (msg) => (msg.type === 'load' ? { type: 'loaded', success: false, error: 'Could not locate file' } : null)
    await expect(ai.loadModel('image-text-to-text', JANUS)).rejects.toThrow('Could not locate file')
    expect(generativeWorkers()[0].terminated).toBe(false)
    expect(ai.isModelLoaded('image-to-text', SMOL)).toBe(true)
  })
})

describe('a run that runs out of memory', () => {
  // With every model loaded and the worker's memory full, Generate can't make its small sessions.
  // The raw error ("Can't create a session … std::bad_alloc") didn't say what to do.
  const RUN_BAD_ALLOC = "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc"

  it('says to unload models or reload, and keeps the original error', async () => {
    const ai = await freshService()
    await ai.loadModel('text-to-image', JANUS)
    ScriptedWorker.reply = (msg) => (msg.type === 'infer' ? { type: 'result', success: false, error: RUN_BAD_ALLOC } : null)
    const err = await ai.generateImage('a lighthouse', JANUS).catch((e: Error) => e)
    expect(String(err)).toContain(RUN_BAD_ALLOC)
    expect(String(err)).toMatch(/out of memory: unload AI models you aren't using in the AI Model Manager, or reload the page/i)
    // Models stay loaded: unloading one frees room without loading the rest again.
    expect(generativeWorkers()[0].terminated).toBe(false)
    expect(ai.isModelLoaded('text-to-image', JANUS)).toBe(true)
  })

  it('leaves other run errors as they are', async () => {
    const ai = await freshService()
    await ai.loadModel('text-to-image', JANUS)
    ScriptedWorker.reply = (msg) => (msg.type === 'infer' ? { type: 'result', success: false, error: 'Prompt is empty' } : null)
    const err = await ai.generateImage('', JANUS).catch((e: Error) => e)
    expect((err as Error).message).toBe('Prompt is empty')
  })
})

describe('the AI workers', () => {
  const settings = (w: ScriptedWorker) => w.posted.filter((m) => m.type === 'setCache').map((m) => (m as unknown as { enabled: boolean }).enabled)

  it('start with the first model used, each told whether to keep what it downloads', async () => {
    const ai = await freshService()
    ai.setUseBrowserCache(false)
    expect(ScriptedWorker.made).toHaveLength(0)
    await ai.loadModel('depth-estimation', DEPTH)
    await ai.loadModel('image-to-text', SMOL)
    expect(ScriptedWorker.made.map(settings)).toEqual([[false], [false]])
    ai.setUseBrowserCache(true)
    expect(ScriptedWorker.made.map(settings)).toEqual([[false, true], [false, true]])
  })

  it('clear what earlier visits downloaded, when no model has run in this one', async () => {
    const ai = await freshService()
    ScriptedWorker.reply = (msg) => (msg.type === 'clearCache' ? { type: 'loaded', success: true } : null)
    await ai.clearModelCache()
    expect(ScriptedWorker.made.map((w) => w.posted.map((m) => m.type))).toEqual([['setCache', 'clearCache']])
  })
})
