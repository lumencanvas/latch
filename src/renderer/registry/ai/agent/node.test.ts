/**
 * Agent against the real agent tool registry and the real flows store, with a scripted model:
 * what it may do in each mode, the person's say on every change, Stop, and the trust switch.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { scripted } from '@hackbuild/chat'

const h = vi.hoisted(() => ({ replies: [] as string[], engine: null as unknown, available: true }))
vi.mock('@/services/ai/chatRuns', async (orig) => ({
  ...(await orig<typeof import('@/services/ai/chatRuns')>()),
  hasBuiltInModel: () => h.available,
  builtInModel: async () => h.engine,
}))

import '@/registry/components'
import { initializeNodeRegistry } from '@/registry'
import { useFlowsStore } from '@/stores/flows'
import { useAgentStore } from '@/stores/agent'
import { setAgentConsentResolver, getAgentToolRegistry } from '@/services/agentTools'
import type { ConsentRequest } from '@/services/agentTools/types'
import spec, { type AgentStep } from './node'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

const plan = (say: string, steps: string[][], done = false) => JSON.stringify({ think: '', say, do: steps, done })

let asked: ConsentRequest[] = []
let answer: 'once' | 'session' | 'deny' = 'once'

beforeAll(() => {
  setActivePinia(createPinia())
  initializeNodeRegistry()
})

beforeEach(() => {
  localStorage.clear()
  resetNodeState()
  getAgentToolRegistry().resetRateLimits()
  asked = []
  answer = 'once'
  h.available = true
  setAgentConsentResolver(async (req) => { asked.push(req); return answer })
  const flows = useFlowsStore()
  flows.flows = []
  flows.createFlow('Test')
  const agent = useAgentStore()
  agent.setMode('off')
  agent.endSession()
})
afterEach(() => setAgentConsentResolver(null))

function useScript(replies: string[]) {
  h.engine = scripted({ replies, chunk: 64 })
}

/** Run the node until a run it started has finished; returns the last frame's outputs. */
async function runToEnd(controls: Record<string, unknown>, nodeId = 'agent1') {
  let out = await runNode(spec, { nodeId, controls, inputs: { run: true } })
  await vi.waitFor(async () => {
    out = await runNode(spec, { nodeId, controls })
    expect(out.get('busy')).toBe(false)
  }, { timeout: 3000 })
  return out
}

const typesInFlow = () => useFlowsStore().activeFlow!.nodes.map((n) => n.data.nodeType)

