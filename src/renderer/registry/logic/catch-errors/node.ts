import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'catch-errors',
  name: 'Catch Errors',
  version: '1.0.0',
  category: 'logic',
  description: 'Fires when a node in the flow reports an error, with the message and which node.',
  icon: 'shield-alert',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [
    { id: 'message', type: 'string', label: 'Message', description: 'The latest error' },
    { id: 'node', type: 'string', label: 'Node', description: 'The name of the node it came from' },
    { id: 'nodeId', type: 'string', label: 'Node ID' },
    { id: 'trigger', type: 'trigger', label: 'Caught', description: 'Fires when an error appears or changes' },
    { id: 'cleared', type: 'trigger', label: 'Cleared', description: 'Fires when a watched node\'s error goes away' },
    { id: 'active', type: 'number', label: 'Errors Now', description: 'How many watched nodes have an error right now' },
  ],
  controls: [
    { id: 'nodes', type: 'text', label: 'Watch', default: '', description: 'Node names, types or IDs, separated by commas (empty: every node)', props: { placeholder: 'all nodes' } },
  ],
  tags: ['error', 'catch', 'exception', 'fail', 'alert', 'watchdog', 'monitor', 'status', 'try'],
  info: {
    overview:
      'Watches the flow for errors and tells you about them: Caught fires when a node\'s error appears or changes (once, not every frame), with the Message and the Node it came from; Cleared fires when it goes away; Errors now counts how many watched nodes are failing. Leave Watch empty for every node, or list node names, types or IDs.',
    tips: [
      'Message into a Text node or a notification shows problems on an installation\'s screen.',
      'Caught into an HTTP Request or MQTT reports a failing show to you remotely.',
      'Watch "Webcam" to switch to a fallback scene when the camera drops out.',
    ],
    pairsWith: ['http-request', 'mqtt', 'switch', 'monitor'],
  },
}

export default defineNode({ definition })
