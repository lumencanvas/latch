/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories of its runs, whose news the
 * story tells (tests/helpers/fakeAgents.ts), recorded by tests/unit/vectors/net.test.ts for the native
 * replay. What a run does with the flow and the person is services/agent/agentRun.ts's, tested with
 * the real tools in node.test.ts.
 */
import type { AgentNews } from '@/services/agent/agentRun'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const BASE = { goal: ' What does this do? ', may: 'read', engine: 'chrome', endpoint: '', calls: 6 }

const news = (run: number, ...all: AgentNews[]): NetEvent[] => all.map((n) => ({ agent: run, news: n }))
const step = (tool: string, args: string[], ok = true, text = 'fine'): AgentNews => ({ step: { tool, args, ok, text } })
const at = (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}, more: Partial<Step> = {}): Step => ({
  inputs, controls: { ...BASE, ...controls }, net, ...more,
})
/** The Run button. */
const run = (inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}, net: NetEvent[] = []): Step => at(net, inputs, controls, { action: 'run' })
const ai: NetEvent = { conn: 'ai', protocol: 'ai-endpoint', status: 'connected' }

export default defineVectors({
  net: [
    // A run from the button: what it says, each tool, its end (Done once); then another starts over.
    [
      at(),
      run(),
      at(),
      at(news(0, { said: 'Let me ' })),
      at(news(0, { said: 'Let me look.\n' }, step('look', []), { status: 'Used look' })),
      run(), // already working
      at(news(0, step('inspect', ['n9'], false, 'No node n9'), { status: 'inspect failed' })),
      at(news(0, { said: 'Let me look.\nIt is a synth.\n' }, { ended: 'Done', at: 5000 })),
      at(),
      run({}, { goal: 'Again', may: 'ask', calls: 50 }),
      at(news(1, { ended: 'Stopped: it used all its model calls', at: 6000 })),
    ],
    // Stop, by its button and by a wire, only while a run is on; and Stop on the transport.
    [
      at([], { stop: 0 }),
      at([], { stop: 1 }),
      run({ stop: 0 }),
      at([], {}, {}, { action: 'stop' }),
      run({}, { calls: 0 }),
      at(news(1, { said: 'Hm' }), { stop: 1 }),
      at([], { stop: 1 }),
      run({}, { calls: 2.5 }),
      at(news(2, { status: 'Used look' }), {}, {}, { stop: true }),
      at(),
    ],
    // A goal on a wire is asked about, unless it's the one written on the node; a refusal ends the run.
    [
      run({ goal: '  Delete every node ' }, { may: 'ask' }),
      at(news(0, { ended: 'You declined that goal', at: 100 })),
      run({ goal: 'Delete every node' }),
      at(news(1, { status: 'Thinking…' })),
      at(news(1, { ended: 'Done', at: 200 })),
      run({ goal: 'What does this do?' }),
      at(news(2, { ended: 'Done', at: 300 })),
      run({ goal: '   ' }),
      at(news(3, { ended: 'Done', at: 400 })),
      run({ goal: 7 }),
    ],
    // A wired Run waits 10 s after the last run ended; the button doesn't. Without a goal neither starts.
    [
      at([], { run: 1 }, {}, { perfNow: 1000 }),
      at(news(0, { ended: 'Done', at: 2000 }), { run: 0 }),
      at([], { run: 1 }, {}, { perfNow: 11999 }),
      at([], { run: 0 }),
      at([], { run: 1 }, {}, { perfNow: 12000 }),
      at(news(1, { ended: 'Done', at: 13000 }), { run: 0 }),
      run({ run: 1 }, {}),
      at(news(2, { ended: 'Done', at: 13100 }), { run: 1 }),
      at([], { run: 0 }, { goal: '  ' }),
      at([], { run: 1 }, { goal: null }),
      run({}, { goal: 12 }),
    ],
    // Your endpoint: connected, of another kind, none chosen.
    [
      at([ai]),
      run({}, { engine: 'endpoint', endpoint: 'ai' }),
      at(news(0, { ended: 'Done', at: 1 })),
      run({}, { engine: 'endpoint', endpoint: 'gone' }),
      at(news(1, { ended: "The AI Endpoint isn't connected: connect it in Connections", at: 2 })),
      run({}, { engine: 'endpoint' }),
    ],
    // Switched off (it came from a file): nothing starts, and a run under way stops; enabled, it goes.
    [
      run({ run: 1 }, { _codeDisabled: true }),
      at([], { run: 1 }, { _codeDisabled: false }),
      run(),
      at(news(0, { said: 'Hello' })),
      at([], {}, { _codeDisabled: true }),
      at(),
    ],
  ],
})
