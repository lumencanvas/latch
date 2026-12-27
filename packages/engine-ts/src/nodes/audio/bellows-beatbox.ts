import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  configureSinger,
  performLine,
  stopLine,
  readSinger,
  routeSinger,
} from './bellows-singer/singerManager'
import { resolveSingerConfig, writeVoiceOutputs } from './bellows-singer/voiceConfig'
import declaration, { DEFAULT_VOICE, BEAT_PATTERNS } from '@/registry/audio/bellows-beatbox/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = !!ctx.connectedOutputs?.has('audio')
  const cfg = resolveSingerConfig(ctx.controls, DEFAULT_VOICE)
  cfg.dictionary = false
  cfg.send = 0
  configureSinger(ctx.nodeId, cfg)

  const presetId = ctx.str('preset', 'boots-and-cats')
  const preset = BEAT_PATTERNS.find((p) => p.id === presetId)
  const wiredPattern = ctx.inputs.get('pattern')
  // The typed pattern is the control's own: the input shares its id, and an empty wired value
  // read through ctx.str used to hide it.
  const typed = ctx.controls.get('pattern')
  const pattern =
    (typeof wiredPattern === 'string' && wiredPattern.trim()) ||
    (preset ? preset.text : typeof typed === 'string' ? typed.trim() : '')
  const bpmSet = ctx.num('bpm', 0)
  const swingSet = ctx.num('swing', -1)
  const line = {
    kind: 'beat' as const,
    pattern,
    bpm: bpmSet > 0 ? Math.min(220, Math.max(30, bpmSet)) : preset?.bpm ?? 96,
    swing: swingSet >= 0 ? Math.min(0.75, swingSet) : preset?.swing ?? 0,
    repeat: Math.max(1, Math.min(16, Math.round(ctx.num('repeat', 1)))),
    vel: Math.max(0, Math.min(1, ctx.num('vel', 0.8))),
  }

  if (ctx.trig('stop')) stopLine(ctx.nodeId, cfg)
  const r = readSinger(ctx.nodeId)
  if (pattern && (ctx.trig('trigger') || (r.done && ctx.bool('loop', false)))) performLine(ctx.nodeId, line)

  const out = new Map<string, unknown>()
  writeVoiceOutputs(out, r)
  out.delete('ipa')
  out.set('audio', routeSinger(ctx.nodeId, wired))
  return out
}

export default defineNode({ ...declaration, executor })
