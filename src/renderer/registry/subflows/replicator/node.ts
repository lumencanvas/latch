import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { MAX_COPIES } from '@/engine/expandGraph'

/**
 * Replicator (parity plan 8.1; TouchDesigner's Replicator COMP, Pd's `clone`): runs one of your
 * subflows many times at once, each copy with its own state. `engine/expandGraph.ts` makes the
 * copies; this node stays in the graph to gather them: each output is a list of what every copy
 * gave, in copy order. Its ports follow the subflow's Subflow Inputs and Outputs (flows store,
 * `syncSubflowInstances`), outputs as lists.
 */
const definition: NodeDefinition = {
  id: 'replicator',
  name: 'Replicator',
  version: '1.0.0',
  category: 'subflows',
  description: 'Runs a subflow many times at once: a row of lights, a field of shapes, a choir of voices.',
  icon: 'copy',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [],
  controls: [
    {
      id: 'subflowId', type: 'select', label: 'Subflow', default: '',
      description: 'The subflow every copy runs',
      props: { optionsFrom: 'subflows' },
    },
    // Copies and Split lists change the graph's shape: set here, not by a knob, a motion or a scene.
    { id: 'count', type: 'number', label: 'Copies', default: 4, bindable: false, description: `How many copies run (up to ${MAX_COPIES})`, props: { min: 1, max: MAX_COPIES, step: 1 } },
    {
      id: 'spread', type: 'toggle', label: 'Split lists', default: true, bindable: false,
      description: 'A list wired into a port gives each copy one item (round again if there are more copies); off, every copy gets the whole list',
    },
  ],
  tags: ['replicator', 'clone', 'copies', 'instances', 'repeat', 'array', 'many', 'multiply', 'subflow', 'generative', 'pd clone', 'touchdesigner replicator'],
  info: {
    overview:
      'Runs one of your subflows many times at once, each copy separately, with its own state: eight LFOs at different speeds, a row of lights, a field of shapes, a choir of voices. Inside the subflow, a Copy Index node says which copy it is (0, 1, 2 …) and Fraction (0 to 1 across the copies), so each one can be a little different. Wire a value into a port and every copy gets it; wire a list in and each copy takes its own item. Each output is a list of what every copy gave, ready for a Scene 3D, a Pack or anything that takes lists.',
    tips: [
      'Make the subflow first (select nodes, Ctrl+G), add a Copy Index inside, then pick it here.',
      'Copy Index → Math → a position or a colour: the copies spread out on their own.',
      'Wire Objects outputs straight into Scene 3D: it takes the whole list.',
      'Double-click the node to edit the subflow; every copy follows.',
    ],
    pairsWith: ['copy-index', 'subflow', 'subflow-input', 'subflow-output', 'scene-3d'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const why = ctx.controls.get('_expandError')
  if (typeof why === 'string' && why) return new Map<string, unknown>([['_error', why]])
  const count = Number(ctx.controls.get('_copies')) || 0
  const ports = (ctx.controls.get('_dynamicOutputs') as Array<{ id: string }> | undefined) ?? []
  const out = new Map<string, unknown>()
  for (const { id } of ports) {
    const list: unknown[] = []
    for (let k = 0; k < count; k++) list.push(ctx.inputs.get(`${id}#${k}`))
    out.set(id, list)
  }
  return out
}

export default defineNode({ definition, executor })
