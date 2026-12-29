/** Agent nodes' runs, for the Rust node (`services/agent/agentRun.ts`): the page has the flow, its tools and the person to ask. */
import { startAgentRun, type AgentAsk, type AgentNews } from '@/services/agent/agentRun'
import type { ConnectionsHost } from './connections'

/** As the core says it: `endpoint` is a connection's id, and `missing` why there is nothing to think with. */
type Ask = Omit<AgentAsk, 'brain'> & { endpoint?: string; missing?: string }

const GONE = "The AI Endpoint isn't connected: connect it in Connections"

export class AgentsHost {
  private readonly runs = new Map<number, { stop: () => void; news: AgentNews[] }>()
  private made = 0

  constructor(private readonly connections: ConnectionsHost) {}

  private brain({ endpoint, missing }: Ask): AgentAsk['brain'] {
    if (missing !== undefined) return { missing }
    if (endpoint === undefined) return 'chrome'
    const handle = this.connections.aiEndpoint(endpoint)
    return handle ? { endpoint, handle } : { missing: GONE }
  }

  start(ask: Ask): number {
    const { owner, goal, confirm, mayEdit, calls } = ask
    const news: AgentNews[] = []
    this.runs.set(++this.made, { news, stop: startAgentRun({ owner, goal, confirm, mayEdit, calls, brain: this.brain(ask) }, (n) => news.push(n)) })
    return this.made
  }

  /** What came of a run since it was last asked, in order. Its end is the last. */
  news(run: number): AgentNews[] {
    const news = this.runs.get(run)?.news.splice(0) ?? []
    if (news.some((n) => 'ended' in n)) this.runs.delete(run)
    return news
  }

  stop(run: number): void {
    this.runs.get(run)?.stop()
    this.runs.delete(run)
  }
}
