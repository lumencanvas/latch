import { describe, it, expect, vi } from 'vitest'

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import('../../../../../tests/helpers/fakeTap').fakeTapModule> }))
vi.mock('@/services/audio/tap', async (orig) => {
  const { fakeTapModule } = await import('../../../../../tests/helpers/fakeTap')
  h.fake = fakeTapModule(await orig())
  return h.fake.module
})

import spec from './node'
import { runFrames } from '../../../../../tests/helpers/testNode'

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) }

describe('loudness (Loudness (LUFS))', () => {
  it('reads silence until audio arrives, measures it, and Reset clears Integrated', async () => {
    const [first] = await runFrames(spec, [{}], 'ld')
    expect(first.get('integrated')).toBe(-70)
    await flush()
    h.fake.feed(3.5, (i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / 48000))
    const [out] = await runFrames(spec, [{}], 'ld')
    expect(out.get('shortTerm') as number).toBeGreaterThan(-22)
    expect(out.get('shortTerm') as number).toBeLessThan(-18)
    const [reset] = await runFrames(spec, [{ inputs: { reset: 1 } }], 'ld')
    expect(reset.get('integrated')).toBe(-70)
  })
})
