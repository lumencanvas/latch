import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'batch',
  name: 'Batch',
  version: '1.0.0',
  category: 'data',
  description: 'Groups a stream of items into lists of N, or whatever arrived every so many milliseconds.',
  icon: 'layers',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'item', type: 'any', label: 'Item' },
    { id: 'add', type: 'trigger', label: 'Add', description: 'When wired, each trigger adds the current Item; unwired, each change of Item is added' },
    { id: 'flush', type: 'trigger', label: 'Send Now', description: 'Send what is pending as a batch' },
  ],
  outputs: [
    { id: 'batch', type: 'array', label: 'Batch', description: 'The latest batch (held until the next)' },
    { id: 'done', type: 'trigger', label: 'Sent', description: 'Fires with each batch' },
    { id: 'pending', type: 'number', label: 'Pending', description: 'Items waiting for the next batch' },
  ],
  controls: [
    { id: 'size', type: 'number', label: 'Items per Batch', default: 10, description: '0: no size limit (use the time limit or Send now)', props: { min: 0, step: 1 } },
    { id: 'interval', type: 'number', label: 'Every (ms)', default: 0, description: 'Also send whatever has arrived this often (0 = off)', props: { min: 0, step: 10 } },
    { id: 'overlap', type: 'number', label: 'Overlap', default: 0, description: 'Items each batch repeats from the one before: a sliding window', props: { min: 0, step: 1 } },
  ],
  tags: ['batch', 'chunk', 'group', 'buffer', 'window', 'sliding window', 'rate', 'throttle', 'collect', 'array'],
  info: {
    overview:
      'Collects a stream into lists and sends them as it goes: every Items per batch items, and/or every so many milliseconds (whatever has arrived by then). Overlap repeats the last few items in the next batch, for a sliding window over sensor readings or recent notes. Send now forces a batch out.',
    tips: [
      'Sensor readings with Items per batch 30 and Overlap 29 give a 30-reading window every reading, for averages and gestures.',
      'Every (ms) 1000 sends a second\'s worth of events at a time, to an HTTP request or MQTT.',
      'Wire Split\'s New item into Add to batch a long list into chunks.',
    ],
    pairsWith: ['split', 'join', 'http-request', 'mqtt', 'array-length'],
  },
}

export default defineNode({ definition })
