import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { microphones } from '@/services/audio/microphones'
import { findBeat } from '../../shared/audio/beats'
import { audioNodes, getOrCreateNode } from '../../shared/audio/shared'
import { shareDevices } from '../../shared/devices'
import declaration from '@/registry/inputs/audio-input/node'

const shared = shareDevices('audio-input', microphones)

function silence(error?: string): Map<string, unknown> {
  const outputs = new Map<string, unknown>([['audio', null], ['level', -Infinity], ['beat', false]])
  if (error) outputs.set('_error', error)
  return outputs
}

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const id = ctx.nodeId
  if (!((ctx.controls.get('enabled') as boolean) ?? true)) {
    shared.release(id)
    return silence()
  }
  const mic = await shared.use(id, ctx.controls.get('source'))
  if (!mic) return silence('Microphone access denied')

  const meter = getOrCreateNode(`${id}_meter`, () => new Tone.Meter())
  const fft = getOrCreateNode(`${id}_fft`, () => new Tone.FFT(256))
  const before = audioNodes.get(`${id}_input`)
  if (before !== mic) {
    for (const to of [meter, fft]) before?.disconnect(to)
    for (const to of [meter, fft]) mic.connect(to)
    audioNodes.set(`${id}_input`, mic)
  }

  const level = meter.getValue()
  return new Map<string, unknown>([
    ['audio', mic],
    ['level', typeof level === 'number' ? level : level[0]],
    ['beat', findBeat(id, fft.getValue()).beat],
  ])
}

export default defineNode({ ...declaration, executor })
