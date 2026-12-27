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

import spec from '@latch/engine-ts/nodes/audio/loudness'
import { runFrames } from '../../../../../tests/helpers/testNode'


describe('loudness (Loudness (LUFS))', () => {
  it('reads silence until audio arrives, measures it, and Reset clears Integrated', async () => {
    const [first] = await runFrames(spec, [{}], 'ld')
    expect(first.get('integrated')).toBe(-70)
    await h.fake.ready() // the analyser loads through a dynamic import
    h.fake.feed(3.5, (i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / 48000))
    const [out] = await runFrames(spec, [{}], 'ld')
    expect(out.get('shortTerm') as number).toBeGreaterThan(-22)
    expect(out.get('shortTerm') as number).toBeLessThan(-18)
    const [reset] = await runFrames(spec, [{ inputs: { reset: 1 } }], 'ld')
    expect(reset.get('integrated')).toBe(-70)
  })
})
