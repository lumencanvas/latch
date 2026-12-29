/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): on the
 * fake audio (tests/helpers/fakeAudio.ts). Its input channel and effect are bellows kernel
 * messages; its upstream audio (`$audio`) is wired into a direct input through LATCH's graph.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean }

const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop }
  })
}

const src = { audio: { $audio: 'src' } }

export default defineVectors({
  net: [
    // Hall on a source: params nudged in place (clamped), the mix wired over its knob, the level;
    // swapped to Plate (rebuilt); the source changed and taken away; unwired, then Stop and Play.
    story({}, [
      { inputs: src },
      { inputs: src },
      { inputs: src, controls: { fx_fdn_decay: 4, fx_fdn_size: 9 } },
      { inputs: { ...src, fx_fdn_mix: 0.8 } },
      { inputs: { ...src, fx_fdn_mix: '0.6' }, controls: { level: 3 } },
      { inputs: src, controls: { effect: 'plate', fx_plate_mix: 0.25 } },
      { inputs: { audio: { $audio: 'other' } } },
      { inputs: { audio: null } },
      { inputs: src, wired: [] },
      { inputs: src, stop: true },
      { inputs: src },
    ]),
    // Plate from the start, an effect it doesn't offer (Hall instead), a NaN and a bad level.
    story({ effect: 'plate', fx_plate_decay: 0.9 }, [
      { inputs: src },
      { inputs: src, controls: { effect: 'delay' } },
      { inputs: { ...src, fx_fdn_mix: NaN }, controls: { level: 'loud' } },
      { inputs: src },
    ], []),
  ],
})
