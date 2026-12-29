/**
 * Language models, what characters remember and Agent's runs, for the Rust nodes: the page's own
 * services (engine/hybrid/host/chat.ts, memory.ts, agents.ts). The recordings can't show these: a
 * native host has neither WebGPU in a page, nor the memories, nor an editor to change. Needs the core
 * built.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scripted } from '@hackbuild/chat'
import type { HybridEngine } from '@/engine/hybrid'
import { press } from '@/engine/nodePresses'
import { DEFAULT_WEBLLM_MODEL } from '@/registry/ai/llm/node'
import { webLLMService, type GenState } from '@/services/ai/WebLLMService'
import { setAgentConsentResolver } from '@/services/agentTools'
import type { ConsentRequest } from '@/services/agentTools/types'
import { __useTestSinks, closeMemory, memoryCount, memoryName, openMemory } from '@/services/ai/characterMemory'
import { useFlowsStore } from '@/stores/flows'
import { coreBuilt, edge, hybridEngine, node } from '../../helpers/hybridFlow'

// Chrome's built-in model, scripted.
const model = vi.hoisted(() => ({ engine: null as unknown }))
vi.mock('@/services/ai/chatRuns', async (original) => ({
  ...(await original<typeof import('@/services/ai/chatRuns')>()),
  hasBuiltInModel: () => model.engine !== null,
  builtInModel: async () => model.engine,
}))

const CARD = readFileSync(join(__dirname, '../../../public/samples/boxy-card.json'))
const GREETING = "Oh, hello! I'm Boxy. What are we making today?"

describe.skipIf(!coreBuilt)('chat nodes in Rust on the page', () => {
  let engine: HybridEngine
  let state: GenState
  let start: ReturnType<typeof vi.spyOn<typeof webLLMService, 'startGeneration'>>
  let interrupt: ReturnType<typeof vi.spyOn<typeof webLLMService, 'interrupt'>>

  beforeEach(async () => {
    __useTestSinks(true)
    state = { status: 'idle', text: '', progress: 0 }
    start = vi.spyOn(webLLMService, 'startGeneration').mockImplementation(async () => {
      state = { status: 'generating', text: '', progress: 1 }
    })
    vi.spyOn(webLLMService, 'getState').mockImplementation(() => state)
    interrupt = vi.spyOn(webLLMService, 'interrupt').mockImplementation(() => {})
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(CARD))
    engine = await hybridEngine()
  })

  afterEach(() => {
    engine.stop()
    engine.dispose()
    vi.restoreAllMocks()
    __useTestSinks(false)
  })

  const out = (port: string) => engine.getOutputValue('n', port)

  /** Frames, with what the page does between them, until `ready`. */
  async function until(ready: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !ready(); i++) {
      await new Promise((r) => setTimeout(r, 1))
      await engine.executeFrame()
    }
    expect(ready()).toBe(true)
  }

  async function reply(text: string): Promise<void> {
    state = { status: 'done', text, progress: 1 }
    await until(() => out('generating') === false)
  }

  it('asks this GPU for JSON of the shape, and reads it', async () => {
    engine.updateGraph([node('n', 'llm-json', { engine: 'gpu', prompt: 'A calm sea', shape: '{"mood": "calm"}' })], [])
    press('n', 'trigger')
    await engine.executeFrame()
    expect(start).toHaveBeenCalledTimes(1)
    const [id, asked] = start.mock.calls[0]
    expect(id).toBe('n')
    expect(asked).toMatchObject({ model: DEFAULT_WEBLLM_MODEL, prompt: 'A calm sea', maxTokens: 256, temperature: 0.3 })
    expect(JSON.parse(asked.schema!)).toMatchObject({ type: 'object', properties: { mood: { type: 'string' } } })
    expect(asked.schemaFallback).toContain('mood')
    expect(out('generating')).toBe(true)
    await reply('{"mood": "still"}')
    expect(out('json')).toEqual({ mood: 'still' })
    expect(out('supported')).toBe(true)
  })

  /** Boxy in the active flow, its card read. */
  async function boxy(data: Record<string, unknown> = {}): Promise<void> {
    const flows = useFlowsStore()
    const flow = flows.activeFlow ?? flows.createFlow('Chat')
    const nodes = [node('n', 'character-chat', { engine: 'gpu', url: '/samples/boxy-card.json', ...data }), node('m', 'textbox', { text: '' })]
    flow.nodes = nodes as typeof flow.nodes
    engine.updateGraph(nodes, [edge('m', 'text', 'n', 'message')])
    engine.start()
    expect(engine.usingCore).toBe(true)
    await until(() => out('name') === 'Boxy')
  }

  async function say(message: string): Promise<void> {
    const { setOverride } = await import('@/engine/overrides')
    setOverride('m', 'text', message)
    const before = start.mock.calls.length
    press('n', 'send')
    await until(() => start.mock.calls.length > before)
  }
  const asked = () => start.mock.calls[start.mock.calls.length - 1][1].messages!

  it('chats on this GPU, and lets go of a reply under way when stopped', async () => {
    await boxy()
    expect(out('reply')).toBe(GREETING)
    await say('Do you like hats?')
    expect(asked()[0].role).toBe('system')
    expect(asked().at(-1)).toEqual({ role: 'user', content: 'Do you like hats?' })
    expect(out('generating')).toBe(true)
    await reply('Boxy: I love them!')
    expect(out('reply')).toBe('I love them!')
    interrupt.mockClear()
    press('n', 'stop')
    await engine.executeFrame()
    expect(interrupt).toHaveBeenCalledWith('n')
    interrupt.mockClear()
    engine.stop()
    expect(interrupt).toHaveBeenCalledWith('n')
  })

  it('sends only the last message when the card and the reply fill the model', async () => {
    await boxy({ maxTokens: 100000 })
    await say('One')
    await reply('Two')
    await say('Three')
    expect(asked().slice(1)).toEqual([{ role: 'user', content: 'Three' }])
  })

  it('brings back in a later conversation what was said in an earlier one, and forgets it when told', async () => {
    const DOG = 'My dog is called Biscuit and he loves the beach'
    await boxy({ remember: true })
    await say(DOG)
    expect(asked().at(-1)!.content).toBe(DOG)
    await reply('Biscuit is a great name!')
    engine.stop()

    state = { status: 'idle', text: '', progress: 0 }
    await boxy({ remember: true })
    await say('What is my dog called?')
    const memory = `They said: "${DOG}" I answered: "Biscuit is a great name!"`
    expect(asked().at(-1)!.content).toBe(`What is my dog called?\n[memory] ${memory}`)
    expect(asked()[0].content).toMatch(/Lines that start with \[memory\]/)
    expect(out('recalled')).toEqual([memory])
    await reply('Biscuit!')

    press('n', 'forget')
    await engine.executeFrame()
    expect(out('recalled')).toEqual([])
    engine.stop()
    const left = openMemory(memoryName(useFlowsStore().activeFlow!.id, 'n', 'Boxy'), false)
    expect(await memoryCount(left)).toBe(0)
    closeMemory(left)
  })

  describe('Agent', () => {
    const asked: ConsentRequest[] = []
    let answer: 'once' | 'deny' = 'once'

    beforeEach(() => {
      asked.length = 0
      setAgentConsentResolver(async (request) => {
        asked.push(request)
        return answer
      })
    })
    afterEach(() => setAgentConsentResolver(null))

    /** An Agent in the active flow whose model replies with `replies`, its Run pressed, until it ends. */
    async function works(replies: string[], data: Record<string, unknown>): Promise<string[]> {
      model.engine = scripted({ replies, chunk: 64 })
      const flows = useFlowsStore()
      const flow = flows.activeFlow ?? flows.createFlow('Agent')
      const nodes = [node('n', 'agent', data)]
      flow.nodes = nodes as typeof flow.nodes
      engine.updateGraph(nodes, [])
      expect(engine.nativeTypes.has('agent')).toBe(true)
      press('n', 'run')
      await engine.executeFrame()
      await until(() => out('busy') === false)
      return useFlowsStore().activeFlow!.nodes.map((n) => n.data.nodeType)
    }
    const plan = (say: string, steps: string[][], done = false) => JSON.stringify({ think: '', say, do: steps, done })

    it('changes the flow only when the person allows it', async () => {
      answer = 'deny'
      expect(await works([plan('', [['add', 'lfo']]), plan('Refused.', [], true)], { goal: 'add an lfo', may: 'ask' })).not.toContain('lfo')
      expect(out('steps')).toEqual([{ tool: 'add', args: ['lfo'], ok: false, text: 'The person declined this action.' }])
      answer = 'once'
      expect(await works([plan('', [['add', 'lfo']]), plan('Added.', [], true)], { goal: 'add an lfo', may: 'ask' })).toContain('lfo')
      expect(asked.map((r) => [r.tool, r.owner])).toEqual([['latch_add_node', 'n'], ['latch_add_node', 'n']])
      expect(out('status')).toBe('Done')
    })

    it('stays off when it came from a file', async () => {
      await works([plan('', [['look']])], { goal: 'look', _codeDisabled: true })
      expect(out('status')).toMatch(/^Switched off/)
      expect(model.engine).toMatchObject({ calls: [] })
    })
  })
})
