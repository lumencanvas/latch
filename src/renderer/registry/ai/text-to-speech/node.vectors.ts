/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): the voices
 * made as samples, whose player is the fake's (`voice`, tests/helpers/fakeNet.ts): what the node
 * asks of it each frame is logged, and it answers what the story says.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; action?: string; stop?: boolean; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, action: f.action, stop: f.stop, t: Math.round((1 + i * 0.1) * 10) / 10, net: f.net }
  })
}

const embedding = Array.from({ length: 192 }, (_, i) => Math.round(Math.sin(i * 0.7) * 1e6) / 1e6)
const cloned = { type: 'voice', engine: 'zonos3-mini', embedding }
const going = (spoken: number, more: object = {}) => ({ voiceNow: { speaking: true, level: 0.25, status: 'Zonos3 mini ready', spoken, error: '', ...more } })

export default defineVectors({
  net: [
    // Kokoro asks for the person's OK first, whatever's pressed; then it's asked for each frame, with
    // its voice, or its own; Speak and Stop once each; the system voice lets it go.
    story({ text: 'Hello there', engine: 'kokoro' }, [
      {},
      { action: 'speak' },
      { net: [{ kokoroAgreed: true }] },
      { action: 'speak' },
      { controls: { kokoroVoice: 'bm_george', rate: 1.3, volume: 0.4 }, net: [going(6, { status: 'Kokoro ready' })] },
      { inputs: { trigger: true, stop: true } },
      { inputs: { trigger: true } },
      { action: 'stop' },
      { controls: { engine: 'system' } },
      {},
      { controls: { engine: 'kokoro', kokoroVoice: '' } },
      { stop: true },
    ]),
    // Zonos3 mini: no agreement; its preset, language and mood; a cloned voice over the preset, but
    // not half of one, or something else; what isn't text; its error; another engine in its place.
    story({ text: 'Guten Tag', engine: 'zonos' }, [
      { action: 'speak' },
      { controls: { zonosVoice: 'German/Liesel_de_F_1', language: 'de', mood: 'happy' } },
      { inputs: { cloned }, action: 'speak', net: [going(3)] },
      { inputs: { cloned: { ...cloned, embedding: embedding.slice(1) } } },
      { inputs: { cloned: { ...cloned, embedding: [...embedding.slice(1), null] } } },
      { inputs: { cloned: { ...cloned, engine: 'other' } } },
      { inputs: { cloned: 'Liesel' } },
      { controls: { zonosVoice: 7, language: 0, mood: null, rate: '1.5', volume: 'loud' } },
      { controls: { autoSpeak: true }, inputs: { text: 'Neu' } },
      { inputs: { text: 'Neu' }, net: [going(0, { speaking: false, status: 'Zonos3 mini: no GPU', error: 'Zonos3 mini: no GPU' })] },
      { inputs: { text: 'Neu' }, net: [{ kokoroAgreed: true }], controls: { engine: 'kokoro' } },
      { inputs: { text: '  ' }, action: 'speak' },
    ]),
  ],
})
