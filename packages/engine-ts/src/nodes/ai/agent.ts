import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { takePress } from '@/engine/nodePresses'
import { CODE_DISABLED_KEY } from '@/services/security/flowTrust'
import type { AiEndpointHandle } from '@/services/connections/ConnectionHandle'
import { startAgentRun, type AgentBrain, type AgentNews, type AgentStep } from '@/services/agent/agentRun'
import declaration from '@/registry/ai/agent/node'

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

export default defineNode({ ...declaration, executor })
