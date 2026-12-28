import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ clone: vi.fn(), amp: 0.5, seconds: 5 }))
vi.mock('@/services/ai/AIInference', () => ({ aiInference: { cloneVoice: h.clone } }))
vi.mock('@/services/assets/AssetStorage', () => ({ assetStorageManager: { getAssetUrl: async (id: string) => (id === 'gone' ? null : `blob:${id}`) } }))
vi.mock('@/services/flowOfNode', async (original) => ({ ...(await original<object>()), flowOfNode: () => 'F' }))

import spec, { cloneVoiceStates } from '@latch/engine-ts/nodes/ai/clone-voice'
import { __resetStoreForTest } from '@/services/data/store'
import { clonedVoiceOf, isClonedVoice, zonosVoiceOf } from '@/services/ai/zonosVoices'
import { resetNodeState, runNode } from '../../../../../tests/helpers/testNode'

const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
}
const EMBEDDING = Array.from({ length: 192 }, (_, i) => i / 192)
const run = (nodeId: string, controls: Record<string, unknown>, inputs: Record<string, unknown> = {}) => runNode(spec, { nodeId, inputs, controls })
const ana = { file: 'ana', permission: true }

beforeEach(() => {
  resetNodeState()
  __resetStoreForTest()
  h.clone.mockReset()
  h.clone.mockImplementation(async (_mono: Float32Array, onProgress?: (p: number) => void) => {
    onProgress?.(40)
    return EMBEDDING
  })
  h.amp = 0.5
  h.seconds = 5
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ArrayBuffer(8))))
  vi.stubGlobal('OfflineAudioContext', class {
    constructor(public ch: number, public len: number, public rate: number) {}
    async decodeAudioData() {
      const length = h.seconds * this.rate
      return { duration: h.seconds, length, numberOfChannels: 1, getChannelData: () => new Float32Array(length).fill(h.amp) }
    }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('Clone Voice', () => {
  it('does nothing until someone says the person agreed', async () => {
    const out = await run('c1', { file: 'ana' }, { clone: true })
    await settle()
    expect(String(out.get('status'))).toMatch(/They Agreed to This/)
    expect(fetch).not.toHaveBeenCalled()
    expect(h.clone).not.toHaveBeenCalled()
    expect(out.get('voice')).toBeNull()
  })

  it('makes a voice that Text to Speech speaks with, and has it again on the next run', async () => {
    await run('c2', ana, { clone: true })
    await settle()
    expect(h.clone.mock.calls[0][0]).toHaveLength(5 * 44100)
    let out = await run('c2', ana)
    expect(out.get('done')).toBe(true)
    expect(out.get('voice')).toEqual(clonedVoiceOf(EMBEDDING))
    expect(zonosVoiceOf(out.get('voice'), 'English/Jett_en-energetic_M_1')).toMatch(/^clone:/)
    out = await run('c2', ana)
    expect(out.get('done')).toBe(false)
    cloneVoiceStates.delete('c2') // Stop
    out = await run('c2', ana)
    expect(isClonedVoice(out.get('voice'))).toBe(true)
    expect(h.clone).toHaveBeenCalledTimes(1)
  })

  it("keeps a voice a recording: another has none, and Forget deletes only its own", async () => {
    await run('c3', ana, { clone: true })
    await settle()
    await run('c3', ana)
    expect((await run('c3', { ...ana, file: 'ben' })).get('voice')).toBeNull()
    expect((await run('c3', { ...ana, file: 'ben' }, { forget: true })).get('voice')).toBeNull()
    expect((await run('c3', ana)).get('voice')).not.toBeNull()
    const out = await run('c3', ana, { forget: true })
    expect([out.get('voice'), out.get('status')]).toEqual([null, 'Press Clone'])
  })

  it('listens to the first minute, and turns away what has no voice in it', async () => {
    h.seconds = 90
    await run('c4', ana, { clone: true })
    await settle()
    expect(h.clone.mock.calls[0][0]).toHaveLength(60 * 44100)
    h.seconds = 0.5
    await run('c5', ana, { clone: true })
    await settle()
    expect((await run('c5', ana)).get('status')).toMatch(/a few seconds/)
    h.seconds = 5
    h.amp = 0.001
    await run('c6', ana, { clone: true })
    await settle()
    expect((await run('c6', ana)).get('status')).toMatch(/silent/)
    expect(h.clone).toHaveBeenCalledTimes(1)
  })
})

describe('a voice on a wire', () => {
  it("is taken only whole, so anything else wired leaves the voice that's picked", () => {
    for (const odd of [undefined, null, 'Jett', [1, 2], {}, clonedVoiceOf([1, 2]), clonedVoiceOf(EMBEDDING.map((n, i) => (i === 3 ? NaN : n))), { ...clonedVoiceOf(EMBEDDING), engine: 'other' }]) {
      expect(zonosVoiceOf(odd, 'English/Jett_en-energetic_M_1')).toBe('English/Jett_en-energetic_M_1')
    }
    expect(zonosVoiceOf(null, '')).toMatch(/^English\//)
  })
})
