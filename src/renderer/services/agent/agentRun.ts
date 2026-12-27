/**
 * One run of an Agent node (registry/ai/agent): its goal worked on by a model with LATCH's own tools
 * (`nodeAgentTools`), the person asked first where the node says so. The node says what it was asked and
 * shows the news; what it may do is decided here and in the tool registry, whichever language the node
 * runs in.
 */
import type { ChatEngine } from '@hackbuild/chat'
import type { ToolTier } from '@/services/agentTools/types'
import type { AiEndpointHandle } from '@/services/connections/ConnectionHandle'

export interface AgentStep { tool: string; args: string[]; ok: boolean; text: string }

/** What the agent thinks with: Chrome's built-in model, an AI Endpoint, or why there is none. */
export type AgentBrain = 'chrome' | { endpoint: string; handle: AiEndpointHandle } | { missing: string }

export interface AgentAsk {
  /** The Agent node's id: whose questions these are. */
  owner: string
  goal: string
  /** The goal came in on a wire: it's shown to the person, who allows it or not, before anything reads it. */
  confirm: boolean
  /** It may change the flow, asking before each change. Else it only looks. */
  mayEdit: boolean
  /** Model calls, at most. */
  calls: number
  brain: AgentBrain
}

export type AgentNews =
  | { status: string }
  /** All it has said so far. */
  | { said: string }
  | { step: AgentStep }
  /** The run is over, and how it ended; `at`: `performance.now()`. Always the last. */
  | { ended: string; at: number }

const SOUL = `You are a helper inside LATCH, a visual programming tool where nodes are wired together into a flow.
You work on the flow you are in. Use look first to learn the node ids. Ports are written nodeId:port.
Use find and learn to discover node types and their ports before adding or wiring.
Make small changes, one at a time, and say briefly what you did. When the goal is met, set done.`

const ENDED: Record<string, string> = {
  done: 'Done', aborted: 'Stopped', steps: 'Stopped: it used all its model calls', failures: 'Stopped after repeated failures',
  repeat: 'Stopped: it kept repeating itself', empty: 'It had nothing to do', guard: 'Stopped: the model replied with nothing usable',
}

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

async function engineFor(brain: AgentBrain): Promise<ChatEngine> {
  if (brain !== 'chrome') {
    if ('missing' in brain) throw new Error(brain.missing)
    return endpointEngine(brain.handle)
  }
  const { builtInModel, hasBuiltInModel } = await import('@/services/ai/chatRuns')
  if (!hasBuiltInModel()) throw new Error("Chrome's built-in model isn't available here: choose Your endpoint")
  return builtInModel()
}

/** Starts a run. What comes of it goes to `report`, until its end or until the function returned here stops it. */
export function startAgentRun(ask: AgentAsk, report: (news: AgentNews) => void): () => void {
  const abort = new AbortController()
  let cancel: (() => void) | null = null
  const live = () => !abort.signal.aborted
  const tell = (news: AgentNews): void => {
    if (live()) report(news)
  }

  /** The run, and how it ended (null: stopped). */
  async function work(): Promise<string | null> {
    if (ask.confirm) {
      // A goal from a wire is not one the person read on the node (or enabled it for): it may come
      // from a file, a network input or another agent's edit. Show it and ask before every run.
      const { askAgentConsent } = await import('@/services/agentTools')
      if (!live()) return null
      const decision = await askAgentConsent({
        tool: 'agent_goal', title: 'Work on a goal that came in on a wire', tier: ask.mayEdit ? 'edit' : 'read',
        args: ask.goal.length > 400 ? `${ask.goal.slice(0, 400)}…` : ask.goal, transport: 'node', owner: ask.owner, scope: 'once', signal: abort.signal,
      })
      if (!live()) return null
      if (decision === 'deny') return 'You declined that goal'
      tell({ status: 'Thinking…' })
    }
    const [{ createAgent }, { nodeAgentTools }, { getAgentToolRegistry }, brain] = await Promise.all([
      import('@hackbuild/agent'),
      import('./nodeAgentTools'),
      import('@/services/agentTools'),
      engineFor(ask.brain),
    ])
    if (!live()) return null
    let said = ''
    const agent = createAgent({
      tools: nodeAgentTools({
        registry: getAgentToolRegistry(),
        mode: ask.mayEdit ? 'ask' : 'read',
        grants: new Set<ToolTier>(),
        owner: ask.owner,
        onCall: (step) => {
          tell({ step })
          tell({ status: step.ok ? `Used ${step.tool}` : `${step.tool} failed` })
        },
      }),
      brain,
      mode: 'model',
      soul: SOUL,
      steps: ask.calls,
      budgetTokens: 1600,
      onSay: (text, final) => {
        if (text) said += text
        else if (final && said && !said.endsWith('\n')) said += '\n'
        else return
        tell({ said })
      },
    })
    cancel = () => agent.cancel()
    const { ended } = await agent.handle(ask.goal, 'heard')
    return ENDED[ended] ?? `Ended (${ended})`
  }

  void work()
    .catch((e) => (e instanceof Error ? e.message : String(e)))
    .then((ended) => {
      if (ended !== null) tell({ ended, at: performance.now() })
    })

  return () => {
    abort.abort()
    cancel?.()
  }
}
