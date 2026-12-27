import { describe, it, expect, beforeEach } from 'vitest'
import spec from '@latch/engine-ts/nodes/audio/note-pattern'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

beforeEach(() => resetNodeState())

/** Fire Step `n` times (with a frame between), returning the note of each step that played (or '-'). */
async function steps(id: string, n: number, controls: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const frames = Array.from({ length: n * 2 }, (_, i) => ({ inputs: { step: i % 2 === 0 ? 1 : 0, ...extra }, controls }))
  const outs = await runFrames(spec, frames, id)
  return outs.filter((_, i) => i % 2 === 0).map((o) => (o.get('trigger') ? (o.get('notes') as number[]).join('+') : '-'))
}

describe('note-pattern (Note Pattern)', () => {
  it('plays its pattern one step at a time, rests included, and loops', async () => {
    expect(await steps('p1', 8, { pattern: 'c4 ~ e4 [g4,b4]' })).toEqual(['60', '-', '64', '67+71', '60', '-', '64', '67+71'])
  })

  it('works out the grid for groups, or uses a fixed one', async () => {
    expect(await steps('p2', 4, { pattern: '[c4 e4] g4' })).toEqual(['60', '64', '67', '-'])
    expect(await steps('p3', 4, { pattern: 'c4 g4', steps: 4 })).toEqual(['60', '-', '67', '-'])
  })

  it('alternates per cycle and resets to the start', async () => {
    expect(await steps('p4', 4, { pattern: 'c4 <e4 g4>' })).toEqual(['60', '64', '60', '67'])
    const [o] = await runFrames(spec, [{ inputs: { reset: 1, step: 1 }, controls: { pattern: 'c4 <e4 g4>' } }], 'p4')
    expect([o.get('note'), o.get('position'), o.get('cycle')]).toEqual([60, 0, 0])
  })

  it('shows a parse error with its column and keeps the last good pattern', async () => {
    await steps('p5', 1, { pattern: 'c4 e4' })
    const [o] = await runFrames(spec, [{ inputs: { step: 1 }, controls: { pattern: 'c4 [e4' } }], 'p5')
    expect(o.get('error')).toBe('column 7: expected ]')
    expect(o.get('note')).toBe(64)
  })

  it('a wired Pattern input wins, and ? follows Chance', async () => {
    expect(await steps('p6', 2, { pattern: 'c4' }, { pattern: 'a4 b4' })).toEqual(['69', '71'])
    expect(await steps('p7', 4, { pattern: 'c4?', chance: 0 })).toEqual(['-', '-', '-', '-'])
    expect(await steps('p8', 2, { pattern: 'c4?', chance: 1 })).toEqual(['60', '60'])
  })
})
