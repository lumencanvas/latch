/** Beatbox against a stand-in singer: what line it performs, when, and what it reads out. */
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Line = { pattern: string; bpm: number; swing: number; repeat: number; vel: number }
const h = vi.hoisted(() => ({
  lines: [] as Line[],
  stops: 0,
  order: [] as string[],
  read: { frame: null, busy: false, done: false, ipa: 'b', error: null as string | null },
}))
vi.mock('@latch/engine-ts/nodes/audio/bellows-singer/singerManager', () => ({
  configureSinger: () => {},
  performLine: (_id: string, line: Line) => {
    h.lines.push(line)
    h.order.push('play')
  },
  stopLine: () => {
    h.stops++
    h.order.push('stop')
  },
  readSinger: () => h.read,
  routeSinger: () => 'voice',
}))

import spec from '@latch/engine-ts/nodes/audio/bellows-beatbox'
import { BEAT_PATTERNS } from './node'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the singer manager, so its runs aren't the app's: the stories' are what the native
// replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'bb', controls, inputs })
/** Play pressed (a rising edge: the frame before had it low). */
const play = async (
  controls: Record<string, unknown> = {},
  inputs: Record<string, unknown> = {}
) => {
  await frame(controls, { ...inputs, trigger: 0 })
  return frame(controls, { ...inputs, trigger: 1 })
}
const boots = BEAT_PATTERNS.find((p) => p.id === 'boots-and-cats')!
const breakbeat = BEAT_PATTERNS.find((p) => p.id === 'breakbeat')!

beforeEach(() => {
  resetNodeState()
  h.lines.length = 0
  h.order.length = 0
  h.stops = 0
  h.read = { frame: null, busy: false, done: false, ipa: 'b', error: null }
})

describe('bellows-beatbox (Bellows Beatbox)', () => {
  it('plays the chosen groove at its own tempo and swing, once per press', async () => {
    await frame()
    expect(h.lines).toEqual([])
    await play({ preset: 'breakbeat' })
    await frame({ preset: 'breakbeat' }, { trigger: 1 })
    expect(h.lines).toEqual([
      { kind: 'beat', pattern: breakbeat.text, bpm: 94, swing: 0.18, repeat: 1, vel: 0.8 },
    ])
  })

  it('BPM and Swing override the groove’s, kept in range', async () => {
    await play({ bpm: 500, swing: 2 })
    await play({ bpm: 10, swing: 0.3 }, {})
    await play({}, { bpm: 140 })
    await play({ preset: 'breakbeat', swing: 0 }) // 0 is straight, not "the groove's own"
    expect(h.lines.map((l) => [l.bpm, l.swing])).toEqual([
      [220, 0.75],
      [30, 0.3],
      [140, boots.swing],
      [94, 0],
    ])
  })

  it('plays a typed pattern under Custom, and a wired one over either', async () => {
    await play({ preset: '', pattern: '  B . B . ' })
    expect([h.lines[0].pattern, h.lines[0].bpm, h.lines[0].swing]).toEqual(['B . B .', 96, 0])
    await play({ preset: 'breakbeat' }, { pattern: 'kch . . .' })
    await play({ preset: 'breakbeat' }, { pattern: '   ' })
    expect(h.lines.slice(1).map((l) => l.pattern)).toEqual(['kch . . .', breakbeat.text])
  })

  it('a wired Pattern with nothing in it leaves the typed one playing', async () => {
    await play({ preset: '', pattern: 'B . B .' }, { pattern: '' })
    expect(h.lines.map((l) => l.pattern)).toEqual(['B . B .'])
  })

  it('keeps Repeats and Intensity in range', async () => {
    await play({ repeat: 40, vel: 3 })
    await play({ repeat: 0, vel: -1 })
    expect(h.lines.map((l) => [l.repeat, l.vel])).toEqual([
      [16, 1],
      [1, 0],
    ])
  })

  it('an empty custom pattern plays nothing', async () => {
    await play({ preset: '', pattern: '  ' })
    expect(h.lines).toEqual([])
  })

  it('loops when the pattern finishes, only with Loop on', async () => {
    h.read.done = true
    await frame()
    expect(h.lines).toEqual([])
    await frame({ loop: true })
    expect(h.lines.map((l) => l.pattern)).toEqual([boots.text])
  })

  it('Stop cuts the line; Stop and Play together start it again', async () => {
    await frame({}, { stop: 0, trigger: 0 })
    await frame({}, { stop: 1, trigger: 1 })
    expect(h.order).toEqual(['stop', 'play'])
  })

  it('reads out Playing and the mouth, with no Sound (IPA) output', async () => {
    h.read.busy = true
    const out = await frame()
    expect([out.get('busy'), out.get('audio'), out.has('ipa')]).toEqual([true, 'voice', false])
    expect(out.get('jaw')).toBe(0)
  })
})
