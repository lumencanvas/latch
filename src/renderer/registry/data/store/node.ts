import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'store',
  name: 'Store',
  version: '1.0.0',
  category: 'data',
  description: 'Remembers a value under a name, even after the page is reloaded.',
  icon: 'database',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'any', label: 'Value', description: 'What to remember' },
    { id: 'set', type: 'trigger', label: 'Set', description: 'Remember Value now; unwired, Value is remembered whenever it changes' },
    { id: 'get', type: 'trigger', label: 'Read Again', description: 'Read the value from storage again (another window may have changed it)' },
    { id: 'clear', type: 'trigger', label: 'Clear', description: 'Forget the value' },
    { id: 'key', type: 'string', label: 'Name' },
  ],
  outputs: [
    { id: 'value', type: 'any', label: 'Value', description: 'The remembered value' },
    { id: 'exists', type: 'boolean', label: 'Has Value' },
    { id: 'ready', type: 'boolean', label: 'Ready', description: 'True once the remembered value has been read: before that, Has value is false even if one is saved' },
    { id: 'changed', type: 'trigger', label: 'Changed', description: 'Fires when the remembered value changes (from any Store with this name)' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'key', type: 'text', label: 'Name', default: 'my-value', description: 'Store nodes with the same name share a value' },
    { id: 'scope', type: 'select', label: 'Shared by', default: 'flow', props: { options: [{ value: 'flow', label: 'This flow' }, { value: 'all', label: 'All flows' }] } },
  ],
  tags: ['store', 'save', 'remember', 'persist', 'variable', 'storage', 'localstorage', 'database', 'global', 'state', 'high score'],
  info: {
    overview:
      'Remembers a value under a name and keeps it when the page is reloaded or the app restarts: a high score, a calibration, the last scene. Store nodes with the same name share one value, in this flow or across all flows. Wire Set to choose when to remember Value; with Set unwired it remembers Value each time it changes. Values stay on this computer, in this browser: they are not saved in the flow file, and a flow played natively or exported starts with none and keeps its own. Wait for Ready before deciding a value is missing. Anything kept under "All flows" can be read by any flow you open, including ones imported from a file, so don\'t keep secrets there.',
    tips: [
      'A high score: Max of the score and this Value, into Value, with Set fired at game over.',
      'A button into Set remembers a calibration (a sensor\'s resting value) for next time.',
      'Two Stores with the same name pass a value between parts of a flow, or between flows with "All flows".',
      'Clear starts a remembered value over.',
    ],
    pairsWith: ['counter', 'latch', 'object-merge', 'json-stringify'],
  },
}

export default defineNode({ definition })
