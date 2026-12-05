import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition, ControlDefinition, UIRow } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { evaluateCurve, normalizeCurve, type CurvePoint } from '@/utils/curve'

/**
 * Timeline (parity plan 8.2): up to four tracks, each a curve drawn over the timeline's length, played
 * from start to end and out as numbers: a fade, a camera move, a light cue, a slow build, timed to the
 * second. Each track's curve (0 to 1 up) is scaled into its own range. Wire Time to scrub it instead.
 */
export const MAX_TRACKS = 4

interface Clock { t: number; playing: boolean; started: boolean }
export const timelineClocks = defineNodeState<Clock>({ label: 'timeline' })

const SHOWN: Record<number, string[]> = { 1: ['1', '2', '3', '4'], 2: ['2', '3', '4'], 3: ['3', '4'], 4: ['4'] }
const trackControls: ControlDefinition[] = []
/** The node's face: each shown track's curve; its Min and Max are in Properties. */
const trackRows: UIRow[] = []
const defaults: CurvePoint[][] = [[[0, 0], [1, 1]], [[0, 0], [0.5, 1], [1, 0]], [[0, 1], [1, 0]], [[0, 0], [0.25, 1], [0.75, 1], [1, 0]]]
for (let i = 1; i <= MAX_TRACKS; i++) {
  const when = { tracks: { in: SHOWN[i] } }
  trackControls.push(
    { id: `curve${i}`, type: 'curve', label: `Track ${i}`, default: defaults[i - 1], description: 'Across is time, start to end; up is the value, Min to Max', when },
    { id: `min${i}`, type: 'number', label: `Track ${i} Min`, default: 0, when, props: { step: 0.01 } },
    { id: `max${i}`, type: 'number', label: `Track ${i} Max`, default: 1, when, props: { step: 0.01 } },
  )
  trackRows.push(
    { when, widgets: [{ type: 'curve', bind: `curve${i}`, label: `Track ${i}` }] },
    { when, surfaces: ['panel'], widgets: [{ type: 'number', bind: `min${i}`, label: `Track ${i} Min` }, { type: 'number', bind: `max${i}`, label: `Track ${i} Max` }] },
  )
}

const definition: NodeDefinition = {
  id: 'timeline',
  name: 'Timeline',
  version: '1.0.0',
  category: 'timing',
  description: 'Tracks of values drawn over time, played start to end: fades, camera moves, cues, builds.',
  icon: 'gantt-chart',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'play', type: 'trigger', label: 'Play', description: 'Plays from where it is (from the start if it had ended)' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: 'Pauses where it is' },
    { id: 'restart', type: 'trigger', label: 'Restart', description: 'Back to the start, playing' },
    { id: 'time', type: 'number', label: 'Time', description: 'Seconds: wired, it sets the playhead instead of the clock (scrub)' },
    { id: 'speed', type: 'number', label: 'Speed', description: 'Overrides the Speed control' },
  ],
  outputs: [
    // Shown with their controls (a wired one always shows, and every track is played either way).
    ...Array.from({ length: MAX_TRACKS }, (_, k) => ({
      id: `track${k + 1}`, type: 'number' as const, label: `Track ${k + 1}`,
      ...(k > 0 ? { when: { tracks: { in: SHOWN[k + 1] } } } : {}),
    })),
    { id: 'time', type: 'number', label: 'Time', description: 'Seconds from the start' },
    { id: 'progress', type: 'number', label: 'Progress', description: '0 at the start, 1 at the end' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'end', type: 'trigger', label: 'End', description: 'Fires each time it reaches the end' },
  ],
  controls: [
    { id: 'duration', type: 'number', label: 'Length (s)', default: 8, props: { min: 0.1, max: 3600, step: 0.1 } },
    { id: 'loop', type: 'toggle', label: 'Loop', default: true },
    { id: 'autoPlay', type: 'toggle', label: 'Play on Start', default: true },
    { id: 'speed', type: 'number', label: 'Speed', default: 1, description: '2 plays twice as fast, -1 backwards', props: { min: -10, max: 10, step: 0.05 } },
    {
      id: 'tracks', type: 'select', label: 'Tracks', default: '2',
      props: { options: [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })) },
    },
    ...trackControls,
  ],
  // Every shown track's curve on the face (the auto layout cut off after eight controls, hiding
  // Track 2 behind "more in properties"); Min and Max in Properties.
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'play', label: 'Play' }, { type: 'button', bind: 'stop', label: 'Stop' }, { type: 'button', bind: 'restart', label: 'Restart' }] },
      { widgets: [{ type: 'number', bind: 'duration', label: 'Length (s)' }, { type: 'select', bind: 'tracks', label: 'Tracks' }] },
      { widgets: [{ type: 'toggle', bind: 'loop', label: 'Loop' }] },
      { widgets: [{ type: 'toggle', bind: 'autoPlay', label: 'Play on Start' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'speed', label: 'Speed' }] },
      ...trackRows,
    ],
  },
  tags: ['timeline', 'keyframes', 'automation', 'curve', 'envelope', 'sequence', 'cue', 'fade', 'animation', 'tween', 'score', 'show control'],
  info: {
    overview:
      'Draws values over time and plays them back: each track is a curve from the start of the timeline to its end, and its output follows the curve as the playhead moves, scaled from the track\'s Min to its Max. Use it for anything timed: a fade over eight seconds, a camera sweep, lights that build through a song, a scene that changes on cue. Loop plays it round again; Play, Stop and Restart drive it from triggers, and a number wired into Time scrubs it by hand.',
    tips: [
      'Click empty space on a curve to add a point, drag to move it, double-click to remove it.',
      'End fires when it reaches the end: chain timelines, or step a Cue List.',
      'Wire a Slider into Time to scrub through it while you design.',
      'Speed -1 plays it backwards; with Loop on it goes round the other way.',
    ],
    pairsWith: ['cue-list', 'camera-3d', 'transform-2d', 'metronome', 'slider'],
  },
}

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

export default defineNode({
  definition,
  executor,
  actions: {
    play: (nodeId) => press(nodeId, 'play'),
    stop: (nodeId) => press(nodeId, 'stop'),
    restart: (nodeId) => press(nodeId, 'restart'),
  },
})
