import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  configureVoice,
  queueNote,
  setMonoGate,
  routeChannel,
  getVoice,
} from '@/registry/audio/bellows-instrument/bellowsManager'
import { resolveVoiceConfig } from '@/registry/audio/bellows-instrument/engineParams'
import declaration from '@/registry/audio/bellows-instrument/node'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  // Idempotent boot/voice acquisition + config push (async kernel boot applies it on boot).
  // The sound goes ONLY down the Audio wire, so the shared reverb send (which returns into master)
  // stays off; a Bellows Reverb downstream replaces it.
  const wired = !!ctx.connectedOutputs?.has('audio')
  const cfg = resolveVoiceConfig(ctx.controls)
  configureVoice(ctx.nodeId, { ...cfg, send: 0 })

  // Note value is a MIDI number (bellows resolves it through the active tuning);
  // velocity accepts 0–1 directly or 0–127 (normalized like the synth node).
  const note = ctx.num('note', 60)
  const velRaw = ctx.num('velocity', 100)
  const vel = clamp01(velRaw > 1 ? velRaw / 127 : velRaw)

  // Latch the trigger edge EVERY frame (even while booting) → queueNote plays it now or
  // replays it on boot, so a hit that lands in the async boot window isn't dropped.
  if (ctx.trig('trigger')) queueNote(ctx.nodeId, note, vel)

  // Gate is LEVEL-based (self-heals through the boot window): manager holds the note id.
  setMonoGate(ctx.nodeId, ctx.level('gate'), note, vel)

  // Wired: its own direct output. Unwired: the silent output.
  const audio = routeChannel(ctx.nodeId, getVoice(ctx.nodeId)?.instrument ?? null, wired)
  return new Map<string, unknown>([['audio', audio]])
}

export default defineNode({ ...declaration, executor })
