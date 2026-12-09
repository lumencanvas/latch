/** The agent consent prompt: who asks, and a "for the rest" answer covers only its own asker's requests. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { ConsentDecision, ConsentRequest } from '@/services/agentTools/types'

type Resolver = (req: ConsentRequest) => Promise<ConsentDecision>
const h = vi.hoisted(() => ({ resolver: null as ((req: unknown) => Promise<unknown>) | null }))
vi.mock('@/services/agentTools', () => ({
  setAgentConsentResolver: (fn: ((req: unknown) => Promise<unknown>) | null) => { h.resolver = fn },
}))

import AgentConsentModal from '@/components/agent/AgentConsentModal.vue'

let w: VueWrapper
const ask: Resolver = (req) => (h.resolver as Resolver)(req)

beforeEach(() => { w = mount(AgentConsentModal, { attachTo: document.body }) })
afterEach(() => w.unmount())

const req = (o: Partial<ConsentRequest>): ConsentRequest => ({ tool: 'latch_add_node', title: 'Add a node', tier: 'edit', args: '{}', transport: 'webmcp', scope: 'session', ...o })
const button = (text: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement
const tick = () => w.vm.$nextTick()

describe('AgentConsentModal', () => {
  it('names an Agent node and offers "Allow for this run"', async () => {
    const p = ask(req({ transport: 'node', owner: 'n1' }))
    await tick()
    expect(document.body.textContent).toContain('The Agent node in this flow')
    expect(document.body.textContent).toContain('until the agent\'s goal is done')
    button('Allow for this run').click()
    expect(await p).toBe('session')
  })

  it("a run-long yes for one Agent node answers only that node's waiting requests", async () => {
    const a = ask(req({ transport: 'node', owner: 'n1' }))
    const b = ask(req({ transport: 'webmcp' }))
    const c = ask(req({ transport: 'node', owner: 'n2' }))
    const d = ask(req({ transport: 'node', owner: 'n1' }))
    await tick()
    button('Allow for this run').click()
    expect(await a).toBe('session')
    expect(await d).toBe('session')
    await tick()
    expect(document.body.textContent).toContain('An AI agent wants') // the outside agent's, still asked
    button('Deny').click()
    expect(await b).toBe('deny')
    await tick()
    expect(document.body.textContent).toContain('The Agent node in this flow') // the other node's
    button('Deny').click()
    expect(await c).toBe('deny')
  })

  it("an outside agent's session yes doesn't answer an Agent node's waiting request", async () => {
    const a = ask(req({ transport: 'webmcp' }))
    const b = ask(req({ transport: 'node', owner: 'n1' }))
    await tick()
    button('Allow for this session').click()
    expect(await a).toBe('session')
    await tick()
    button('Deny').click()
    expect(await b).toBe('deny')
  })
})
