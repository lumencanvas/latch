import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/panner-3d/node'

interface PannerState {
  panner: Tone.Panner3D
  source: Tone.ToneAudioNode | null
}

function unwire(s: PannerState): void {
  if (!s.source) return
  try {
    s.source.disconnect(s.panner)
  } catch {
    /* already disconnected */
  }
  s.source = null
}

/** Per node; freed, and the upstream node unwired, on Stop and delete. */
export const pannerState = defineNodeState<PannerState>({
  label: 'panner-3d',
  dispose: (s) => {
    unwire(s)
    s.panner.dispose()
  },
})

const executor = (ctx: ExecutionContext) => {
  const source = (ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null
  const s = pannerState.getOrCreate(ctx.nodeId, () => ({ panner: new Tone.Panner3D({ panningModel: 'HRTF', distanceModel: 'inverse' }), source: null }))
  if (source !== s.source) {
    unwire(s)
    if (source) {
      source.connect(s.panner)
      s.source = source
    }
  }
  const p = s.panner
  const model = ctx.str('model', 'HRTF') === 'equalpower' ? 'equalpower' : 'HRTF'
  if (p.panningModel !== model) p.panningModel = model
  const rolloff = Math.max(0, ctx.num('rolloff', 1))
  if (p.rolloffFactor !== rolloff) p.rolloffFactor = rolloff
  const ref = Math.max(0.01, ctx.num('refDistance', 1))
  if (p.refDistance !== ref) p.refDistance = ref
  setParam(p.positionX, ctx.num('x', 0))
  setParam(p.positionY, ctx.num('y', 0))
  setParam(p.positionZ, ctx.num('z', -1))
  return new Map<string, unknown>([['audio', source ? p : null]])
}

export default defineNode({ ...declaration, executor })
