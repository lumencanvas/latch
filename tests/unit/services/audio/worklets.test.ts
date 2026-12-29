import { describe, it, expect } from 'vitest'
import { loadWorklet } from '@/services/audio/worklets'

describe('loadWorklet', () => {
  it('loads every worklet on a context (Tone only ever loads the first), each once', async () => {
    const added: string[] = []
    const ctx = { rawContext: { audioWorklet: { addModule: async (url: string) => { added.push(url) } } } }
    await loadWorklet(ctx as never, { processor: 'a', source: 'registerProcessor("a", class {})', options: {} })
    await loadWorklet(ctx as never, { processor: 'b', source: 'registerProcessor("b", class {})', options: {} })
    await loadWorklet(ctx as never, { processor: 'a', source: 'registerProcessor("a", class {})', options: {} })
    expect(added).toHaveLength(2)
  })

  it('tries again after a failed load', async () => {
    let calls = 0
    const ctx = { rawContext: { audioWorklet: { addModule: async () => { if (++calls === 1) throw new Error('nope') } } } }
    await expect(loadWorklet(ctx as never, { processor: 'c', source: 'x', options: {} })).rejects.toThrow('nope')
    await new Promise((r) => setTimeout(r, 0))
    await loadWorklet(ctx as never, { processor: 'c', source: 'x', options: {} })
    expect(calls).toBe(2)
  })
})
