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

import spec from '@latch/engine-ts/nodes/audio/key-detect'
import { runFrames } from '../../../../../tests/helpers/testNode'

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12)
/** Notes sounding together, each with a weight (the tonic loudest, as in real music). */
const notes = (ns: number[], w: number[]) => (i: number) => ns.reduce((s, n, j) => s + 0.06 * w[j] * Math.sin((2 * Math.PI * midi(n) * i) / 48000), 0)

describe('key-detect (Key Detect)', () => {
  it('names the key of music it hears and forgets it on Reset', async () => {
    const [first] = await runFrames(spec, [{}], 'kd')
    expect([first.get('key'), first.get('keyNumber')]).toEqual(['', -1])
    await h.fake.ready() // the analyser loads through a dynamic import
    // The G major scale with G weighted most. (A lone triad is ambiguous in key profiles.)
    h.fake.feed(3, notes([55, 57, 59, 60, 62, 64, 66, 67], [3, 1, 2, 1, 2, 1, 1, 3]))
    const [out] = await runFrames(spec, [{ controls: { window: 5 } }], 'kd')
    expect(`${out.get('key')} ${out.get('scale')}`).toBe('G major')
    const [reset] = await runFrames(spec, [{ inputs: { reset: 1 } }], 'kd')
    expect(reset.get('key')).toBe('')
  })
})
