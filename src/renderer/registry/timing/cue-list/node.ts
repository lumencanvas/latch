import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { cueAt, parseCues, type Cue } from './logic'

interface Playhead {
  playing: boolean
  /** Played (or jumped) at least once: before that, no cue is current. */
  started: boolean
  /** Wall-clock ms the list's 0:00 corresponds to (while playing). */
  startMs: number
  /** Where it is, in seconds (held while stopped). */
  position: number
  index: number
  text: string
  cues: Cue[]
  errors: string[]
  /** The last Go to value seen: a jump happens when it changes. */
  lastGoto?: unknown
}

/** Per-node playhead (cleared on Stop and delete). */
export const cueListState = defineNodeState<Playhead>({ label: 'cue-list' })

const EXAMPLE = `# time  name  value
0:00.0  intro  0.2
0:04.0  build  0.6
0:08.0  drop   1
0:12.0  calm   0.1`

const definition: NodeDefinition = {
  id: 'cue-list',
  name: 'Cue List',
  version: '1.0.0',
  category: 'timing',
  description: 'A timed list of cues for a show: each line gives a time, a name and a value.',
  icon: 'list-video',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'play', type: 'trigger', label: 'Play', description: 'Starts from the beginning, or resumes after Stop' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: 'Pauses where it is' },
    { id: 'goto', type: 'any', label: 'Go to', description: 'Jumps to a cue by its number (0 = first) or its name' },
  ],
  outputs: [
    { id: 'value', type: 'any', label: 'Value', description: 'The current cue\'s value: a number, or text' },
    { id: 'cue', type: 'string', label: 'Cue', description: 'The current cue\'s name' },
    { id: 'index', type: 'number', label: 'Index', description: 'The current cue\'s number, 0 for the first (-1 before it)' },
    { id: 'fired', type: 'trigger', label: 'Cue Fired', description: 'Fires as each cue starts' },
    { id: 'time', type: 'number', label: 'Time', description: 'Seconds since the start' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
  ],
  controls: [
    {
      id: 'cues', type: 'text', label: 'Cues', default: EXAMPLE,
      description: 'One cue per line: time (0:04.5 or 4.5), name, value. # starts a comment.',
      props: { multiline: true, rows: 6, placeholder: '0:00.0  intro  0.2' },
    },
    { id: 'loop', type: 'toggle', label: 'Loop', default: false },
    { id: 'length', type: 'number', label: 'Length (s)', default: 0, description: 'Loop: start over after this many seconds (0 = at the last cue)', when: { loop: true }, props: { min: 0, step: 0.1 } },
    { id: 'autoplay', type: 'toggle', label: 'Play on Start', default: false, description: 'Start playing when the flow does' },
  ],
  tags: ['cue', 'cues', 'qlist', 'timeline', 'show', 'sequence', 'script', 'score', 'schedule', 'automation', 'setlist'],
  info: {
    overview:
      'Runs a show from a written list. Each line is a time, a name and a value, e.g. "0:08.0  drop  1"; when the playhead passes a cue, Value, Cue and Index switch to it and Cue fired fires. Play starts or resumes, Stop pauses, Go to jumps to a cue by number or name. Loop starts over at Length, or at the last cue.',
    tips: [
      'Value into a Map Range or a crossfade to script the intensity of a piece.',
      'Cue into a Switch or a Compare to change scenes by name.',
      'Turn on Play on start for an installation that runs its script by itself.',
    ],
    pairsWith: ['switch', 'compare', 'map-range', 'trigger'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const now = performance.now()
  const text = ctx.str('cues', EXAMPLE)
  let s = cueListState.get(ctx.nodeId)
  if (!s) {
    const parsed = parseCues(text)
    const autoplay = ctx.bool('autoplay', false)
    s = { playing: autoplay, started: autoplay, startMs: now, position: 0, index: -1, text, ...parsed }
    cueListState.set(ctx.nodeId, s)
  } else if (s.text !== text) {
    Object.assign(s, { text, ...parseCues(text) })
  }

  if (ctx.trig('stop') && s.playing) {
    s.position = (now - s.startMs) / 1000
    s.playing = false
  }
  if (ctx.trig('play') && !s.playing) {
    // Resume where it stopped, or from the start once it has played to the end.
    const last = s.cues.at(-1)?.time ?? 0
    if (s.position >= last && s.index === s.cues.length - 1 && s.cues.length > 0 && !ctx.bool('loop', false)) s.position = 0
    s.startMs = now - s.position * 1000
    s.playing = true
    s.started = true
  }

  const goto = ctx.inputs.get('goto')
  let jumped = false
  if (goto !== undefined && goto !== null && goto !== s.lastGoto) {
    const i = typeof goto === 'number' ? Math.round(goto) : s.cues.findIndex((c) => c.name === String(goto))
    if (i >= 0 && i < s.cues.length) {
      s.position = s.cues[i].time
      s.startMs = now - s.position * 1000
      s.started = true
      jumped = true
    }
  }
  s.lastGoto = goto

  let t = s.playing ? (now - s.startMs) / 1000 : s.position
  const end = ctx.num('length', 0) > 0 ? ctx.num('length', 0) : (s.cues.at(-1)?.time ?? 0)
  if (s.playing && ctx.bool('loop', false) && end > 0 && t >= end) {
    t %= end
    s.startMs = now - t * 1000
    s.index = -1 // the first cue fires again
  }
  if (s.playing) s.position = t

  const index = s.started ? cueAt(s.cues, t) : -1
  // Cues fire as the playhead reaches them, or on a jump; never while sitting stopped.
  const fired = index >= 0 && ((s.playing && index !== s.index) || jumped)
  s.index = index
  const cue = index >= 0 ? s.cues[index] : null
  return new Map<string, unknown>([
    ['value', cue?.value ?? null],
    ['cue', cue?.name ?? ''],
    ['index', index],
    ['fired', fired ? TRIGGER : 0],
    ['time', t],
    ['playing', s.playing],
    ['_error', s.errors.length ? s.errors.join('; ') : null],
  ])
}

export default defineNode({ definition, executor })
