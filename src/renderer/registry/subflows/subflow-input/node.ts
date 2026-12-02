import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { subflowDefault } from '@/utils/subflowDefault'

const definition: NodeDefinition = {
  id: 'subflow-input',
  name: 'Subflow Input',
  version: '1.0.0',
  category: 'subflows',
  description: 'Input port for a subflow',
  icon: 'log-in',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [
    { id: 'value', type: 'any', label: 'Value' },
  ],
  controls: [
    { id: 'portName', type: 'text', label: 'Port Name', default: 'input' },
    { id: 'portType', type: 'select', label: 'Type', default: 'any', props: { options: ['any', 'number', 'string', 'boolean', 'trigger', 'audio', 'texture', 'data'] } },
    { id: 'defaultValue', type: 'text', label: 'Default', default: '' },
  ],
  info: {
    overview: 'Defines an input port on a subflow. When a subflow is used as a node inside another flow, each Subflow Input becomes a visible input on that node. Set the port name and type so the parent flow knows what to connect.',
    tips: [
      'The port name must be unique within the subflow or the inputs will collide.',
      'Setting a default value lets the subflow work even when the parent leaves the input disconnected.',
      'Change the port type from "any" to a specific type to enforce connection compatibility.',
    ],
    pairsWith: ['subflow-output', 'function', 'expression', 'router'],
  },
}

export { subflowDefault }

/**
 * Pass-through (subflow runtime): when the subflow runs inside an instance, the wire into the
 * instance's port arrives here as `value` (engine/expandGraph.ts). Unwired, it gives the instance's
 * own value for the port (Subflow node parameters), else the Default, or nothing, so the node it
 * feeds keeps its own setting.
 */
export function subflowInputExecutor(ctx: ExecutionContext): Map<string, unknown> {
  let wired = ctx.inputs.get('value')
  // A copy of a Replicator with Split lists on: its own item of a wired list (expandGraph.ts).
  const k = ctx.controls.get('_spreadIndex')
  // A port typed array wants the whole list (points, a palette): never split.
  if (typeof k === 'number' && Array.isArray(wired) && ctx.str('portType', 'any') !== 'array') wired = wired.length ? wired[k % wired.length] : undefined
  // Unwired: this instance's own value for the port (set on the Subflow node), else the Default.
  const own = ctx.controls.get('_instanceValue')
  const value = wired !== undefined ? wired : own !== undefined ? own : subflowDefault(ctx.controls.get('defaultValue'), ctx.str('portType', 'any'))
  return value === undefined ? new Map() : new Map([['value', value]])
}

export default defineNode({ definition, executor: subflowInputExecutor })