describe('Agent', () => {
  it('only looking, it reads the flow with no question and has no tool to change it', async () => {
    useScript([plan('Let me look.', [['look']]), plan('It is empty.', [], true)])
    const out = await runToEnd({ goal: 'What is here?', may: 'read' })
    const steps = out.get('steps') as AgentStep[]
    expect(steps.map((s) => [s.tool, s.ok])).toEqual([['look', true]])
    expect(asked).toEqual([])
    expect(out.get('say')).toContain('It is empty.')
    expect(out.get('status')).toBe('Done')
    // The tool list the model was shown has no editing tool.
    const system = (h.engine as { calls: Array<{ messages: Array<{ content: string }> }> }).calls[0].messages[0].content
    expect(system).toContain('look')
    expect(system).not.toMatch(/\badd\b.*node of a type/)
  })

  it("works without the tab's agent access, which stays off", async () => {
    expect(useAgentStore().mode).toBe('off')
    useScript([plan('', [['look']]), plan('ok', [], true)])
    const out = await runToEnd({ goal: 'look', may: 'read' })
    expect((out.get('steps') as AgentStep[])[0].ok).toBe(true)
    expect(useAgentStore().mode).toBe('off')
  })

  it('asks before each change, says who asks, and the change happens only on yes', async () => {
    useScript([plan('Adding an LFO.', [['add', 'lfo']]), plan('Done.', [], true)])
    await runToEnd({ goal: 'add an lfo', may: 'ask' })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ tool: 'latch_add_node', tier: 'edit', transport: 'node', owner: 'agent1', scope: 'session' })
    expect(typesInFlow()).toContain('lfo')

    answer = 'deny'
    useScript([plan('Adding a slider.', [['add', 'slider']]), plan('It was refused.', [], true)])
    const out = await runToEnd({ goal: 'add a slider', may: 'ask' })
    expect(typesInFlow()).not.toContain('slider')
    expect((out.get('steps') as AgentStep[])[0]).toMatchObject({ tool: 'add', ok: false, text: 'The person declined this action.' })
  })

  it('"Allow for this run" covers the rest of the run, not the next run, and never the tab', async () => {
    answer = 'session'
    useScript([plan('', [['add', 'lfo'], ['add', 'slider']]), plan('ok', [], true)])
    await runToEnd({ goal: 'two nodes', may: 'ask' })
    expect(asked).toHaveLength(1)
    expect(typesInFlow()).toEqual(expect.arrayContaining(['lfo', 'slider']))
    expect(useAgentStore().grants).toEqual([])

    useScript([plan('', [['add', 'constant']]), plan('ok', [], true)])
    await runToEnd({ goal: 'one more', may: 'ask' })
    expect(asked).toHaveLength(2) // a new run asks again
  })

  it('a goal written into a code node by the agent leaves that node switched off', async () => {
    answer = 'session'
    useScript([plan('', [['add', 'agent']]), plan('ok', [], true)])
    await runToEnd({ goal: 'make another agent', may: 'ask' })
    const added = useFlowsStore().activeFlow!.nodes.find((n) => n.data.nodeType === 'agent')!
    expect(added.data._codeDisabled).toBe(true)
    const out = await runNode(spec, { nodeId: added.id, controls: { ...added.data }, inputs: { run: true } })
    expect(out.get('status')).toMatch(/^Switched off/)
    expect(out.get('busy')).toBe(false)
  })

  it('switched off (from a file), Run does nothing until its goal is edited', async () => {
    useScript([plan('', [['look']]), plan('ok', [], true)])
    const out = await runNode(spec, { nodeId: 'a2', controls: { goal: 'x', _codeDisabled: true }, inputs: { run: true } })
    expect(out.get('status')).toMatch(/edit it to switch it on/)
    await new Promise((r) => setTimeout(r, 30))
    expect((h.engine as { calls: unknown[] }).calls).toHaveLength(0)
  })

  it('Stop ends the run and withdraws a question waiting for the person', async () => {
    let pending: ConsentRequest | null = null
    setAgentConsentResolver((req) => new Promise((resolve) => {
      pending = req
      req.signal?.addEventListener('abort', () => resolve('deny'), { once: true })
    }))
    useScript([plan('', [['add', 'lfo']]), plan('ok', [], true)])
    await runNode(spec, { nodeId: 'a3', controls: { goal: 'add', may: 'ask' }, inputs: { run: true } })
    await vi.waitFor(() => expect(pending).not.toBeNull())
    expect(pending!.signal?.aborted).toBe(false)
    const out = await runNode(spec, { nodeId: 'a3', controls: { goal: 'add', may: 'ask' }, inputs: { stop: true } })
    expect(out.get('busy')).toBe(false)
    expect(out.get('status')).toBe('Stopped')
    await vi.waitFor(() => expect(pending!.signal?.aborted).toBe(true))
    expect(typesInFlow()).not.toContain('lfo')
  })

  it('Done pulses once when a run ends', async () => {
    useScript([plan('hi', [], true)])
    await runNode(spec, { nodeId: 'a4', controls: { goal: 'hi' }, inputs: { run: true } })
    const frames: boolean[] = []
    await vi.waitFor(async () => {
      const out = await runNode(spec, { nodeId: 'a4', controls: { goal: 'hi' } })
      frames.push(out.get('done') as boolean)
      expect(out.get('busy')).toBe(false)
    })
    frames.push((await runNode(spec, { nodeId: 'a4', controls: { goal: 'hi' } })).get('done') as boolean)
    expect(frames.filter(Boolean)).toHaveLength(1)
  })

  it('explains a missing goal or brain instead of running', async () => {
    let out = await runNode(spec, { nodeId: 'a5', controls: { goal: '  ' }, inputs: { run: true } })
    expect(out.get('status')).toBe('Write a Goal first')
    h.available = false
    out = await runToEnd({ goal: 'hi' }, 'a6')
    expect(out.get('status')).toMatch(/built-in model isn't available/)
    out = await runToEnd({ goal: 'hi', engine: 'endpoint' }, 'a7')
    expect(out.get('status')).toBe('Choose an AI Endpoint connection')
  })

  it("only an Agent node brings its own mode: an outside agent can't pass one past the tab's access", async () => {
    const reg = getAgentToolRegistry()
    const r = await reg.invoke('latch_add_node', { type: 'lfo' }, { transport: 'webmcp', mode: 'edit', grants: new Set(['edit']) })
    expect(r.isError).toBe(true)
    expect((r.content[0] as { text: string }).text).toMatch(/Agent access is off/)
    expect(typesInFlow()).not.toContain('lfo')
  })
})
