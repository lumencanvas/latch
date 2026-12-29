import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[] }))
vi.mock('conduyt-js/modules/neopixel', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytNeoPixel: fakeModule('px', h.log) }
})

import spec, { stripColors } from '@latch/engine-ts/nodes/conduyt/conduyt-neopixel'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => { resetNodeState(); h.log.length = 0 })

describe('conduyt-neopixel', () => {
  it('fills with one colour, sets pixels for a list, and blacks out on delete', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board }, controls: { pin: 6, count: 3, brightness: 0.5 } }], 'p1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, colors: '#ff0000' }, controls: { pin: 6, count: 3, brightness: 0.5 } }], 'p1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, colors: ['#ff0000', '#00ff00'] }, controls: { pin: 6, count: 3, brightness: 0.5 } }], 'p1')
    await board.flush()
    resetNodeState()
    await board.flush()
    expect(h.log).toEqual([
      'px.begin 6 3',
      'px.setBrightness 128', 'px.fill 255 0 0', 'px.show',
      'px.setPixel 0 255 0 0', 'px.setPixel 1 0 255 0', 'px.setPixel 2 0 255 0', 'px.show',
      'px.fill 0 0 0', 'px.show',
    ])
  })

  it('resends the colours after a brightness change (the firmware rescales the stored pixels)', async () => {
    const board = fakeBoard()
    const frame = (brightness: number) => runFrames(spec, [{ inputs: { board, colors: '#00ff00' }, controls: { pin: 6, count: 2, brightness } }], 'p2')
    await frame(0)
    await board.flush()
    await frame(0)
    await board.flush()
    h.log.length = 0
    await frame(1)
    await board.flush()
    expect(h.log).toEqual(['px.setBrightness 255', 'px.fill 0 255 0', 'px.show'])
  })

  it('pads a short list with its last colour and turns 0–1 colours into bytes', () => {
    expect(stripColors([[1, 0, 0]], 2)).toEqual([[255, 0, 0], [255, 0, 0]])
    expect(stripColors(undefined, 1)).toEqual([[0, 0, 0]])
  })
})
