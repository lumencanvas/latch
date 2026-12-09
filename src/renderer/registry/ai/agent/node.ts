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
import type { ChatEngine } from '@hackbuild/chat'
import type { ToolTier } from '@/services/agentTools/types'

export interface AgentStep { tool: string; args: string[]; ok: boolean; text: string }

/** A run started by a wire (not the Run button) waits this long after the last run ended. */
export const WIRED_RUN_GAP_MS = 10_000

interface AgentRun {
  controller: { cancel: () => void } | null
  /** Withdraws a question about the goal that is still waiting for the person. */
  abort: AbortController | null
  /** When the last run ended (performance.now()), for WIRED_RUN_GAP_MS. */
  endedAt: number
  busy: boolean
  said: string
  steps: AgentStep[]
  status: string
  /** The run finished since the last frame: Done pulses once. */
  finished: boolean
  /** Which run is current: a Stop or a new run makes an older one's late results ignored. */
  runId: number
}

function stop(st: AgentRun): void {
  st.runId++
  st.controller?.cancel()
  st.controller = null
  st.abort?.abort()
  st.abort = null
  if (st.busy) {
    st.busy = false
    st.status = 'Stopped'
  }
}

const runs = defineNodeState<AgentRun>({ label: 'agent', dispose: stop })

/** An AI Endpoint connection as a chat engine (it already speaks @hackbuild/chat's stream). */
export function endpointEngine(h: AiEndpointHandle): ChatEngine {
  return {
    id: h.model,
    provider: 'ai-endpoint',
    caps: { schema: true, tools: false, systemRole: true, stop: false },
    stream: (messages, opts) => h.stream(messages, opts),
    async complete(messages, opts) {
      const it = h.stream(messages, opts)
      for (;;) {
        const r = await it.next()
        if (r.done) return r.value
      }
    },
    dispose: async () => {},
  }
}

const SOUL = `You are a helper inside LATCH, a visual programming tool where nodes are wired together into a flow.
You work on the flow you are in. Use look first to learn the node ids. Ports are written nodeId:port.
Use find and learn to discover node types and their ports before adding or wiring.
Make small changes, one at a time, and say briefly what you did. When the goal is met, set done.`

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
      { widgets: [{ type: 'readout', bind: 'say', source: 'output', label: 'Says', props: { tail: 160 } }] },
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

async function brainFor(ctx: ExecutionContext): Promise<ChatEngine> {
  if (ctx.controls.get('engine') === 'endpoint') {
    const handle = ctx.connection<AiEndpointHandle>({ controlId: 'endpoint', protocol: 'ai-endpoint' })
    if (!handle) throw new Error(ctx.controls.get('endpoint') ? "The AI Endpoint isn't connected: connect it in Connections" : 'Choose an AI Endpoint connection')
    return endpointEngine(handle)
  }
  const { builtInModel, hasBuiltInModel } = await import('@/services/ai/chatRuns')
  if (!hasBuiltInModel()) throw new Error("Chrome's built-in model isn't available here: choose Your endpoint")
  return builtInModel()
}

async function startRun(ctx: ExecutionContext, st: AgentRun, goal: string, fromWire: boolean): Promise<void> {
  const runId = ++st.runId
  const live = () => st.runId === runId
  st.busy = true
  st.said = ''
  st.steps = []
  const mode = ctx.controls.get('may') === 'ask' ? 'ask' as const : 'read' as const
  const grants = new Set<ToolTier>()
  const abort = new AbortController()
  st.abort = abort
  try {
    if (fromWire) {
      // A goal from a wire is not one the person read on the node (or enabled it for): it may come
      // from a file, a network input or another agent's edit. Show it and ask before every run.
      st.status = 'Waiting for you to allow this goal'
      const { askAgentConsent } = await import('@/services/agentTools')
      if (!live()) return
      const decision = await askAgentConsent({
        tool: 'agent_goal', title: 'Work on a goal that came in on a wire', tier: mode === 'ask' ? 'edit' : 'read',
        args: goal.length > 400 ? `${goal.slice(0, 400)}…` : goal, transport: 'node', owner: ctx.nodeId, scope: 'once', signal: abort.signal,
      })
      if (!live()) return
      if (decision === 'deny') {
        st.status = 'You declined that goal'
        return
      }
    }
    st.status = 'Thinking…'
    const [{ createAgent }, { nodeAgentTools }, { getAgentToolRegistry }, brain] = await Promise.all([
      import('@hackbuild/agent'),
      import('@/services/agent/nodeAgentTools'),
      import('@/services/agentTools'),
      brainFor(ctx),
    ])
    if (!live()) return
    const tools = nodeAgentTools({
      registry: getAgentToolRegistry(),
      mode,
      grants,
      owner: ctx.nodeId,
      onCall: (c) => {
        if (!live()) return
        st.steps = [...st.steps, c]
        st.status = c.ok ? `Used ${c.tool}` : `${c.tool} failed`
      },
    })
    const agent = createAgent({
      tools,
      brain,
      mode: 'model',
      soul: SOUL,
      steps: Math.min(20, Math.max(1, Math.round(ctx.num('calls', 6)))),
      budgetTokens: 1600,
      onSay: (text, final) => {
        if (!live()) return
        if (text) st.said += text
        else if (final && st.said && !st.said.endsWith('\n')) st.said += '\n'
      },
    })
    st.controller = { cancel: () => agent.cancel() }
    const turn = await agent.handle(goal, 'heard')
    if (!live()) return
    const ENDED: Record<string, string> = {
      done: 'Done', aborted: 'Stopped', steps: 'Stopped: it used all its model calls', failures: 'Stopped after repeated failures',
      repeat: 'Stopped: it kept repeating itself', empty: 'It had nothing to do', guard: 'Stopped: the model replied with nothing usable',
    }
    st.status = ENDED[turn.ended] ?? `Ended (${turn.ended})`
  } catch (e) {
    if (live()) st.status = e instanceof Error ? e.message : String(e)
  } finally {
    if (live()) {
      st.busy = false
      st.finished = true
      st.controller = null
      st.abort = null
      st.endedAt = performance.now()
    }
  }
}

const executor = (ctx: ExecutionContext) => {
  const out = new Map<string, unknown>()
  const st = runs.getOrCreate(ctx.nodeId, () => ({ controller: null, abort: null, endedAt: -Infinity, busy: false, said: '', steps: [], status: 'Press Run', finished: false, runId: 0 }))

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
    if (st.busy) st.status = 'Already working: Stop it first'
    else if (!goal) st.status = 'Write a Goal first'
    else if (!pressed && performance.now() - st.endedAt < WIRED_RUN_GAP_MS) st.status = 'Waiting: a wired Run starts at most 10 s after the last run ended'
    else void startRun(ctx, st, goal, !!wiredGoal && wiredGoal !== typed)
  }

  out.set('say', st.said.trim())
  out.set('done', st.finished)
  st.finished = false
  out.set('busy', st.busy)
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
