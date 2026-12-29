import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  saved: [] as string[],
  started: [] as Array<{ canvas: unknown; fps?: number; audio: unknown; bitsPerSecond?: number }>,
  surface: { canvas: { id: 'surface' } } as { canvas: unknown } | undefined,
  stops: 0,
}))
vi.mock('@/services/capture/recorder', () => ({
  startRecording: (o: { canvas: unknown; fps?: number; audio: unknown; bitsPerSecond?: number }) => {
    h.started.push(o)
    return { mimeType: 'video/webm', startedAt: 0, stop: async () => { h.stops++; return new Blob(['v'], { type: 'video/webm' }) } }
  },
  audioStreamOf: () => ({ stream: { id: 'master' }, release: vi.fn() }),
  extensionFor: () => 'webm',
  fileNameFor: (t: string, ext: string) => `${t}.${ext}`,
  saveFile: (_b: Blob, name: string) => h.saved.push(name),
}))
vi.mock('@/services/output/surface', () => ({ latestOutputSurface: () => h.surface }))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({ getThreeShaderRenderer: () => ({ blitToCanvas: () => true }) }))
vi.mock('@latch/engine-ts/shared/visual/shared', () => ({ resolveEffectSource: () => ({ tex: {}, w: 4, h: 4 }) }))

import { recordVideoState } from '@/services/capture/videoTakes'
import spec from '@latch/engine-ts/nodes/outputs/record-video'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  resetNodeState()
  await flush() // a take left running by the last test saves as it is disposed
  h.saved = []
  h.started = []
  h.stops = 0
  h.surface = { canvas: { id: 'surface' } }
})

describe('record-video (Record Video)', () => {
  it('records the latest output with the master sound, and saves on Stop', async () => {
    const [rec] = await runFrames(spec, [{ inputs: { record: 1 }, controls: { fps: 24, quality: 4, filename: 'show' } }], 'v1')
    expect(rec.get('recording')).toBe(true)
    expect(h.started[0]).toMatchObject({ canvas: { id: 'surface' }, fps: 24, audio: { id: 'master' }, bitsPerSecond: 4_000_000 })
    await runFrames(spec, [{ inputs: { record: 0, stop: 1 }, controls: { filename: 'show' } }], 'v1')
    await flush()
    expect(h.saved).toEqual(['show.webm'])
    const [after] = await runFrames(spec, [{ inputs: { stop: 0 } }], 'v1')
    expect([after.get('recording'), after.get('done'), after.get('file')]).toEqual([false, 1, 'show.webm'])
  })

  it('records without sound when asked, and says so when there is nothing to record', async () => {
    await runFrames(spec, [{ inputs: { record: 1 }, controls: { sound: false } }], 'v2')
    expect(h.started[0].audio).toBeNull()
    h.surface = undefined
    const [none] = await runFrames(spec, [{ inputs: { record: 1 } }], 'v3')
    expect(none.get('status')).toMatch(/nothing to record/)
  })

  it('keeps the take for Save when Auto-download is off, but saves it anyway when the flow stops', async () => {
    await runFrames(spec, [{ inputs: { record: 1 }, controls: { autoDownload: false, filename: 'keep' } }], 'v4')
    await runFrames(spec, [{ inputs: { record: 0, stop: 1 }, controls: { autoDownload: false, filename: 'keep' } }], 'v4')
    await flush()
    expect(h.saved).toEqual([])
    expect(await spec.actions!.save('v4')).toBe('Saved keep.webm')
    expect(h.saved).toEqual(['keep.webm'])

    await runFrames(spec, [{ inputs: { record: 1 }, controls: { autoDownload: false, filename: 'lost' } }], 'v5')
    resetNodeState() // Stop / delete
    await flush()
    expect(h.saved).toContain('lost.webm')
  })

  it('Record and Stop buttons work while the flow is stopped, using the panel\'s values', async () => {
    expect(await spec.actions!.record('v6', { fps: 12, quality: 2 })).toBe('recording')
    expect(h.started.at(-1)).toMatchObject({ fps: 12, bitsPerSecond: 2_000_000 })
    expect(recordVideoState.get('v6')?.take).toBeTruthy()
    expect(await spec.actions!.stop('v6')).toMatch(/saved/)
    expect(h.stops).toBe(1)
  })
})
