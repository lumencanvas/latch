// @vitest-environment node
/** Where the player's parts come from: the site's function, and what the page asks of it. */
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import player from '../../../../netlify/edge-functions/player'

const asked: string[] = []
let answers: (url: string) => Response
beforeEach(() => {
  asked.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    asked.push(url)
    return answers(url)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

describe("the site's /player", () => {
  const get = (path: string) => player(new Request(`https://latch.design${path}`))

  it("hands on a release's parts, for good, and what the newest has, for a while", async () => {
    answers = () => new Response('bytes')
    const part = await get('/player/v1.21.1/player-win-latch.part')
    expect(await part.text()).toBe('bytes')
    expect(part.headers.get('cache-control')).toContain('immutable')
    expect((await get('/player/latest')).headers.get('cache-control')).toBe('public, max-age=300')
    expect(asked).toEqual([
      'https://github.com/lumencanvas/latch/releases/download/v1.21.1/player-win-latch.part',
      'https://github.com/lumencanvas/latch/releases/latest/download/player-parts.json',
    ])
  })

  it('hands on nothing else', async () => {
    answers = () => new Response('bytes')
    for (const path of ['/player/v1.21.1/LATCH-win.zip', '/player/v1.21.1/player-a/../x.part', '/player/main/player-win-latch.part', '/player/', '/player/v1.21.1/player-win-latch.part/x']) {
      expect((await get(path)).status, path).toBe(404)
    }
    expect(asked).toEqual([])
    answers = () => new Response('no such release', { status: 404 })
    expect((await get('/player/latest')).status).toBe(404)
  })
})

describe('the parts', () => {
  const sha256 = createHash('sha256').update('the player').digest('hex')
  const part = { file: 'player-win-latch.part', bytes: 10, sha256, run: [] }

  it('are checked, and say how much has come', async () => {
    const { fetchPart } = await import('@/services/exportApp/parts')
    answers = () => new Response('the player')
    const come: number[] = []
    expect(new TextDecoder().decode(await fetchPart('1.21.1', part, (n) => come.push(n)))).toBe('the player')
    expect(come).toEqual([10])
    expect(asked).toEqual(['/player/v1.21.1/player-win-latch.part'])
    answers = () => new Response('another player')
    await expect(fetchPart('1.21.1', part, () => {})).rejects.toThrow('damaged')
  })

  it("are asked for again after they couldn't be reached", async () => {
    const { playerParts } = await import('@/services/exportApp/parts')
    answers = () => new Response('', { status: 404 })
    await expect(playerParts()).rejects.toThrow('404')
    answers = () => Response.json({ version: '1.21.1', nodes: [], systems: {} })
    expect((await playerParts()).version).toBe('1.21.1')
    await playerParts()
    expect(asked).toHaveLength(2)
  })
})
