/**
 * The Audio Classifier asks YAMNet for every class's score, not its top few: each node keeps its
 * own top list (Max Results, Min Score), and Scores reads any class by name, so "Whistling" is
 * there at 0.02 too rather than missing.
 */
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest'

const h = vi.hoisted(() => ({ options: null as null | Record<string, unknown> }))
vi.mock('@mediapipe/tasks-audio', () => ({
  FilesetResolver: {},
  AudioClassifier: {
    createFromOptions: async (_fileset: unknown, options: Record<string, unknown>) => {
      h.options = options
      return { classify: () => [], close() {} }
    },
  },
}))
vi.mock('@/services/security/pinnedFetch', () => ({ pinnedBlobUrl: async () => 'blob:pinned', fetchPinned: async () => new Uint8Array(1) }))

import { mediaPipeService } from '@/services/ai/MediaPipeService'

describe('the audio classifier model', () => {
  beforeAll(() => void vi.stubGlobal('Worker', undefined)) // the page runs it
  afterAll(() => vi.unstubAllGlobals())

  it('is asked for every class, with no threshold of its own', async () => {
    await mediaPipeService.load('audio')
    expect(h.options).toMatchObject({ maxResults: -1, scoreThreshold: 0 })
  })
})
