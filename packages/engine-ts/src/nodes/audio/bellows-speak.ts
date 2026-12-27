import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  routeSinger,
  configureSinger,
  performLine,
  stopLine,
  readSinger,
} from './bellows-singer/singerManager'
import { resolveSingerConfig, writeVoiceOutputs } from './bellows-singer/voiceConfig'
import declaration, { BREATH_OPTIONS, DEFAULT_VOICE } from '@/registry/audio/bellows-speak/node'

const BREATHS = new Set(BREATH_OPTIONS.map((o) => o.value))

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const cfg = resolveSingerConfig(ctx.controls, DEFAULT_VOICE)
  const wired = !!ctx.connectedOutputs?.has('audio')
  cfg.send = 0 // sound only down the wire (the shared reverb bus returns into master)
  configureSinger(ctx.nodeId, cfg)

  if (ctx.trig('stop')) stopLine(ctx.nodeId, cfg)
  if (ctx.trig('trigger')) {
    const text = ctx.str('text', '').trim()
    if (text) {
      const rate = Math.min(2, Math.max(0.5, ctx.num('rate', 1)))
      const pitch = ctx.num('pitch', 0)
      const breathRaw = ctx.str('breath', 'between')
      const breath = (BREATHS.has(breathRaw) ? breathRaw : 'between') as 'between' | 'all' | 'none'
      performLine(ctx.nodeId, {
        kind: 'speak',
        text,
        rate,
        hz: pitch > 0 ? Math.min(400, Math.max(40, pitch)) : undefined,
        breath,
      })
    }
  }

  const out = new Map<string, unknown>()
  writeVoiceOutputs(out, readSinger(ctx.nodeId))
  out.set('audio', routeSinger(ctx.nodeId, wired))
  return out
}

export default defineNode({ ...declaration, executor })
