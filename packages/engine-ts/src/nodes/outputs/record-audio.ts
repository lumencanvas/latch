import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { TRIGGER } from '@/engine/trigger'
import { recordAudioFrame } from '@/services/capture/audioTakes'
import declaration from '@/registry/outputs/record-audio/node'

const executor = (ctx: ExecutionContext) => {
  const t = recordAudioFrame(ctx.nodeId, {
    record: ctx.trig('record'),
    stop: ctx.trig('stop'),
    audio: (ctx.inputs.get('audio') as Tone.ToneAudioNode | undefined) ?? null,
    controls: ctx.controls,
  })
  return new Map<string, unknown>([
    ['recording', t.recording],
    ['seconds', t.seconds],
    ['file', t.file],
    ['done', t.done ? TRIGGER : 0],
    ['status', t.status],
  ])
}

export default defineNode({ ...declaration, executor })
