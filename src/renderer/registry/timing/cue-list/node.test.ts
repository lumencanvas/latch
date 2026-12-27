import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import spec from '@latch/engine-ts/nodes/timing/cue-list'
import { cueAt, parseCues, parseTime } from '@latch/engine-ts/nodes/timing/cue-list/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

let now = 0
beforeEach(() => {
  resetNodeState()
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const CUES = '0:00 intro 0.2\n0:02.5 build 0.6\n5 drop go hard\n# a comment\n\n0:08 end'
/** One frame at `ms` with these inputs and controls. */
const at = async (ms: number, inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}, id = 'q') => {
  now = ms
  return (await runFrames(spec, [{ inputs, controls: { cues: CUES, ...controls } }], id))[0]
}

describe('cue list parsing', () => {
  it('reads times, names and values, skipping comments and reporting bad lines', () => {
    expect([parseTime('1:02.5'), parseTime('62.5'), parseTime('1:00:00'), parseTime('x')]).toEqual([62.5, 62.5, 3600, NaN])
    const { cues, errors } = parseCues(`${CUES}\nsoon oops 1`)
    expect(cues.map((c) => [c.time, c.name, c.value])).toEqual([[0, 'intro', 0.2], [2.5, 'build', 0.6], [5, 'drop', 'go hard'], [8, 'end', null]])
    expect(errors).toEqual(['line 7: "soon" isn\'t a time (use 0:05.0 or 5)'])
    expect([cueAt(cues, -1), cueAt(cues, 2.5), cueAt(cues, 4.9), cueAt(cues, 99)]).toEqual([-1, 1, 1, 3])
  })
})

describe('cue-list (Cue List)', () => {
  it('waits for Play, then steps through cues in time, firing each once', async () => {
    const idle = await at(0, {}, {}, 'a')
    expect([idle.get('playing'), idle.get('index'), idle.get('fired')]).toEqual([false, -1, 0])
    const start = await at(100, { play: 1 }, {}, 'a')
    expect([start.get('cue'), start.get('value'), start.get('fired')]).toEqual(['intro', 0.2, 1])
    expect((await at(200, { play: 0 }, {}, 'a')).get('fired')).toBe(0)
    const build = await at(2700, { play: 0 }, {}, 'a')
    expect([build.get('cue'), build.get('index'), build.get('fired')]).toEqual(['build', 1, 1])
    expect((await at(5200, { play: 0 }, {}, 'a')).get('value')).toBe('go hard')
  })

  it('Stop pauses and Play resumes from the same place', async () => {
    await at(0, { play: 1 }, {}, 'b')
    await at(3000, { play: 0, stop: 1 }, {}, 'b')
    const paused = await at(9000, { stop: 0 }, {}, 'b')
    expect([paused.get('cue'), paused.get('time')]).toEqual(['build', 3])
    const resumed = await at(10000, { play: 1 }, {}, 'b')
    expect(resumed.get('time')).toBe(3)
    expect((await at(12500, { play: 0 }, {}, 'b')).get('cue')).toBe('drop')
  })

  it('Go to jumps by number or name and fires the cue', async () => {
    await at(0, { play: 1 }, {}, 'c')
    const byName = await at(100, { play: 0, goto: 'drop' }, {}, 'c')
    expect([byName.get('cue'), byName.get('fired'), byName.get('time')]).toEqual(['drop', 1, 5])
    const byNumber = await at(200, { goto: 1 }, {}, 'c')
    expect(byNumber.get('cue')).toBe('build')
    expect((await at(300, { goto: 1 }, {}, 'c')).get('fired')).toBe(0) // same Go to value: no new jump
  })

  it('loops at Length or the last cue, firing the first cue again', async () => {
    await at(0, { play: 1 }, { loop: true }, 'd')
    const wrapped = await at(8500, { play: 0 }, { loop: true }, 'd')
    expect([wrapped.get('cue'), wrapped.get('fired')]).toEqual(['intro', 1])
    expect((wrapped.get('time') as number)).toBeCloseTo(0.5)
    await at(0, { play: 1 }, { loop: true, length: 3 }, 'e')
    expect((await at(3200, { play: 0 }, { loop: true, length: 3 }, 'e')).get('cue')).toBe('intro')
  })

  it('plays on start when asked, and shows bad lines as an error', async () => {
    const auto = await at(0, {}, { autoplay: true, cues: '0 a 1\nlater b 2' }, 'f')
    expect(auto.get('playing')).toBe(true)
    expect(auto.get('_error')).toMatch(/line 2/)
  })
})
