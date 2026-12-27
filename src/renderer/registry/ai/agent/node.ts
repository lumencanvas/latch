/**
 * Agent (roadmap 7.8; DEFERRED_WORK_2026-12.md): a small agent loop (@hackbuild/agent) that works
 * on the flow it sits in, toward a goal you write: it looks at the nodes, and when allowed, adds,
 * wires and sets them.
 *
 * A flow that edits itself is an attack path (an imported file could carry an agent with a hostile
 * goal), so:
 * - it is a code node for trust (`CODE_NODE_TYPES`): an imported one stays off until a person
 *   enables it, and an agent writing a goal into one switches it off again;
 * - its tools go through the agent tool registry with the node's own mode: looking is free, every
 *   change asks the person (once, or for the rest of the run), and there is no tool that plays,
 *   imports, switches flows, or reads the screen or connections (`services/agent/nodeAgentTools`);
 * - every change is its own undo step and glows on the canvas, as for any agent.
 */
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { press, takePress } from '@/engine/nodePresses'
import { CODE_DISABLED_KEY } from '@/services/security/flowTrust'
import { ENDPOINT_CONTROL } from '@/registry/ai/llm/node'
import type { AiEndpointHandle } from '@/services/connections/ConnectionHandle'
import { startAgentRun, type AgentBrain, type AgentNews, type AgentStep } from '@/services/agent/agentRun'

/** A run started by a wire (not the Run button) waits this long after the last run ended. */
export const WIRED_RUN_GAP_MS = 10_000

interface AgentState {
  /** Stops the run under way, withdrawing a question that is still waiting for the person. */
  stop: (() => void) | null
  /** When the last run ended (performance.now()), for WIRED_RUN_GAP_MS. */
  endedAt: number
  said: string
  steps: AgentStep[]
  status: string
  /** The run finished since the last frame: Done pulses once. */
  finished: boolean
}

function stop(st: AgentState): void {
  if (!st.stop) return
  st.stop()
  st.stop = null
  st.status = 'Stopped'
}

const runs = defineNodeState<AgentState>({ label: 'agent', dispose: stop })

function take(st: AgentState, news: AgentNews): void {
  if ('status' in news) st.status = news.status
  else if ('said' in news) st.said = news.said
  else if ('step' in news) st.steps = [...st.steps, news.step]
  else {
    st.stop = null
    st.status = news.ended
    st.endedAt = news.at
    st.finished = true
  }
}

