/**
 * Agent nodes' runs (`services/agent/agentRun.ts`), scripted: a run starts and stops as the node says,
 * logged, and its news is what the story sends.
 *
 *   ['agentStart', { owner, goal, confirm, mayEdit, calls, brain }, n]   n from 0 per case; `brain` is
 *                    'chrome', `{ endpoint: id }` or `{ missing: why }`
 *   ['agentStop', n]
 */
import type { AgentAsk, AgentNews } from '@/services/agent/agentRun'
import type { NetCall } from './vectorFormat'

export class FakeAgents {
  private runs: Array<((news: AgentNews) => void) | null> = []

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.runs = []
  }

  start(ask: AgentAsk, report: (news: AgentNews) => void): () => void {
    const n = this.runs.length
    this.runs.push(report)
    const brain = typeof ask.brain === 'object' && 'endpoint' in ask.brain ? { endpoint: ask.brain.endpoint } : ask.brain
    this.log(['agentStart', { ...ask, brain }, n])
    return () => {
      this.runs[n] = null
      this.log(['agentStop', n])
    }
  }

  /** What came of run `n`; nothing of one that was stopped reaches its node. */
  news(n: number, news: AgentNews): void {
    if (n >= this.runs.length) throw new Error(`story: no agent run ${n}`)
    this.runs[n]?.(news)
  }
}
