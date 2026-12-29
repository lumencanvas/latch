/**
 * Vector stories every bellows effect node shares (makeFxNode.ts; see
 * tests/helpers/vectorScenarios.ts), on the fake audio (tests/helpers/fakeAudio.ts). Each of the
 * node's effects in turn: switched to (a rebuilt chain), every param pushed past its range (above,
 * below, a fraction for a stepped one) and nudged in place; the default effect's wireable params
 * (`modInputs`) wired as text over their knobs; then the level, another source, unwired, Stop and
 * Play. A second story starts on an effect the node doesn't offer (where it offers a choice), with
 * a level that isn't a number, unwired.
 */
import type { Step } from '../../../../../tests/helpers/vectorScenarios'
import { EFFECT_SPECS, fxControlId, isSteppedFxParam } from './fxParams'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean }

const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop }
  })
}

const src = { audio: { $audio: 'src' } }

export function fxStories(effects: readonly string[], modInputs: readonly string[]): Step[][] {
  const choice = effects.length > 1
  const frames: Frame[] = [{ inputs: src }, { inputs: src }]
  for (const effect of effects) {
    const specs = EFFECT_SPECS[effect] ?? []
    if (choice) frames.push({ inputs: src, controls: { effect } })
    const pushed: Record<string, unknown> = {}
    specs.forEach((p, i) => {
      const id = fxControlId(effect, p.name)
      if (i % 3 === 0) pushed[id] = p.max * 2 + 1
      else if (i % 3 === 1) pushed[id] = p.min - 1
      else pushed[id] = isSteppedFxParam(effect, p.name) ? p.min + 0.6 : (p.min + p.max) / 2
    })
    frames.push({ inputs: src, controls: pushed })
    if (effect === effects[0] && modInputs.length) {
      const wired = Object.fromEntries(modInputs.map((m) => {
        const spec = specs.find((p) => p.name === m)
        return [fxControlId(effect, m), String(spec ? (spec.min + spec.max) / 2 : 0)]
      }))
      frames.push({ inputs: { ...src, ...wired } }, { inputs: { ...src, ...wired }, controls: { [fxControlId(effect, modInputs[0])]: 0 } })
    }
  }
  frames.push(
    { inputs: src, controls: { level: 1.5 } },
    { inputs: { audio: { $audio: 'other' } } },
    { inputs: src, wired: [] },
    { inputs: src, stop: true },
    { inputs: src },
  )
  const mod = modInputs.length ? fxControlId(effects[0], modInputs[0]) : undefined
  const spec0 = EFFECT_SPECS[effects[0]]?.[0]
  const first = spec0 ? fxControlId(effects[0], spec0.name) : undefined
  return [
    story({}, frames),
    story(choice ? { effect: 'not-an-effect' } : {}, [
      { inputs: src },
      { inputs: src, controls: { level: 'loud' } },
      // Odd values: audio that isn't a node, a param wired as a boolean then an array, an effect
      // that isn't text, a level as a boolean and as padded text, a param at Infinity and as '3abc'.
      { inputs: { audio: 5, ...(mod ? { [mod]: true } : {}) }, controls: { level: true, ...(choice ? { effect: 5 } : {}) } },
      { inputs: { audio: 'x', ...(mod ? { [mod]: [3] } : {}) }, controls: { level: ' 1.5 ', ...(first ? { [first]: Infinity } : {}) } },
      { inputs: { ...src, ...(mod ? { [mod]: null } : {}) }, controls: { ...(first ? { [first]: '3abc' } : {}) } },
      { inputs: src },
    ], []),
  ]
}
