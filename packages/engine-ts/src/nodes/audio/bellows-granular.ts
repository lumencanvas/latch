import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import {
  configureGranular,
  granularTrigger,
  granularGate,
  granularRoute,
  granularError,
  granularSourceState,
} from './bellows-granular/granularManager'
import declaration, { GRANULAR_PARAMS } from '@/registry/audio/bellows-granular/node'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = !!ctx.connectedOutputs?.has('audio')
  const asset = ctx.controls.get('file')
  // An empty wired URL used to hide the typed one, while the file underneath still showed through.
  const source = wiredOrTyped(ctx, 'url') || (typeof asset === 'string' ? asset : '')
  const params: Record<string, number> = {}
  for (const p of GRANULAR_PARAMS) params[p.name] = Math.min(p.max, Math.max(p.min, ctx.num(p.name, p.default)))
  params.baseNote = Math.round(params.baseNote)
  configureGranular(ctx.nodeId, {
    source,
    params,
    gain: Math.max(0, Math.min(2, ctx.num('gain', 0.8))),
    pan: Math.max(-1, Math.min(1, ctx.num('pan', 0))),
    send: 0,
  })

  const chord = ctx.inputs.get('notes')
  const notes = Array.isArray(chord) && chord.length > 0
    ? chord.map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 127)
    : [Math.max(0, Math.min(127, Math.round(ctx.num('note', params.baseNote))))]
  const velRaw = ctx.num('velocity', 100)
  const vel = clamp01(velRaw > 1 ? velRaw / 127 : velRaw)
  if (ctx.trig('trigger')) granularTrigger(ctx.nodeId, notes, vel, Math.max(0.05, ctx.num('length', 1)))
  granularGate(ctx.nodeId, ctx.level('gate'), notes, vel)

  const st = source ? granularSourceState(source) : { loading: false, seconds: 0, error: null }
  return new Map<string, unknown>([
    ['audio', granularRoute(ctx.nodeId, wired)],
    ['seconds', st.seconds],
    ['loading', st.loading],
    ['error', granularError(ctx.nodeId) ?? st.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
