import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'

/**
 * A subflow instance (SUBFLOW_REBUILD_SPEC §4). Its ports are the subflow's Subflow Inputs and
 * Outputs, kept in `_dynamicInputs` / `_dynamicOutputs` by the flows store
 * (`syncSubflowInstances`). It never runs as itself: before the engine sorts the graph,
 * `engine/expandGraph.ts` replaces it with the subflow's nodes. If it can't (no subflow chosen, the
 * subflow is gone, or it contains itself), it stays and this executor says why on the node.
 */
const definition: NodeDefinition = {
  id: 'subflow',
  name: 'Subflow',
  version: '1.0.0',
  category: 'subflows',
  description: 'Runs one of your subflows as a single node: its Subflow Inputs and Outputs become this node\'s ports.',
  icon: 'layers',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [],
  controls: [
    {
      id: 'subflowId', type: 'select', label: 'Subflow', default: '',
      description: 'Which subflow this node runs. Each node runs its own copy, with its own state.',
      props: { optionsFrom: 'subflows' },
    },
  ],
  tags: ['subflow', 'group', 'macro', 'reuse', 'module', 'abstraction', 'patcher', 'subpatch', 'bpatcher', 'encapsulate', 'component'],
  info: {
    overview: 'A subflow is part of a flow packed into one reusable node. Select some nodes and press Ctrl+G (Cmd+G on a Mac) to make one: the wires that crossed the selection become its ports. Open it with Ctrl+E to change what is inside; every Subflow node using it follows. Drop more Subflow nodes and pick the same subflow to reuse it: each runs separately, with its own state (two LFOs inside run independently).',
    tips: [
      'Add ports inside the subflow with Subflow Input and Subflow Output nodes; give them names and types.',
      'A Subflow Input left unwired gives its Default, or nothing, so the node it feeds keeps its own setting.',
      'Ctrl+Shift+G unpacks a Subflow node back into its nodes.',
      'Errors inside a subflow show on the Subflow node, with the name of the node that failed.',
    ],
    pairsWith: ['subflow-input', 'subflow-output'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const why = ctx.controls.get('_expandError')
  return new Map<string, unknown>([['_error', typeof why === 'string' && why ? why : 'This subflow could not run']])
}

export default defineNode({ definition, executor })
