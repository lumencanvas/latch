import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { pickedFolder } from '@/services/files/pickedFolders'
import {
  configureSfz,
  sfzError,
  sfzGate,
  sfzLoadState,
  sfzRoute,
  sfzTrigger,
} from './sfz-instrument/sfzManager'
import declaration from '@/registry/audio/sfz-instrument/node'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = !!ctx.connectedOutputs?.has('audio')
  const url = ctx.str('url', '').trim()
  const folder = pickedFolder(ctx.nodeId)
  const source = url || folder?.source || ''
  const file = url ? '' : ctx.str('file', '').trim() || folder?.sfz[0] || ''
  configureSfz(ctx.nodeId, source, file, Math.max(0, Math.min(2, ctx.num('gain', 0.8))), Math.max(-1, Math.min(1, ctx.num('pan', 0))))

  const chord = ctx.inputs.get('notes')
  const notes = Array.isArray(chord) && chord.length > 0
    ? chord.map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 127)
    : [Math.max(0, Math.min(127, Math.round(ctx.num('note', 60))))]
  const velRaw = ctx.num('velocity', 100)
  const vel = clamp01(velRaw > 1 ? velRaw / 127 : velRaw)
  if (ctx.trig('trigger')) sfzTrigger(ctx.nodeId, notes, vel)
  sfzGate(ctx.nodeId, ctx.level('gate'), notes, vel)

  const st = source ? sfzLoadState(source, file) : { loading: false, error: null, regions: 0 }
  const error = sfzError(ctx.nodeId) ?? st.error ?? (source ? (st.regions ? '' : st.loading ? 'loading…' : '') : 'choose a folder or give a URL')
  return new Map<string, unknown>([
    ['audio', sfzRoute(ctx.nodeId, wired)],
    ['regions', st.regions],
    ['loading', st.loading],
    ['error', error],
  ])
}

export default defineNode({ ...declaration, executor })
