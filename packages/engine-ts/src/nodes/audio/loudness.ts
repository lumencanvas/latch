import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { disposeTapSlot, ensureTapped, newTapSlot, type TapSlot } from '@/services/audio/tap'
import type { Loudness } from '../../services/audio/analysis'
import declaration from '@/registry/audio/loudness/node'

/** Per node: its tap and loudness meter, freed on Stop and delete. */
export const loudnessState = defineNodeState<TapSlot<Loudness>>({ label: 'loudness', dispose: disposeTapSlot })

const executor = (ctx: ExecutionContext) => {
  const slot = loudnessState.getOrCreate(ctx.nodeId, newTapSlot)
  const ready = ensureTapped(slot, async (rate) => new (await import('../../services/audio/analysis')).Loudness(rate))
  if (ready) {
    ready.tap.setSource(ctx.inputs.get('audio'))
    if (ctx.trig('reset')) ready.analyzer.reset()
    ready.tap.drain((l, r) => ready.analyzer.push(l, r))
  }
  const v = ready?.analyzer.values()
  return new Map<string, unknown>([
    ['momentary', v?.momentary ?? -70],
    ['shortTerm', v?.shortTerm ?? -70],
    ['integrated', v?.integrated ?? -70],
    ['truePeak', v?.truePeak ?? -Infinity],
    ['_error', slot.error],
  ])
}

export default defineNode({ ...declaration, executor })
