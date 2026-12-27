import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { evaluateCurve, normalizeCurve } from '@/utils/curve'
import declaration, { MAX_TRACKS, defaults } from '@/registry/timing/timeline/node'

interface Clock { t: number; playing: boolean; started: boolean }
export const timelineClocks = defineNodeState<Clock>({ label: 'timeline' })

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const duration = Math.min(3600, Math.max(0.1, ctx.num('duration', 8) || 8))
  const loop = ctx.bool('loop', true)
  let c = timelineClocks.get(ctx.nodeId)
  if (!c) {
    c = { t: 0, playing: false, started: false }
    timelineClocks.set(ctx.nodeId, c)
  }
  if (!c.started) {
    c.started = true
    c.playing = ctx.bool('autoPlay', true)
  }
  const speed = ctx.num('speed', 1)
  const back = speed < 0 // played backwards, the start is the end
  c.t = Math.min(c.t, duration) // Length made shorter
  if (ctx.trig('restart')) { c.t = back ? duration : 0; c.playing = true }
  if (ctx.trig('play')) {
    if (!loop && (back ? c.t <= 0 : c.t >= duration)) c.t = back ? duration : 0
    c.playing = true
  }
  if (ctx.trig('stop')) c.playing = false

  let ended = false
  const scrub = ctx.inputs.get('time')
  if (typeof scrub === 'number' && Number.isFinite(scrub)) {
    c.t = Math.min(duration, Math.max(0, scrub))
  } else if (c.playing) {
    let t = c.t + Math.max(0, ctx.deltaTime) * speed // the engine already caps a frame's step
    if (t >= duration || t < 0) {
      ended = true
      if (loop) t = ((t % duration) + duration) % duration
      else {
        t = t < 0 ? 0 : duration
        c.playing = false
      }
    }
    c.t = t
  }

  const progress = c.t / duration
  const out = new Map<string, unknown>([
    ['time', c.t], ['progress', progress], ['playing', c.playing], ['end', ended ? TRIGGER : 0],
  ])
  for (let i = 1; i <= MAX_TRACKS; i++) {
    const v = evaluateCurve(normalizeCurve(ctx.controls.get(`curve${i}`) ?? defaults[i - 1]), progress)
    const lo = ctx.num(`min${i}`, 0)
    const hi = ctx.num(`max${i}`, 1)
    out.set(`track${i}`, lo + (hi - lo) * v)
  }
  return out
}

export default defineNode({ ...declaration, executor })
