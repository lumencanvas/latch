import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { disposeTapSlot, ensureTapped, newTapSlot, type TapSlot } from '@/services/audio/tap'
import type { FeatureExtractor } from '../../services/audio/analysis'
import declaration from '@/registry/audio/audio-features/node'

/** Per node: its tap and feature extractor, freed on Stop and delete. */
export const featuresState = defineNodeState<TapSlot<FeatureExtractor>>({ label: 'audio-features', dispose: disposeTapSlot })

const executor = (ctx: ExecutionContext) => {
  const slot = featuresState.getOrCreate(ctx.nodeId, newTapSlot)
  const ready = ensureTapped(slot, async (rate) => new (await import('../../services/audio/analysis')).FeatureExtractor(rate))
  let onset = false
  if (ready) {
    ready.tap.setSource(ctx.inputs.get('audio'))
    ready.tap.drain((l, r) => ready.analyzer.push(l, r))
    onset = ready.analyzer.pollOnsets().length > 0
  }
  const v = ready?.analyzer.values()
  return new Map<string, unknown>([
    ['brightness', v?.brightness ?? 0],
    ['noisiness', v?.noisiness ?? 0],
    ['rolloff', v?.rolloff ?? 0],
    ['zcr', v?.zcr ?? 0],
    ['onset', onset ? TRIGGER : 0],
    ['onsetStrength', v?.onsetStrength ?? 0],
    ['mfcc', v?.mfcc ?? []],
    ['_error', slot.error],
  ])
}

export default defineNode({ ...declaration, executor })
