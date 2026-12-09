/**
 * The tools an Agent node's model may call (roadmap 7.8). @hackbuild/agent plans steps of one to
 * three string arguments, which suits small models; each tool here maps them onto one of LATCH's
 * own agent tools and runs it through the agent tool registry, so tiers, consent prompts, undo,
 * the change glow and the activity log are the same as for an agent outside the page.
 *
 * Deliberately left out: switching, creating or closing flows (the running flow would be swapped
 * out under the node), Play/Stop, importing JSON, reading the output image or connections.
 */
import { ToolError, type Tool, type ToolContext } from '@hackbuild/agent'
import type { AgentToolRegistry } from '@/services/agentTools/registry'
import type { AgentMode, ToolResult, ToolTier } from '@/services/agentTools/types'

/** What one result may put in front of a small model. */
export const RESULT_CHARS = 1500

interface Wrapped {
  tool: Omit<Tool, 'run'>
  tier: 'read' | 'edit'
  latch: string
  input: (args: string[]) => Record<string, unknown>
}

const str = (description: string) => ({ type: 'string' as const, description })

/** A value as typed by the model: JSON when it parses (numbers, booleans, arrays), else the text. */
export function parseValue(v: string): unknown {
  const t = v.trim()
  if (t === '') return ''
  try { return JSON.parse(t) } catch { return v }
}

const WRAPPED: Wrapped[] = [
  {
    tier: 'read', latch: 'latch_get_flow',
    tool: { name: 'look', description: 'see the nodes and wires in this flow, with each node id', parameters: { type: 'object', properties: {} } },
    input: () => ({ includeControls: false }),
  },
  {
    tier: 'read', latch: 'latch_get_node',
    tool: { name: 'inspect', description: "see one node's controls and ports", parameters: { type: 'object', properties: { node: str('node id') }, required: ['node'] } },
    input: ([node]) => ({ nodeId: node }),
  },
  {
    tier: 'read', latch: 'latch_read_node_outputs',
    tool: { name: 'read', description: "read a node's current output values", parameters: { type: 'object', properties: { node: str('node id') }, required: ['node'] } },
    input: ([node]) => ({ nodeIds: [node] }),
  },
  {
    tier: 'read', latch: 'latch_search_node_types',
    tool: { name: 'find', description: 'search the node types that exist, by words', parameters: { type: 'object', properties: { words: str('what to look for, e.g. "reverb"') }, required: ['words'] } },
    input: ([words]) => ({ query: words, limit: 8 }),
  },
  {
    tier: 'read', latch: 'latch_get_node_type',
    tool: { name: 'learn', description: "see a node type's ports and controls before adding it", parameters: { type: 'object', properties: { type: str('node type id') }, required: ['type'] } },
    input: ([type]) => ({ type }),
  },
  {
    tier: 'read', latch: 'latch_validate_flow',
    tool: { name: 'check', description: 'check the flow for broken or missing wires', parameters: { type: 'object', properties: {} } },
    input: () => ({}),
  },
  {
    tier: 'edit', latch: 'latch_add_node',
    tool: { name: 'add', description: 'add a node of a type; the result gives its id', parameters: { type: 'object', properties: { type: str('node type id'), label: str('a name for it (optional)') }, required: ['type'] } },
    input: ([type, label]) => ({ type, ...(label ? { label } : {}) }),
  },
  {
    tier: 'edit', latch: 'latch_connect',
    tool: { name: 'wire', description: 'wire an output to an input', parameters: { type: 'object', properties: { from: str('nodeId:outputPort'), to: str('nodeId:inputPort') }, required: ['from', 'to'] } },
    input: ([from, to]) => ({ from, to }),
  },
  {
    tier: 'edit', latch: 'latch_disconnect',
    tool: { name: 'unwire', description: 'remove the wire between an output and an input', parameters: { type: 'object', properties: { from: str('nodeId:outputPort'), to: str('nodeId:inputPort') }, required: ['from', 'to'] } },
    input: ([from, to]) => ({ from, to }),
  },
  {
    tier: 'edit', latch: 'latch_set_controls',
    tool: { name: 'set', description: "set one of a node's controls", parameters: { type: 'object', properties: { node: str('node id'), control: str('control id'), value: str('the new value') }, required: ['node', 'control', 'value'] } },
    input: ([node, control, value]) => ({ nodeId: node, values: { [control]: parseValue(value) } }),
  },
  {
    tier: 'edit', latch: 'latch_remove_nodes',
    tool: { name: 'remove', description: 'delete a node and its wires', parameters: { type: 'object', properties: { node: str('node id') }, required: ['node'] } },
    input: ([node]) => ({ nodeIds: [node] }),
  },
  {
    tier: 'edit', latch: 'latch_undo',
    tool: { name: 'undo', description: 'undo the last change', parameters: { type: 'object', properties: {} } },
    input: () => ({}),
  },
]

export function resultText(r: ToolResult): string {
  const text = r.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n').trim()
  return text.length > RESULT_CHARS ? `${text.slice(0, RESULT_CHARS)}… (cut)` : text
}

export interface NodeAgentToolOptions {
  registry: Pick<AgentToolRegistry, 'invoke'>
  /** 'read': look only; 'ask': may change the flow, asking the person first. */
  mode: Extract<AgentMode, 'read' | 'ask'>
  /** Filled when the person answers "Allow for this run". */
  grants: Set<ToolTier>
  /** The Agent node's id. */
  owner: string
  /** Called after each step, for the node's log. */
  onCall?: (call: { tool: string; args: string[]; ok: boolean; text: string }) => void
}

/** The tools for one run, in agent form. Edit tools are left out entirely when it may only look. */
export function nodeAgentTools(o: NodeAgentToolOptions): Tool[] {
  return WRAPPED.filter((w) => o.mode === 'ask' || w.tier === 'read').map((w) => ({
    ...w.tool,
    run: async (args: string[], ctx: ToolContext) => {
      const result = await o.registry.invoke(w.latch, w.input(args), {
        transport: 'node', mode: o.mode, grants: o.grants, owner: o.owner, signal: ctx.signal,
      })
      const text = resultText(result)
      o.onCall?.({ tool: w.tool.name, args, ok: !result.isError, text })
      if (result.isError) throw new ToolError(text)
      return text
    },
  }))
}

export const NODE_AGENT_TOOL_NAMES = WRAPPED.map((w) => w.tool.name)
