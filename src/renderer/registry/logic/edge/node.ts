import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'edge',
  name: 'Edge',
  version: '1.0.0',
  category: 'logic',
  description: 'Fires when a value crosses a threshold: on the way up, on the way down, or both.',
  icon: 'activity',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'number', label: 'Value', description: 'A number (or a true/false, as 1/0)' },
    { id: 'threshold', type: 'number', label: 'Threshold', description: 'Overrides the Threshold control' },
  ],
  outputs: [
    { id: 'edge', type: 'trigger', label: 'Edge', description: 'Fires on the crossings chosen in Direction' },
    { id: 'rising', type: 'trigger', label: 'Rising', description: 'Fires when it goes above the threshold' },
    { id: 'falling', type: 'trigger', label: 'Falling', description: 'Fires when it goes back below' },
    { id: 'high', type: 'boolean', label: 'High', description: 'Above the threshold now' },
  ],
  controls: [
    {
      id: 'direction', type: 'select', label: 'Direction', default: 'rising', description: 'Which crossings Edge fires on',
      props: { options: [{ value: 'rising', label: 'Rising (going up)' }, { value: 'falling', label: 'Falling (going down)' }, { value: 'both', label: 'Both' }] },
    },
    { id: 'threshold', type: 'number', label: 'Threshold', default: 0.5, description: 'The level to cross', props: { step: 0.01 } },
    { id: 'hysteresis', type: 'number', label: 'Hysteresis', default: 0, description: 'How far back below it must fall before it can fire again (ignores jitter)', props: { min: 0, step: 0.01 } },
  ],
  tags: ['edge', 'edge detect', 'rising edge', 'falling edge', 'threshold', 'crossing', 'schmitt trigger', 'hysteresis', 'onset', 'zero crossing', 'edge~', 'trigger', 'logic'],
  info: {
    overview: 'Turns a changing value into triggers: Rising fires as it goes above Threshold, Falling as it comes back below, and Edge on whichever crossings Direction picks. High says which side it is on now. Hysteresis makes it a Schmitt trigger: once high, it must fall below Threshold − Hysteresis to be low again, so a noisy sensor sitting on the line fires once, not every frame.',
    tips: [
      'Audio Analyzer level → Edge → a flash or a sample: an onset trigger, with Hysteresis against flicker.',
      'Ramp → Edge fires once a cycle at the point you set with Threshold.',
      'A distance or pressure sensor → Edge with Hysteresis gives clean "came close" / "went away" triggers.',
    ],
    pairsWith: ['ramp', 'audio-analyzer', 'counter', 'gate', 'changed'],
  },
}

export default defineNode({ definition })
