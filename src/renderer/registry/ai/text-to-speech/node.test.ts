import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ speak: vi.fn(), cancel: vi.fn() }))
vi.mock('@/services/ai/TextToSpeechService', () => ({
  textToSpeechService: {
    isSupported: () => true,
    speak: (...a: unknown[]) => {
      h.speak(...a)
      return {}
    },
    cancel: h.cancel,
  },
}))

import spec from './node'
import { runNode } from '../../../../../tests/helpers/testNode'

beforeEach(() => {
  h.speak.mockClear()
  h.cancel.mockClear()
})

describe('Text to Speech', () => {
  it('Stop silences it at once (a barge-in), on its rising edge, and Auto Speak does not start it again', async () => {
    const controls = { text: 'a long story', autoSpeak: true }
    let out = await runNode(spec, { nodeId: 't1', inputs: {}, controls })
    expect(h.speak).toHaveBeenCalledTimes(1)
    expect(out.get('speaking')).toBe(true)
    h.cancel.mockClear()
    out = await runNode(spec, { nodeId: 't1', inputs: { stop: true }, controls })
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(out.get('speaking')).toBe(false)
    await runNode(spec, { nodeId: 't1', inputs: { stop: true }, controls }) // held: no more
    await runNode(spec, { nodeId: 't1', inputs: {}, controls })
    expect(h.cancel).toHaveBeenCalledTimes(1)
    expect(h.speak).toHaveBeenCalledTimes(1)
  })

  it('Stop while quiet does nothing, and a Speak in the same frame as Stop is held back', async () => {
    const controls = { text: 'hi' }
    await runNode(spec, { nodeId: 't2', inputs: { stop: true }, controls })
    expect(h.cancel).not.toHaveBeenCalled()
    await runNode(spec, { nodeId: 't2', inputs: {}, controls })
    await runNode(spec, { nodeId: 't2', inputs: { trigger: true, stop: true }, controls })
    expect(h.speak).not.toHaveBeenCalled()
  })
})
