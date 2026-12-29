import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp', on: () => {} }, ipcMain: { handle: () => {} } }))

import { answers, packed, type ShareAnswer } from '../../../src/main/share'

/** An answer as `latch share` writes it: the same framing as an ask. */
const bytes = (said: object, pixels?: Uint8Array) => Buffer.concat(packed(said, pixels))

describe("latch share's messages", () => {
  it('gives each answer whole, however the pipe cuts them', () => {
    const pixels = Uint8Array.from({ length: 16 }, (_, i) => i)
    const all = Buffer.concat([bytes({ looking: true }), bytes({ here: true, width: 2, height: 2 }, pixels), bytes({}), bytes({ error: 'é' })])
    for (const size of [1, 3, 7, 40, all.length]) {
      const got: ShareAnswer[] = []
      const take = answers((a) => got.push(a))
      for (let i = 0; i < all.length; i += size) take(all.subarray(i, i + size))
      expect(got).toEqual([{ looking: true }, { here: true, picture: { width: 2, height: 2, pixels } }, {}, { error: 'é' }])
    }
  })
})
