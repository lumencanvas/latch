/** MediaPipe's looks beside the page: asked for with a frame, answered later, and never in the way. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const page = vi.hoisted(() => ({ load: vi.fn(async () => {}), loadAudio: vi.fn(async () => {}), look: vi.fn(() => 'from the page'), classify: vi.fn(() => null), close: vi.fn() }))
vi.mock('@/services/ai/mediapipe/tasks', () => ({ MediaPipeTasks: class { constructor() { return page } }, NO_SIMD: '', pickAudioChunk: () => null }))

type Sent = { id: number; type: string; task?: string; at?: number; people?: number; frame?: { of: number; close: () => void } }

/** A worker that answers when told to. */
class FakeWorker {
  static last: FakeWorker
  sent: Sent[] = []
  terminated = false
  onmessage?: (e: { data: unknown }) => void
  onerror?: (e: unknown) => void
  constructor() { FakeWorker.last = this }
  postMessage(m: Sent) { this.sent.push(m) }
  terminate() { this.terminated = true }
  asks = (type: string) => this.sent.filter((m) => m.type === type)
  async answer(type: string, value: unknown) {
    this.onmessage!({ data: { id: this.asks(type).at(-1)!.id, value } })
    await settle()
  }
  async fail(type: string, failed: string) {
    this.onmessage!({ data: { id: this.asks(type).at(-1)!.id, failed } })
    await settle()
  }
}

const settle = () => new Promise((r) => setImmediate(r))
const frames: Array<{ of: number; close: ReturnType<typeof vi.fn> }> = []
let now = 0
const video = { readyState: 4, currentTime: 0 } as HTMLVideoElement & { currentTime: number }

async function service() {
  vi.resetModules()
  return (await import('@/services/ai/MediaPipeService')).mediaPipeService
}
/** The service with `task` loaded in the worker. */
async function loaded(task: 'pose' | 'face' = 'pose') {
  const mp = await service()
  const loading = mp.load(task)
  await FakeWorker.last.answer('load', undefined)
  await loading
  return { mp, worker: FakeWorker.last }
}

beforeEach(() => {
  frames.length = 0
  now = 1000
  video.currentTime = 0
  vi.clearAllMocks()
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('OffscreenCanvas', class {})
  vi.stubGlobal('createImageBitmap', async (v: { currentTime: number }) => {
    const frame = { of: v.currentTime, close: vi.fn() }
    frames.push(frame)
    return frame
  })
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('MediaPipe beside the page', () => {
  it('answers at once with what it saw last, one look at a time', async () => {
    const { mp, worker } = await loaded()
    expect(mp.pacesItself('pose')).toBe(true)
    expect(mp.lookPose(video, 1, 1)).toBeNull()
    await settle()
    video.currentTime = 1
    expect(mp.lookPose(video, 2, 1)).toBeNull()
    await settle()
    expect(worker.asks('look')).toHaveLength(1)
    await worker.answer('look', 'first')
    expect(mp.lookPose(video, 3, 1)).toBe('first')
    await settle()
    expect(worker.asks('look').map((m) => [m.at, m.frame!.of])).toEqual([[1, 0], [3, 1]])
    expect(page.look).not.toHaveBeenCalled()
  })

  it('looks at each frame of the camera once', async () => {
    const { mp, worker } = await loaded()
    mp.lookPose(video, 1, 1)
    await settle()
    await worker.answer('look', 'seen')
    expect(mp.lookPose(video, 2, 1)).toBe('seen')
    await settle()
    expect(worker.asks('look')).toHaveLength(1)
  })

  it("keeps two cameras' answers apart", async () => {
    const { mp, worker } = await loaded()
    const other = { readyState: 4, currentTime: 7 } as HTMLVideoElement
    mp.lookPose(video, 1, 1)
    mp.lookPose(other, 2, 1)
    await settle()
    const [a, b] = worker.asks('look')
    worker.onmessage!({ data: { id: a.id, value: 'one' } })
    worker.onmessage!({ data: { id: b.id, value: 'two' } })
    await settle()
    expect([mp.lookPose(video, 3, 1), mp.lookPose(other, 4, 1)]).toEqual(['one', 'two'])
  })

  it('looks for several people at most 15 times a second, and at most half the time', async () => {
    const { mp, worker } = await loaded()
    const look = async (took: number) => {
      video.currentTime++
      mp.lookPose(video, video.currentTime, 4)
      await settle()
      now += took
      await worker.answer('look', 'people')
    }
    await look(10)
    now = 1060
    video.currentTime++
    mp.lookPose(video, video.currentTime, 4)
    await settle()
    expect(worker.asks('look')).toHaveLength(1)
    now = 1067
    await look(100)
    expect(worker.asks('look')).toHaveLength(2)
    now = 1266
    video.currentTime++
    mp.lookPose(video, video.currentTime, 4)
    await settle()
    expect(worker.asks('look')).toHaveLength(2)
    now = 1267
    mp.lookPose(video, video.currentTime, 4)
    await settle()
    expect(worker.asks('look')).toHaveLength(3)
  })

  it("never shows a task a frame from before it was made again", async () => {
    const { mp, worker } = await loaded()
    mp.lookPose(video, 500, 1)
    mp.checkTimestampReset('pose', 500)
    mp.checkTimestampReset('pose', 0) // playback started again
    await settle()
    expect(worker.asks('close')).toHaveLength(1)
    expect(worker.asks('look')).toHaveLength(0)
    expect(frames[0].close).toHaveBeenCalledOnce()
    expect(mp.isLoaded('pose')).toBe(false)
  })

  it('forgets what it saw when a look fails', async () => {
    const { mp, worker } = await loaded()
    mp.lookPose(video, 1, 1)
    await settle()
    await worker.answer('look', 'seen')
    video.currentTime = 1
    mp.lookPose(video, 2, 1)
    await settle()
    await worker.fail('look', 'lost the GPU')
    expect(mp.lookPose(video, 3, 1)).toBeNull()
  })

  it('leaves segmentation to the page: a mask fits the picture it was made from', async () => {
    const mp = await service()
    await mp.load('segmentation')
    expect(mp.lookSegments(video, 1)).toBe('from the page')
    expect(mp.pacesItself('segmentation')).toBe(false)
  })

  it('has the page run what a worker could not load', async () => {
    const mp = await service()
    const loading = mp.load('pose')
    await FakeWorker.last.fail('load', 'no WebGL')
    await loading
    expect(page.load).toHaveBeenCalledWith('pose', 1)
    expect(mp.lookPose(video, 1, 1)).toBe('from the page')
  })

  it("loads its tasks again, on the page, after the worker breaks", async () => {
    const { mp, worker } = await loaded()
    worker.onerror!(new Error('gone'))
    expect(worker.terminated).toBe(true)
    expect(mp.isLoaded('pose')).toBe(false)
    await mp.load('pose')
    expect(FakeWorker.last).toBe(worker)
    expect(mp.lookPose(video, 1, 1)).toBe('from the page')
  })

  it('runs on the page where a worker has no WebGL', async () => {
    vi.stubGlobal('OffscreenCanvas', undefined)
    const mp = await service()
    await mp.load('face')
    expect(mp.lookFace(video, 1)).toBe('from the page')
  })
})
