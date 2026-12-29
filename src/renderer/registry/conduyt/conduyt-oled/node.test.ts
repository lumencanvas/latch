import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ log: [] as string[] }))
vi.mock('conduyt-js/modules/oled', async () => {
  const { fakeModule } = await import('../../../../../tests/helpers/fakeConduytBoard')
  return { ConduytOLED: fakeModule('oled', h.log) }
})

import spec, { fitLines } from '@latch/engine-ts/nodes/conduyt/conduyt-oled'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'
import { fakeBoard } from '../../../../../tests/helpers/fakeConduytBoard'

// The Board here is a stand-in (fakeConduytBoard), not the scripted board: the stories in
// node.vectors.ts are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

beforeEach(() => { resetNodeState(); h.log.length = 0 })

describe('conduyt-oled', () => {
  it('draws each line on its row only when the text changes', async () => {
    const board = fakeBoard()
    await runFrames(spec, [{ inputs: { board } }], 'o1')
    await board.flush()
    await runFrames(spec, [{ inputs: { board, text: 'hi\nthere' }, controls: { size: 2 } }, { inputs: { board, text: 'hi\nthere' }, controls: { size: 2 } }], 'o1')
    await board.flush()
    expect(h.log).toEqual(['oled.begin 128 64 60', 'oled.clear', 'oled.text 0 0 2 "hi"', 'oled.text 0 16 2 "there"', 'oled.show'])
  })

  it('cuts text to what fits', () => {
    expect(fitLines('abcdefghijklmnop\n2\n3\n4\n5', 64, 32, 2)).toEqual(['abcde', '2'])
  })
})
