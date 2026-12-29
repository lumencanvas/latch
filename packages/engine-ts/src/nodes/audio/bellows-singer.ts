import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  routeSinger,
  configureSinger,
  performLine,
  stopLine,
  readSinger,
  type MelodyFit,
} from './bellows-singer/singerManager'
import { resolveSingerConfig, writeVoiceOutputs } from './bellows-singer/voiceConfig'
import { parseMelody } from './bellows-singer/melody'
import declaration, { DEFAULT_VOICE } from '@/registry/audio/bellows-singer/node'

const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const cfg = resolveSingerConfig(ctx.controls, DEFAULT_VOICE)
  const wired = !!ctx.connectedOutputs?.has('audio')
  cfg.send = 0 // sound only down the wire (the shared reverb bus returns into master)
  configureSinger(ctx.nodeId, cfg)

  if (ctx.trig('stop')) stopLine(ctx.nodeId, cfg)
  if (ctx.trig('trigger')) {
    const lyrics = ctx.str('lyrics', '').trim()
    const rawNotes = ctx.inputs.get('notes') ?? ctx.controls.get('notes')
    const notes = parseMelody(rawNotes, ctx.num('noteLength', 1), ctx.num('bpm', 100))
    const mode = ctx.str('melodyMode', 'loop') as MelodyFit['mode']
    const keyIdx = Math.max(0, KEYS.indexOf(ctx.str('improvKey', 'C')))
    const fit: MelodyFit = {
      mode: mode === 'fixed' || mode === 'improvise' ? mode : 'loop',
      root: (Math.round(ctx.num('improvOctave', 4)) + 1) * 12 + keyIdx,
      scale: ctx.str('improvScale', 'major'),
      bpm: ctx.num('bpm', 100),
      beat: ctx.num('noteLength', 1),
    }
    if (lyrics && (notes.length > 0 || fit.mode === 'improvise')) performLine(ctx.nodeId, { kind: 'sing', lyrics, notes, fit })
  }

  const out = new Map<string, unknown>()
  writeVoiceOutputs(out, readSinger(ctx.nodeId))
  out.set('audio', routeSinger(ctx.nodeId, wired))
  return out
}

export default defineNode({ ...declaration, executor })
