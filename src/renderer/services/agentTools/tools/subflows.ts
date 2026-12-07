/**
 * Subflow tools for agents: see the subflows, pack nodes into one, step inside to edit it with the
 * other tools, and unpack a Subflow node again. The same store actions as Ctrl+G, Ctrl+E and
 * Ctrl+Shift+G, each one undo step in the flow it changes.
 */
import { useFlowsStore, type FlowState } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { hostsSubflow } from '@/engine/expandGraph'
import { subflowParamControls } from '@/services/flowDoc'
import { ToolError, type AgentTool, type ToolContext } from '../types'
import { getActiveFlowOrThrow, getNodeOrThrow, nodeType } from '../helpers'

const ID = { type: 'string' as const, maxLength: 64 }
/** Most nodes one call packs into a subflow (the build tool's own limit). */
const MAX_GROUP = 50

function subflowOrThrow(id: string): FlowState {
  const sub = useFlowsStore().getFlowById(id)
  if (!sub?.isSubflow) throw new ToolError(`No subflow "${id}". See latch_list_subflows.`)
  return sub
}

const ports = (list: FlowState['subflowInputs']) => list.map((p) => ({ id: p.id, name: p.name, type: p.type }))

/** Where the agent is: the open flow, and the path of flows it stepped in from. */
function where() {
  const flows = useFlowsStore()
  const flow = flows.activeFlow
  return { flowId: flow?.id, name: flow?.name, insideSubflow: !!flow?.isSubflow, path: flows.editPath.map((id) => flows.getFlowById(id)?.name ?? id) }
}

function frameNodes(ctx: ToolContext, nodeIds: string[]) {
  if (!nodeIds.length) return
  const ui = useUIStore()
  ui.clearSelection()
  ui.selectNodes(nodeIds)
  ctx.env.frame?.(nodeIds)
}

export const subflowTools: AgentTool<never>[] = [
  {
    name: 'latch_list_subflows',
    title: 'List subflows',
    description: 'Lists the subflows in this browser: id, name, inputs and outputs (a Subflow node\'s ports), parameters (its own controls when an input is unwired), node count, and how many Subflow nodes in the open flow use each.',
    tier: 'read',
    untrustedOutput: true,
    inputSchema: { type: 'object', properties: {} },
    execute: () => {
      const flows = useFlowsStore()
      const open = flows.activeFlow
      const uses = (id: string) => open?.nodes.filter((n) => hostsSubflow(n.data?.nodeType) && n.data?.subflowId === id).length ?? 0
      return {
        subflows: flows.subflows.map((s) => ({
          id: s.id,
          name: s.name,
          inputs: ports(s.subflowInputs),
          outputs: ports(s.subflowOutputs),
          parameters: subflowParamControls(s).map((c) => ({ id: c.id, label: c.label, type: c.type, default: c.default })),
          nodeCount: s.nodes.length,
          usedInOpenFlow: uses(s.id),
        })),
        ...where(),
      }
    },
  },
  {
    name: 'latch_group_into_subflow',
    title: 'Pack nodes into a subflow',
    description: 'Replaces nodes in the open flow with one Subflow node running them (like Ctrl+G): wires that crossed the group become its inputs and outputs. One undo step. Reuse it with latch_add_node type "subflow" and control subflowId.',
    tier: 'edit',
    inputSchema: {
      type: 'object',
      properties: { nodeIds: { type: 'array', minItems: 1, maxItems: MAX_GROUP, items: ID }, name: { type: 'string', minLength: 1, maxLength: 80 } },
      required: ['nodeIds', 'name'],
    },
    execute: (input: { nodeIds: string[]; name: string }, ctx) => {
      for (const id of input.nodeIds) getNodeOrThrow(id)
      const name = input.name.trim() || 'New Subflow'
      const flows = useFlowsStore()
      const made = useFlowHistory().withHistory(`Agent: Create subflow "${name}"`, () => flows.createSubflowFromSelection([...new Set(input.nodeIds)], name))
      if (!made) throw new ToolError('Those nodes couldn\'t be packed into a subflow.')
      frameNodes(ctx, [made.instanceNodeId])
      return { subflowId: made.subflow.id, nodeId: made.instanceNodeId, inputs: ports(made.subflow.subflowInputs), outputs: ports(made.subflow.subflowOutputs) }
    },
  },
  {
    name: 'latch_enter_subflow',
    title: 'Step into a subflow',
    description: 'Opens a subflow for editing (like Ctrl+E): the other tools then read and change the nodes inside it, and every Subflow node using it follows. Add ports with subflow-input and subflow-output nodes. latch_leave_subflow steps back out.',
    tier: 'edit',
    touchesGraph: false,
    inputSchema: { type: 'object', properties: { subflowId: ID, nodeId: { ...ID, description: 'Or a Subflow node in the open flow: step into the subflow it runs.' } } },
    execute: (input: { subflowId?: string; nodeId?: string }) => {
      let id = input.subflowId
      if (!id && input.nodeId) {
        const node = getNodeOrThrow(input.nodeId)
        if (!hostsSubflow(nodeType(node))) throw new ToolError(`Node "${input.nodeId}" isn't a Subflow node.`)
        id = typeof node.data?.subflowId === 'string' ? node.data.subflowId : ''
        if (!id) throw new ToolError('That Subflow node has no subflow chosen yet.')
      }
      if (!id) throw new ToolError('Give subflowId or nodeId.')
      const sub = subflowOrThrow(id)
      getActiveFlowOrThrow()
      if (!useFlowsStore().enterSubflow(sub.id)) throw new ToolError('Already inside that subflow.')
      return { ...where(), nodeCount: sub.nodes.length }
    },
  },
  {
    name: 'latch_leave_subflow',
    title: 'Step out of a subflow',
    description: 'Steps back out of the subflow being edited, to the flow it was opened from (or with levels, that many steps up).',
    tier: 'edit',
    touchesGraph: false,
    inputSchema: { type: 'object', properties: { levels: { type: 'integer', minimum: 1, maximum: 20, default: 1 } } },
    execute: (input: { levels?: number }) => {
      const flows = useFlowsStore()
      if (!flows.activeFlow?.isSubflow) throw new ToolError('Not inside a subflow.')
      const path = flows.editPath
      flows.exitSubflow(Math.max(0, path.length - (input.levels ?? 1)))
      return where()
    },
  },
  {
    name: 'latch_unpack_subflow',
    title: 'Unpack a Subflow node',
    description: 'Replaces a Subflow node in the open flow with copies of the nodes inside it, wired as before (like Ctrl+Shift+G). The subflow itself stays. One undo step.',
    tier: 'edit',
    inputSchema: { type: 'object', properties: { nodeId: ID }, required: ['nodeId'] },
    execute: (input: { nodeId: string }, ctx) => {
      const node = getNodeOrThrow(input.nodeId)
      if (nodeType(node) !== 'subflow') throw new ToolError(`Node "${input.nodeId}" isn't a Subflow node (a Replicator can't be unpacked).`)
      const flows = useFlowsStore()
      const nodeIds = useFlowHistory().withHistory('Agent: Unpack subflow', () => flows.unpackSubflowInstance(input.nodeId))
      if (!nodeIds?.length) throw new ToolError('That Subflow node couldn\'t be unpacked (no subflow chosen, or it is empty).')
      frameNodes(ctx, nodeIds)
      return { nodeIds }
    },
  },
]
