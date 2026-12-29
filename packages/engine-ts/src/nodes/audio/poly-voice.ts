import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  configureVoice,
  queueNote,
  setPolyGate,
  routeChannel,
  getVoice,
} from '@/registry/audio/bellows-instrument/bellowsManager'
import { resolveVoiceConfig } from '@/registry/audio/bellows-instrument/engineParams'
import declaration from '@/registry/audio/poly-voice/node'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

function readNotes(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  return (raw as unknown[])
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
    .map((n) => Math.max(0, Math.min(127, Math.round(n))))
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = !!ctx.connectedOutputs?.has('audio')
  const cfg = resolveVoiceConfig(ctx.controls)
  configureVoice(ctx.nodeId, { ...cfg, send: 0 }) // wired: sound only down the wire

  const notes = readNotes(ctx.inputs.get('notes'))
  const velRaw = ctx.num('velocity', 100)
  const vel = clamp01(velRaw > 1 ? velRaw / 127 : velRaw)

  // Trigger fires the whole chord as one-shots (boot-safe — queued while booting, then replayed).
  if (ctx.trig('trigger')) {
    for (const n of notes) queueNote(ctx.nodeId, n, vel)
  }

  // Gate is LEVEL-based (self-heals through the boot window): manager holds the chord's ids.
  setPolyGate(ctx.nodeId, ctx.level('gate'), notes, vel)

  const audio = routeChannel(ctx.nodeId, getVoice(ctx.nodeId)?.instrument ?? null, wired)
  return new Map<string, unknown>([['audio', audio]])
}

export default defineNode({ ...declaration, executor })
