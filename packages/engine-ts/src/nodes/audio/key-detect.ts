import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { disposeTapSlot, ensureTapped, newTapSlot, type TapSlot } from '@/services/audio/tap'
import type { KeyDetector } from '../../services/audio/analysis'
import declaration from '@/registry/audio/key-detect/node'

/** Per node: its tap and key detector, freed on Stop and delete. */
export const keyState = defineNodeState<TapSlot<KeyDetector>>({ label: 'key-detect', dispose: disposeTapSlot })

const executor = (ctx: ExecutionContext) => {
  const slot = keyState.getOrCreate(ctx.nodeId, newTapSlot)
  const ready = ensureTapped(slot, async (rate) => new (await import('../../services/audio/analysis')).KeyDetector(rate))
  if (ready) {
    ready.tap.setSource(ctx.inputs.get('audio'))
    if (ctx.trig('reset')) ready.analyzer.reset()
    const frames = ready.tap.drain((l, r) => ready.analyzer.push(l, r))
    ready.analyzer.update(frames / ready.tap.sampleRate, Math.max(1, Math.min(120, ctx.num('window', 10))))
  }
  const v = ready?.analyzer.values() ?? { key: '', scale: '', confidence: 0, keyNumber: -1 }
  return new Map<string, unknown>([
    ['key', v.key],
    ['scale', v.scale],
    ['confidence', v.confidence],
    ['keyNumber', v.keyNumber],
    ['_error', slot.error],
  ])
}

export default defineNode({ ...declaration, executor })
