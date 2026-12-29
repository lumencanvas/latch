import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  configureSoundfont,
  sfTrigger,
  sfGate,
  sfRoute,
  sfStatus,
  fontPresets,
  fontLoading,
  type SoundfontConfig,
} from './bellows-soundfont/soundfontManager'
import declaration from '@/registry/audio/bellows-soundfont/node'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = !!ctx.connectedOutputs?.has('audio')
  const asset = ctx.controls.get('font')
  const url = ctx.str('url', '').trim()
  const source = url || (typeof asset === 'string' ? asset : '')
  const cfg: SoundfontConfig = {
    source,
    preset: ctx.num('preset', 0),
    gain: Math.max(0, Math.min(2, ctx.num('gain', 0.8))),
    pan: Math.max(-1, Math.min(1, ctx.num('pan', 0))),
    send: 0,
    attack: Math.max(0, Math.min(10, ctx.num('attack', 0.002))),
    release: Math.max(0, Math.min(10, ctx.num('release', 0.25))),
  }
  configureSoundfont(ctx.nodeId, cfg)

  const chord = ctx.inputs.get('notes')
  const notes = Array.isArray(chord) && chord.length > 0
    ? chord.map(Number).filter((n) => Number.isFinite(n) && n >= 0 && n <= 127)
    : [Math.max(0, Math.min(127, Math.round(ctx.num('note', 60))))]
  const velRaw = ctx.num('velocity', 100)
  const vel = clamp01(velRaw > 1 ? velRaw / 127 : velRaw)
  if (ctx.trig('trigger')) sfTrigger(ctx.nodeId, notes, vel)
  sfGate(ctx.nodeId, ctx.level('gate'), notes, vel)

  const presets = source ? fontPresets(source) : []
  const st = sfStatus(ctx.nodeId)
  return new Map<string, unknown>([
    ['audio', sfRoute(ctx.nodeId, wired)],
    ['presetName', st.presetName],
    ['presets', presets.map((p, i) => `${i}: ${p.name} (${p.bank}:${p.program})`)],
    ['presetCount', presets.length],
    ['loading', source ? fontLoading(source) : false],
    ['error', st.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
