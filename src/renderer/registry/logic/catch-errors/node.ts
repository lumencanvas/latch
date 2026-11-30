import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { currentNodeErrors, errorEventsSince, errorRunStartSeq } from '@/engine/errorEvents'
import { errorFilter } from './logic'

interface CatchState {
  seq: number
  message: string
  node: string
  nodeId: string
}

/** Per node: the last error event it read and what it shows. */
export const catchState = defineNodeState<CatchState>({ label: 'catch-errors' })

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
    { id: 'active', type: 'number', label: 'Errors now', description: 'How many watched nodes have an error right now' },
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

const executor = (ctx: ExecutionContext) => {
  const s = catchState.getOrCreate(ctx.nodeId, () => {
    // From the start of this run: an error raised in the first frame, before this node ran, counts.
    return { seq: errorRunStartSeq(), message: '', node: '', nodeId: '' }
  })
  const watch = errorFilter(ctx.str('nodes', ''))
  let caught = false
  let cleared = false
  for (const e of errorEventsSince(s.seq)) {
    s.seq = e.seq
    if (e.nodeId === ctx.nodeId || !watch(e)) continue
    if (e.message === null) cleared = true
    else {
      s.message = e.message
      s.node = e.node
      s.nodeId = e.nodeId
      caught = true
    }
  }
  // Counted from the live errors, so ones present before this node started count too.
  let active = 0
  for (const [nodeId, e] of currentNodeErrors()) if (nodeId !== ctx.nodeId && watch({ nodeId, node: e.node, type: e.type })) active++
  return new Map<string, unknown>([
    ['message', s.message],
    ['node', s.node],
    ['nodeId', s.nodeId],
    ['trigger', caught ? TRIGGER : 0],
    ['cleared', cleared ? TRIGGER : 0],
    ['active', active],
  ])
}

export default defineNode({ definition, executor })