const definition: NodeDefinition = {
  id: 'agent',
  name: 'Agent',
  version: '1.0.0',
  category: 'ai',
  description: 'A small AI agent that works on this flow toward a goal you write: it looks at the nodes, and if you let it, adds, wires and sets them, asking you before each change',
  icon: 'bot',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'goal', type: 'string', label: 'Goal', description: 'What to do, instead of the Goal written on the node. You are asked to allow each one before it runs.' },
    { id: 'run', type: 'trigger', label: 'Run', description: 'Starts working on the goal (ignored while it is already working).' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: 'Stops it; a question waiting for you is withdrawn.' },
  ],
  outputs: [
    { id: 'say', type: 'string', label: 'Says', description: 'What it said about its work.' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Pulses when a run ends, however it ended.' },
    { id: 'busy', type: 'boolean', label: 'Working' },
    { id: 'steps', type: 'data', label: 'Steps', description: 'Each tool it used this run: tool, args, ok, and what it got back.' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'goal', type: 'text', label: 'Goal', default: 'Look at this flow and tell me what it does.', props: { multiline: true, wrap: true, rows: 3 } },
    {
      id: 'may', type: 'select', label: 'Allowed To', default: 'read',
      props: { options: [{ label: 'Only look', value: 'read' }, { label: 'Change the flow, asking me first', value: 'ask' }] },
      description: 'Only look: it reads the flow and answers. Change the flow: it can add, wire, set and remove nodes, and asks you before each change (or once for the rest of the run).',
    },
    {
      id: 'engine', type: 'select', label: 'Engine', default: 'chrome',
      props: { options: [{ value: 'chrome', label: "Chrome's built-in" }, { value: 'endpoint', label: 'Your endpoint' }] },
      description: "Chrome's built-in model needs no download from LATCH. Your endpoint is a server you choose (Ollama, llama-server, LM Studio or a hosted API); bigger models plan much better.",
    },
    ENDPOINT_CONTROL,
    { id: 'calls', type: 'number', label: 'Most Model Calls', default: 6, props: { min: 1, max: 20, step: 1 }, description: 'It stops after this many replies from the model in one run.' },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'text', bind: 'goal', label: 'Goal' }] },
      { widgets: [{ type: 'select', bind: 'may', label: 'Allowed To' }] },
      { widgets: [{ type: 'select', bind: 'engine', label: 'Engine' }] },
      { widgets: [{ type: 'connection', bind: 'endpoint', label: 'Endpoint' }], when: { engine: 'endpoint' } },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'calls', label: 'Most Model Calls' }] },
      { inline: true, widgets: [{ type: 'button', bind: 'run', label: 'Run' }, { type: 'button', bind: 'stop', label: 'Stop' }] },
      { widgets: [{ type: 'readout', bind: 'say', source: 'output', label: 'Says', props: { tail: 110 } }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['agent', 'ai', 'llm', 'assistant', 'automate', 'build', 'tools', 'self-modifying'],
  info: {
    overview:
      "Give it a goal in plain words and press Run: it looks at the flow it is in and works toward the goal with LATCH's own agent tools. With Allowed To set to Only look, it reads the flow and answers (what does this flow do, why is nothing coming out). With Change the flow, it can add, wire, set and remove nodes, and asks you before each change; every change is its own undo step and glows on the canvas. It never plays or stops the flow, imports files, switches flows or reads your screen or saved connections. Runs on Chrome's built-in model or your own endpoint; small models manage small, concrete goals.",
    tips: [
      'Be concrete: "add an LFO and wire it into the Gain of the Oscillator" works better than "make it nicer".',
      'Wire a Textbox into Goal to give it new goals while the flow plays: it shows you each goal that comes in on a wire and asks before working on it. A wired Run starts at most 10 s after the last run ended; the Run button always works.',
      'A flow opened from a file keeps its Agent switched off until you enable it, like a code node.',
    ],
    pairsWith: ['textbox', 'trigger', 'monitor', 'llm'],
  },
}

function brainOf(ctx: ExecutionContext): AgentBrain {
  if (ctx.controls.get('engine') !== 'endpoint') return 'chrome'
  const handle = ctx.connection<AiEndpointHandle>({ controlId: 'endpoint', protocol: 'ai-endpoint' })
  if (handle) return { endpoint: ctx.str('endpoint'), handle }
  return { missing: ctx.controls.get('endpoint') ? "The AI Endpoint isn't connected: connect it in Connections" : 'Choose an AI Endpoint connection' }
}

const executor = (ctx: ExecutionContext) => {
  const out = new Map<string, unknown>()
  const st = runs.getOrCreate(ctx.nodeId, () => ({ stop: null, endedAt: -Infinity, said: '', steps: [], status: 'Press Run', finished: false }))

  if (ctx.controls.has(CODE_DISABLED_KEY)) {
    // Imported from a file (or given a goal by another agent): never run until a person enables it.
    stop(st)
    out.set('say', '')
    out.set('done', false)
    out.set('busy', false)
    out.set('steps', [])
    out.set('status', 'Switched off: this Agent came from a file or from another agent. Read its Goal, and edit it to switch it on')
    return out
  }

  if (ctx.trig('stop')) stop(st)
  // The button is the person's own act; a wire into Run (a loop from Done, a metronome) is not.
  const pressed = takePress(ctx.nodeId, 'run')
  const wired = ctx.trig('run')
  if (pressed || wired) {
    const input = ctx.inputs.get('goal')
    const wiredGoal = typeof input === 'string' ? input.trim() : ''
    const typed = String(ctx.controls.get('goal') ?? '').trim()
    const goal = wiredGoal || typed
    if (st.stop) st.status = 'Already working: Stop it first'
    else if (!goal) st.status = 'Write a Goal first'
    else if (!pressed && performance.now() - st.endedAt < WIRED_RUN_GAP_MS) st.status = 'Waiting: a wired Run starts at most 10 s after the last run ended'
    else {
      const confirm = !!wiredGoal && wiredGoal !== typed
      st.said = ''
      st.steps = []
      st.status = confirm ? 'Waiting for you to allow this goal' : 'Thinking…'
      st.stop = startAgentRun(
        { owner: ctx.nodeId, goal, confirm, mayEdit: ctx.controls.get('may') === 'ask', calls: Math.min(20, Math.max(1, Math.round(ctx.num('calls', 6)))), brain: brainOf(ctx) },
        (news) => take(st, news),
      )
    }
  }

  out.set('say', st.said.trim())
  out.set('done', st.finished)
  st.finished = false
  out.set('busy', st.stop !== null)
  out.set('steps', st.steps)
  out.set('status', st.status)
  return out
}

export default defineNode({
  definition,
  executor,
  actions: {
    run: (nodeId) => press(nodeId, 'run'),
    stop: (nodeId) => press(nodeId, 'stop'),
  },
})
