import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

export const EXAMPLE = `# time  name  value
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

export default defineNode({ definition })
