import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { createLooper, type Looper } from '@/services/audio/looper'
import {
  barLength,
  countBar,
  newBarClock,
  nextAction,
  type BarClock,
  type LooperTrigger,
} from './looper/logic'
import declaration from '@/registry/audio/looper/node'

interface LooperState {
  looper: Looper | null
  starting: boolean
  error: string | null
  retryAt: number
  bars: BarClock
  maxSeconds: number
  /** Triggers that arrived while the worklet was starting (applied in order once it's ready). */
  queued: LooperTrigger[]
}

/** Per node; the worklet and its buffer are freed on Stop and delete. */
export const looperState = defineNodeState<LooperState>({
  label: 'looper',
  dispose: (s) => {
    s.looper?.dispose()
    s.looper = null
  },
})

const TRIGGERS: LooperTrigger[] = ['clear', 'record', 'overdub', 'play']

const executor = (ctx: ExecutionContext) => {
  const s = looperState.getOrCreate(ctx.nodeId, () => ({ looper: null, starting: false, error: null, retryAt: 0, bars: newBarClock(), maxSeconds: 60, queued: [] }))
  if (!s.looper && !s.starting && performance.now() >= s.retryAt) {
    s.starting = true
    s.maxSeconds = Math.max(1, Math.min(300, ctx.num('maxSeconds', 60)))
    createLooper(s.maxSeconds).then(
      (l) => {
        s.starting = false
        if (looperState.get(ctx.nodeId) !== s) l.dispose() // stopped while it started
        else s.looper = l
      },
      () => {
        s.starting = false
        s.error = "audio hasn't started: play something first"
        s.retryAt = performance.now() + 2000 // not every frame
        s.queued = [] // presses that couldn't take effect shouldn't fire seconds later on a retry
      },
    )
  }

  // Bars are measured on the engine's clock, the one the Metronome counts with.
  if (ctx.trig('bar')) s.bars = countBar(s.bars, ctx.totalTime)
  const barSeconds = barLength(s.bars, ctx.totalTime)

  const fired = TRIGGERS.filter((t) => ctx.trig(t))
  const l = s.looper
  if (!l) {
    // Still starting (the worklet loads asynchronously): keep the presses, e.g. a Record fired on
    // the first bar right after Play, instead of dropping them.
    if (fired.length) s.queued = [...s.queued, ...fired].slice(-8)
  } else {
    l.setInput(ctx.inputs.get('audio'))
    // The worklet reports its mode back asynchronously, so track it here across several presses.
    let mode = l.status().mode
    for (const t of [...s.queued.splice(0), ...fired]) {
      const action = nextAction(mode, t)
      if (action === 'close') l.close(barSeconds)
      else if (action) l[action]()
      mode = action === 'record' ? 'recording' : action === 'close' || action === 'play' ? 'playing' : action === 'overdub' ? 'overdubbing' : action === 'stop' ? 'stopped' : action === 'clear' ? 'empty' : mode
    }
  }
  const st = l?.status()
  return new Map<string, unknown>([
    ['audio', l?.output ?? null],
    ['state', st?.mode ?? (s.error ? 'unavailable' : 'starting')],
    ['length', st?.length ?? 0],
    ['position', st?.position ?? 0],
    ['_error', s.error],
  ])
}

export default defineNode({ ...declaration, executor })
