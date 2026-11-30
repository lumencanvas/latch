import { describe, it, expect } from 'vitest'
import { loadWorkletModule } from '@/services/audio/worklets'

describe('loadWorkletModule', () => {
  it('loads every worklet on a context (Tone only ever loads the first), each once', async () => {
    const added: string[] = []
    const ctx = { rawContext: { audioWorklet: { addModule: async (url: string) => { added.push(url) } } } }
    await loadWorkletModule(ctx as never, 'a', 'registerProcessor("a", class {})')
    await loadWorkletModule(ctx as never, 'b', 'registerProcessor("b", class {})')
    await loadWorkletModule(ctx as never, 'a', 'registerProcessor("a", class {})')
    expect(added).toHaveLength(2)
  })

  it('tries again after a failed load', async () => {
    let calls = 0
    const ctx = { rawContext: { audioWorklet: { addModule: async () => { if (++calls === 1) throw new Error('nope') } } } }
    await expect(loadWorkletModule(ctx as never, 'c', 'x')).rejects.toThrow('nope')
    await new Promise((r) => setTimeout(r, 0))
    await loadWorkletModule(ctx as never, 'c', 'x')
    expect(calls).toBe(2)
  })
})
