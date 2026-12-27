import { describe, it, expect, vi } from 'vitest'

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import('../../../../../tests/helpers/fakeTap').fakeTapModule> }))
vi.mock('@/services/audio/tap', async (orig) => {
  const { fakeTapModule } = await import('../../../../../tests/helpers/fakeTap')
  h.fake = fakeTapModule(await orig())
  return h.fake.module
})

// Its tap is a mock of its own (tests/helpers/fakeTap.ts), not the scripted network's audio: the
// stories in node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

import spec from '@latch/engine-ts/nodes/audio/audio-features'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'


describe('audio-features (Audio Features)', () => {
  it('describes a tone fed through its tap, fires on hits, and frees the tap on Stop', async () => {
    const mic = {}
    await runFrames(spec, [{ inputs: { audio: mic } }], 'af')
    await h.fake.ready() // the analyser loads through a dynamic import
    h.fake.feed(0.2, (i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 48000))
    const [out] = await runFrames(spec, [{ inputs: { audio: mic } }], 'af')
    expect(h.fake.sources.at(-1)).toBe(mic)
    expect(out.get('brightness') as number).toBeGreaterThan(800)
    expect(out.get('brightness') as number).toBeLessThan(1300)
    expect(out.get('mfcc')).toHaveLength(13)
    h.fake.feed(1, (i) => (i % 24000 < 200 ? Math.sin(i) * 0.9 : 0))
    let onsets = 0
    for (const o of await runFrames(spec, [{ inputs: { audio: mic } }], 'af')) onsets += o.get('onset') as number
    expect(onsets).toBe(1) // a frame's worth of onsets fires once
    resetNodeState()
    expect(h.fake.state.disposed).toBe(1)
  })
})
