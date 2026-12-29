import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'ramp',
  name: 'Ramp',
  version: '1.0.0',
  category: 'timing',
  description: 'A value that climbs from From to To: over and over at a rate (a phasor), or once over a duration when started.',
  icon: 'trending-up',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'start', type: 'trigger', label: 'Start', description: 'From the beginning (Once: runs it; Loop: restarts the cycle)' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Back to From (Once: and stops)' },
    { id: 'rate', type: 'number', label: 'Rate', description: 'Overrides the Rate control (cycles a second)', when: { mode: 'loop' } },
    { id: 'duration', type: 'number', label: 'Duration', description: 'Overrides the Duration control (seconds)', when: { mode: 'once' } },
  ],
  outputs: [
    { id: 'value', type: 'number', label: 'Value', description: 'From → To' },
    { id: 'phase', type: 'number', label: 'Phase', description: '0–1 through the cycle' },
    { id: 'wrap', type: 'trigger', label: 'Wrap / Done', description: 'Loop: fires as each cycle starts again. Once: fires when it reaches To' },
    { id: 'running', type: 'boolean', label: 'Running' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'loop', description: 'Loop climbs again and again; Once climbs one time when started',
      props: { options: [{ value: 'loop', label: 'Loop (phasor)' }, { value: 'once', label: 'Once' }] },
    },
    { id: 'rate', type: 'number', label: 'Rate (Hz)', default: 1, description: 'Cycles a second; negative runs it backwards', when: { mode: 'loop' }, props: { min: -50, max: 50, step: 0.01 } },
    { id: 'duration', type: 'number', label: 'Duration (s)', default: 1, description: 'How long one climb takes', when: { mode: 'once' }, props: { min: 0, max: 3600, step: 0.01 } },
    { id: 'from', type: 'number', label: 'From', default: 0, description: 'Where it starts', props: { step: 0.01 } },
    { id: 'to', type: 'number', label: 'To', default: 1, description: 'Where it ends', props: { step: 0.01 } },
    { id: 'autoStart', type: 'toggle', label: 'Start on Play', default: false, description: 'Once: run as soon as the flow plays', when: { mode: 'once' } },
  ],
  tags: ['ramp', 'phasor', 'phasor~', 'sawtooth', 'saw', 'line', 'line~', 'timer', 'progress', 'fade', 'tween', 'animation', 'timer chop', 'linear', 'one shot'],
  info: {
    overview: 'Gives a value that climbs steadily from From to To. In Loop it starts over at the top, at Rate cycles a second: a phasor, the clock behind sequencers, scanning and rotation. In Once it climbs one time, over Duration seconds, when Start fires, then holds at To and fires Done: fades, wipes and transitions. Phase is always 0–1, ready for an Easing node to shape the motion.',
    tips: [
      'Ramp → Easing → anything gives smooth starts and stops; Phase into a Map Range reaches any range.',
      'Wrap fires once a cycle: a steady pulse at any rate, in step with the ramp.',
      'Once with a long Duration and Done into the next Ramp\'s Start chains steps of a show.',
      'Edge on Value fires when the ramp passes a point of your choosing.',
    ],
    pairsWith: ['easing', 'map-range', 'edge', 'lfo', 'interval'],
  },
}

export default defineNode({ definition })
