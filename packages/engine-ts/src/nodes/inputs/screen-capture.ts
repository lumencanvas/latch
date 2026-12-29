import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { screenShareState } from '@/services/capture/screenShare'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { resolveEffectSource } from '../../shared/visual/shared'
import declaration from '@/registry/inputs/screen-capture/node'

const executor = (ctx: ExecutionContext) => {
  const share = screenShareState.get(ctx.nodeId)
  const out = new Map<string, unknown>([
    ['texture', null], ['video', null], ['audio', null], ['width', 0], ['height', 0], ['sharing', false],
  ])
  if (!share) return out

  // Through the canvas copy: a video-backed texture samples black in the shader renderer.
  const frame = resolveEffectSource(ctx.nodeId, getThreeShaderRenderer(), share.video)
  if (share.stream.getAudioTracks().length > 0 && !share.audio) {
    try {
      const raw = Tone.getContext().rawContext as unknown as AudioContext
      const source = raw.createMediaStreamSource(share.stream)
      const gain = new Tone.Gain(1)
      Tone.connect(source, gain)
      share.audio = { source, gain }
    } catch {
      /* sound is optional; the video still works */
    }
  }
  out.set('texture', frame?.tex ?? null)
  out.set('video', share.video)
  out.set('audio', share.audio?.gain ?? null)
  out.set('width', frame?.w ?? 0)
  out.set('height', frame?.h ?? 0)
  out.set('sharing', true)
  return out
}

export default defineNode({ ...declaration, executor })
