import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { createExecutionContext } from '@/engine/context'
import { press } from '@/engine/nodePresses'
import { disposeChat } from '@/services/ai/chatRuns'
import { resetNodeState } from '../../../../../tests/helpers/testNode'
import spec, { characterLib, tooLong, MEMORY_BUSY } from '@latch/engine-ts/nodes/characters/character-chat'
import { webLLMService } from '@/services/ai/WebLLMService'
import { __setFlowsForTest } from '@/services/flowOfNode'
import { __useTestSinks, closeMemory, forgetMemory, memoryCount, memoryName, openMemory } from '@/services/ai/characterMemory'
import { cleanReply, historyRoom, systemPrompt, turnsToSend, DEFAULT_MAIN, HISTORY_CHARS, type CardText } from '@latch/engine-ts/nodes/characters/character-chat/logic'

/**
 * Character Chat on the real card library (its wasm core) and the real engine path (chatRuns,
 * startOnEngine), with a stand-in for an AI Endpoint connection. The card is the Boxy sample.
 */

const CARD = readFileSync(join(__dirname, '../../../../../public/samples/boxy-card.json'))
const GREETING = "Oh, hello! I'm Boxy. What are we making today?"

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
}

/** An endpoint that answers each request with the next reply, in two pieces; `hold` keeps the second back. */
function endpoint(replies: string[], hold = false) {
  const release: Array<() => void> = []
  const h = {
    protocol: 'ai-endpoint',
    status: 'connected',
    model: 'test',
    onStatusChange: () => () => {},
    stream: vi.fn(async function* (_messages: Array<{ role: string; content: string }>) {
      const reply = replies.shift() ?? ''
      const half = Math.ceil(reply.length / 2)
      yield { type: 'text', text: reply.slice(0, half) }
      if (hold) await new Promise<void>((r) => release.push(r))
      yield { type: 'text', text: reply.slice(half) }
      return { text: '' }
    }),
    ask: vi.fn(),
  }
  return { h, release, sent: (i: number) => h.stream.mock.calls[i][0] }
}

let n = 0
let id = ''
function run(inputs: Record<string, unknown>, controls: Record<string, unknown>, h: unknown): Map<string, unknown> {
  const ctx = createExecutionContext({
    nodeId: id,
    inputs: new Map(Object.entries(inputs)),
    controls: new Map(Object.entries({ engine: 'endpoint', endpoint: 'ep1', url: '/samples/boxy-card.json', ...controls })),
    definition: spec.definition,
    deltaTime: 1 / 60,
    totalTime: 0,
    frameCount: 0,
  })
  return spec.executor({ ...ctx, connection: () => h } as unknown as ExecutionContext) as Map<string, unknown>
}

/** Run frames until the card is in (the greeting is the reply). */
async function loaded(h: unknown, controls: Record<string, unknown> = {}): Promise<Map<string, unknown>> {
  let out = run({}, controls, h)
  for (let i = 0; i < 20 && !out.get('name'); i++) {
    await flush()
    out = run({}, controls, h)
  }
  return out
}

beforeEach(async () => {
  resetNodeState()
  id = `cc${++n}`
  await characterLib()
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(CARD))
})
afterEach(() => {
  disposeChat(id)
  vi.restoreAllMocks()
})

describe('Character Chat', () => {
  it("reads the card: its name, and its greeting as the first line (Done fires for it, once)", async () => {
    const { h } = endpoint([])
    let out = run({}, {}, h)
    const seen: unknown[] = [out.get('done')]
    for (let i = 0; i < 20 && !out.get('name'); i++) {
      await flush()
      out = run({}, {}, h)
      seen.push(out.get('done'))
    }
    expect(out.get('name')).toBe('Boxy')
    expect(out.get('reply')).toBe(GREETING)
    expect(out.get('text')).toBe(GREETING)
    expect(out.get('history')).toEqual([{ role: 'assistant', content: GREETING }])
    out = run({}, {}, h)
    seen.push(out.get('done'))
    expect(seen.filter((d) => d === 1)).toHaveLength(1)
    expect(fetch).toHaveBeenCalledWith('/samples/boxy-card.json')
  })

  it('sends the persona and the conversation, keeps the tagged reply, and brings in lore when it comes up', async () => {
    const { h, sent } = endpoint(['Boxy: [happy] I love it! *waves*\nUser: and you?', 'Press Play and I come alive!'])
    await loaded(h, { user: 'Sam' })
    const actions = 'You can act while you speak. moods: happy'
    run({ message: 'Do you like your hat?', send: 1, actions }, { user: 'Sam' }, h)
    let out = run({ message: 'Do you like your hat?', send: 0, actions }, { user: 'Sam' }, h)
    expect(out.get('generating')).toBe(true)
    await flush()
    out = run({ message: 'Do you like your hat?', send: 0, actions }, { user: 'Sam' }, h)

    const first = sent(0)
    expect(first.map((m: { role: string }) => m.role)).toEqual(['system', 'user'])
    const system = first[0].content as string
    expect(system).toContain("Write Boxy's next reply in a chat with Sam.")
    expect(system).toContain('Boxy is a small, blocky character')
    expect(system).toContain(`Boxy opened the conversation with: ${GREETING}`)
    expect(system).toContain("Boxy's hat is a small box") // the lorebook's hat entry: "hat" was said
    expect(system).not.toContain('Play runs the flow') // nobody said play or stop
    expect(system.trim().endsWith(actions)).toBe(true)
    expect(system).not.toMatch(/\{\{(char|user)\}\}/)

    // The reply without the name in front or the turn it wrote for Sam; the tags stay.
    expect(out.get('reply')).toBe('[happy] I love it! *waves*')
    expect(out.get('done')).toBe(1)
    expect(out.get('generating')).toBe(false)
    expect(out.get('history')).toEqual([
      { role: 'assistant', content: GREETING },
      { role: 'user', content: 'Do you like your hat?' },
      { role: 'assistant', content: '[happy] I love it! *waves*' },
    ])

    run({ message: 'What does play do?', send: 1 }, { user: 'Sam' }, h)
    await flush()
    out = run({ message: 'What does play do?', send: 0 }, { user: 'Sam' }, h)
    const second = sent(1)
    expect(second.map((m: { role: string }) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(second[2].content).toBe('[happy] I love it! *waves*') // tags kept, so the model keeps tagging
    expect(second[0].content).toContain('Play runs the flow')
    expect(out.get('reply')).toBe('Press Play and I come alive!')
  })

  it('Stop keeps what the reply had; Reset starts over from the greeting', async () => {
    const { h, release } = endpoint(['Let me think about that one.'], true)
    await loaded(h)
    run({ message: 'Hi', send: 1 }, {}, h)
    await flush()
    let out = run({ message: 'Hi', send: 0 }, {}, h)
    expect(out.get('text')).toBe('Let me think a')
    expect(out.get('generating')).toBe(true)
    press(id, 'stop') // the node's Stop button
    out = run({ message: 'Hi', send: 0 }, {}, h)
    expect(out.get('reply')).toBe('Let me think a')
    expect(out.get('done')).toBe(1)
    expect((out.get('history') as unknown[]).length).toBe(3)
    release.forEach((r) => r())

    out = run({ reset: 1 }, {}, h)
    expect(out.get('history')).toEqual([{ role: 'assistant', content: GREETING }])
    expect(out.get('reply')).toBe(GREETING)
    expect(out.get('done')).toBe(1)
  })

  it('says what is missing: no card, or no endpoint', async () => {
    const { h } = endpoint([])
    let out = run({ message: 'Hi', send: 1 }, { url: '' }, h)
    expect(out.get('_error')).toBe('Choose a character card')
    id = `cc${++n}`
    await loaded(h)
    out = run({ message: 'Hi', send: 1 }, {}, null)
    expect(out.get('_error')).toMatch(/AI Endpoint/)
    expect(out.get('history')).toHaveLength(1) // the message wasn't sent, so it isn't kept
  })

  it('reads a PNG card as well', async () => {
    const lib = await characterLib()
    const png = lib.core.writePng(JSON.parse(CARD.toString()))
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Blob([new Uint8Array(png)])))
    const out = await loaded(endpoint([]).h, { url: '/cards/boxy.png' })
    expect(out.get('name')).toBe('Boxy')
    expect(out.get('reply')).toBe(GREETING)
  })

  it('a lorebook with a number among its keys, or secondary keys that are not a list, still chats', async () => {
    const card = JSON.parse(CARD.toString())
    card.data.character_book.entries[0].keys = [5, 'hat']
    card.data.character_book.entries[1] = { ...card.data.character_book.entries[1], selective: true, secondary_keys: 'flow' }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(card)))
    const { h, sent } = endpoint(['I love it!'])
    await loaded(h)
    run({ message: 'Nice hat. Press play?', send: 1 }, {}, h)
    await flush()
    const out = run({ message: 'Nice hat. Press play?', send: 0 }, {}, h)
    expect(out.get('_error')).toBeNull()
    expect(out.get('reply')).toBe('I love it!')
    expect(sent(0)[0].content).toContain("Boxy's hat is a small box") // its text key still works
  })

  it('a conversation too long for the model is sent again with less history, and kept smaller', async () => {
    const LIMIT = 5000
    const replies = ['b'.repeat(1500), 'd'.repeat(1500), 'Short and sweet.', 'Still here.']
    const sizes: number[] = []
    const h = {
      protocol: 'ai-endpoint', status: 'connected', model: 'test', onStatusChange: () => () => {}, ask: vi.fn(),
      stream: vi.fn(async function* (messages: Array<{ role: string; content: string }>) {
        const size = messages.reduce((n, m) => n + m.content.length, 0)
        sizes.push(size)
        if (size > LIMIT) throw new Error('The input is too large.') // Chrome's QuotaExceededError
        yield { type: 'text', text: replies.shift() ?? '' }
        return { text: '' }
      }),
    }
    await loaded(h)
    for (const message of ['a'.repeat(1500), 'c'.repeat(1500), 'hi']) {
      run({ message, send: 1 }, {}, h)
      for (let i = 0; i < 4; i++) {
        await flush()
        run({ message, send: 0 }, {}, h)
      }
    }
    const out = run({ message: 'hi', send: 0 }, {}, h)
    expect(out.get('_error')).toBeNull()
    expect(out.get('reply')).toBe('Short and sweet.')
    expect(sizes.filter((n) => n > LIMIT)).toHaveLength(1) // one refusal, then it fit
    expect((out.get('history') as unknown[]).length).toBe(7) // nothing lost from the conversation itself

    run({ message: 'again', send: 1 }, {}, h)
    await flush()
    run({ message: 'again', send: 0 }, {}, h)
    expect(sizes.at(-1)).toBeLessThanOrEqual(LIMIT) // the next turn starts small: no second refusal
    expect(sizes.filter((n) => n > LIMIT)).toHaveLength(1)
  })

  it("says the card is too long when nothing of the conversation went but the message, and doesn't send it again", async () => {
    const h = {
      protocol: 'ai-endpoint', status: 'connected', model: 'test', onStatusChange: () => () => {}, ask: vi.fn(),
      stream: vi.fn(async function* (): AsyncGenerator<{ type: string; text: string }, { text: string }> {
        const refuse = true // WebLLM's words for a prompt over the model's window
        if (refuse) throw new Error('Prompt tokens exceed context window size')
        yield { type: 'text', text: '' }
        return { text: '' }
      }),
    }
    await loaded(h)
    run({ message: 'Hi', send: 1 }, {}, h)
    let out = run({ message: 'Hi', send: 0 }, {}, h)
    for (let i = 0; i < 6; i++) {
      await flush()
      out = run({ message: 'Hi', send: 0 }, {}, h)
    }
    expect(h.stream).toHaveBeenCalledTimes(1) // the same thing again would be refused again
    expect(out.get('_error')).toMatch(/card with only your last message is too long for this model/)
  })

  it('cuts a conversation that never fits down to the last message, then says so', async () => {
    let refuse = false
    const h = {
      protocol: 'ai-endpoint', status: 'connected', model: 'test', onStatusChange: () => () => {}, ask: vi.fn(),
      stream: vi.fn(async function* (): AsyncGenerator<{ type: string; text: string }, { text: string }> {
        if (refuse) throw new Error('request (5000 tokens) exceeds the available context size (4096 tokens), try increasing it')
        yield { type: 'text', text: 'Hello there, friend.' }
        return { text: '' }
      }),
    }
    await loaded(h)
    const say = async (message: string, frames = 3) => {
      run({ message, send: 1 }, {}, h)
      let out = run({ message, send: 0 }, {}, h)
      for (let i = 0; i < frames; i++) {
        await flush()
        out = run({ message, send: 0 }, {}, h)
      }
      return out
    }
    for (let i = 0; i < 20; i++) await say(`message ${i} `.repeat(8))
    refuse = true
    const calls = (h.stream.mock.calls as unknown as Array<[Array<{ content: string }>]>)
    const from = calls.length
    const out = await say('And now?', 12)
    const tries = calls.slice(from).map((c) => c[0].slice(1).map((m) => m.content))
    expect(tries).toHaveLength(5) // as much as fits, three halvings, then the last message alone
    expect(tries.at(-1)).toEqual(['And now?']) // the card and the message, nothing else
    const sizes = tries.map((t) => t.join('').length)
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeLessThan(sizes[i - 1]) // each try sends less
    expect(out.get('_error')).toMatch(/available context size.*card with only your last message is too long/)
    // the next message goes with history again: the last-message-only try was for that one
    refuse = false
    await say('Okay?')
    expect(calls.at(-1)![0].map((m) => m.content).join('')).toContain('Hello there, friend.')
  })

  /** Four long exchanges on this GPU with a long system prompt; what the last send carried. */
  async function onGpu(model?: string) {
    const starts: Array<{ messages: Array<{ role: string; content: string }>; maxTokens: number }> = []
    let state: { status: string; text: string; progress: number } = { status: 'idle', text: '', progress: 0 }
    vi.spyOn(webLLMService, 'startGeneration').mockImplementation(async (_id, req) => {
      starts.push(req as unknown as (typeof starts)[number])
      state = { status: 'done', text: 'r'.repeat(1500), progress: 1 }
    })
    vi.spyOn(webLLMService, 'getState').mockImplementation(() => state as never)
    const big = 'Speak in tags. '.repeat(500) // Speech Actions' prompt, joined to the system prompt
    const gpu = { engine: 'gpu', ...(model ? { model } : {}) }
    await loaded(null, gpu)
    for (const m of ['a', 'b', 'c', 'd']) {
      run({ message: m.repeat(1500), send: 1, actions: big }, gpu, null)
      await flush()
      run({ message: m.repeat(1500), send: 0, actions: big }, gpu, null)
    }
    return starts.at(-1)!
  }

  it("on TinyLlama's smaller context, a long card leaves room for the message alone", async () => {
    const last = await onGpu('TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC')
    expect(last.messages.slice(1).map((m) => m.content)).toEqual(['d'.repeat(1500)])
  })

  it('on this GPU, sends what fits beside the card and room for the reply', async () => {
    const last = await onGpu()
    const system = last.messages[0].content
    const sent = last.messages.slice(1).reduce((n, m) => n + m.content.length, 0)
    // 4,096 tokens, less the card (about 3.5 characters a token), the reply and the template
    const room = (4096 - 256 - Math.ceil(system.length / 3.5) - 64) * 3.5
    expect(system.length).toBeGreaterThan(8000)
    expect(sent).toBeLessThanOrEqual(room)
    expect(sent).toBeGreaterThan(1500) // more than the message alone: the reply before it too
    expect(last.messages.at(-1)!.content).toBe('d'.repeat(1500))
  })

  it('a card file over 20 MB is refused before it is read', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { headers: { 'content-length': String(21 * 1024 * 1024) } }))
    const { h } = endpoint([])
    run({}, { url: '/huge.png' }, h)
    await flush()
    const out = run({}, { url: '/huge.png' }, h)
    expect(out.get('_error')).toMatch(/over 21 MB, more than the 20 MB a card can be/)
  })

  it('a card sent in pieces with no size (or a compressed one) is still stopped at 20 MB, and not read further', async () => {
    let pulled = 0
    const piece = new Uint8Array(1024 * 1024)
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++
        if (pulled > 200) c.close()
        else c.enqueue(piece)
      },
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(body))
    const { h } = endpoint([])
    run({}, { url: '/endless.png' }, h)
    for (let i = 0; i < 6; i++) await flush()
    const out = run({}, { url: '/endless.png' }, h)
    expect(out.get('_error')).toMatch(/more than the 20 MB a card can be/)
    expect(pulled).toBeLessThan(30) // it stopped reading
  })

  it('only "the input is too long" sends again with less history: a full disk or a rate limit does not', () => {
    for (const e of [
      'The input is too large.',
      "The input (5120 tokens) exceeds the model's context window quota (4096 tokens).",
      'The response size exceeded the remaining available context.',
      'Prompt tokens exceed context window size',
      'request (518 tokens) exceeds the available context size (512 tokens), try increasing it',
      "This model's maximum context length is 8192 tokens",
      'prompt is too long: 210000 tokens > 200000 maximum',
    ]) {
      expect(tooLong(e), e).toBe(true)
    }
    for (const e of ['QuotaExceededError: Quota exceeded', 'Buffer size exceeds the max buffer size limit', 'You exceeded your current quota, please check your plan', 'Rate limit exceeded: exceeded call rate limit']) {
      expect(tooLong(e), e).toBe(false)
    }
  })

  it("a file that isn't a card says so", async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('not a card'))
    const { h } = endpoint([])
    run({}, { url: '/x.json' }, h)
    await flush()
    const out = run({}, { url: '/x.json' }, h)
    expect(out.get('_error')).toMatch(/^Couldn't read the character card: /)
  })
})

describe('Character Chat logic', () => {
  it('fits the conversation beside the card and room for the reply', () => {
    expect(historyRoom(4096, 'x'.repeat(3500), 256)).toBe(HISTORY_CHARS) // a small card: all it would send
    // a 3,000-token card: 4096 - 256 - 3000 - 64 template tokens, at 3.5 characters each
    expect(historyRoom(4096, 'x'.repeat(10500), 256)).toBe(Math.floor(776 * 3.5))
    // A card in Japanese (or emoji) is about a token a character: 3000 of them leave 776 tokens too.
    expect(historyRoom(4096, '猫'.repeat(3000), 256)).toBe(Math.floor(776 * 3.5))
    expect(historyRoom(4096, '😀'.repeat(1500), 256)).toBe(Math.floor(776 * 3.5))
    expect(historyRoom(4096, 'x'.repeat(10500), 512)).toBe(Math.floor(520 * 3.5)) // a longer reply, less history
    expect(historyRoom(4096, 'x'.repeat(14000), 256)).toBe(0) // only the message can go
  })

  const card: CardText = {
    name: 'Ava', description: 'A pilot.', personality: '', scenario: '', first_mes: 'Hey.', mes_example: '<START>\n{{user}}: Hi\n{{char}}: Yo.',
    system_prompt: '', post_history_instructions: '',
  }

  it("a card's own system prompt replaces the main one, and can include it as {{original}}", () => {
    expect(systemPrompt(card, { lore: [], greeting: '', actions: '' }).startsWith(DEFAULT_MAIN)).toBe(true)
    const own = systemPrompt({ ...card, system_prompt: 'Roleplay only. {{original}}' }, { lore: [], greeting: '', actions: '' })
    expect(own.startsWith(`Roleplay only. ${DEFAULT_MAIN}`)).toBe(true)
    expect(own).toContain('How {{char}} talks:\n{{user}}: Hi') // <START> taken out; macros left for the caller
  })

  it('sends each turn as it was first sent: with what was remembered under it', () => {
    const turns = [
      { role: 'user' as const, content: 'hi', sent: 'hi\n[memory] they like kites' },
      { role: 'assistant' as const, content: 'Hello!' },
      { role: 'user' as const, content: 'and?' },
    ]
    expect(turnsToSend(turns)).toEqual([
      { role: 'user', content: 'hi\n[memory] they like kites' },
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: 'and?' },
    ])
    expect(turnsToSend(turns, 10)).toEqual([{ role: 'user', content: 'and?' }]) // its sent length counts
  })

  it('sends the newest turns that fit, starting with the person, with same-side turns joined', () => {
    const turns = [
      { role: 'user' as const, content: 'a'.repeat(50) },
      { role: 'assistant' as const, content: 'b'.repeat(50) },
      { role: 'user' as const, content: 'c' },
      { role: 'user' as const, content: 'd' },
    ]
    expect(turnsToSend(turns, 60)).toEqual([{ role: 'user', content: 'c\n\nd' }]) // the assistant turn at the front goes
    expect(turnsToSend(turns).map((t) => t.role)).toEqual(['user', 'assistant', 'user'])
    expect(turnsToSend([{ role: 'user', content: 'x'.repeat(10) }], 3)).toHaveLength(1) // the last always goes
  })

  it('cleans a reply: the name in front and a turn written for the person go, tags stay', () => {
    expect(cleanReply('  Ava: [happy] Hi!', 'Ava', 'Sam')).toBe('[happy] Hi!')
    expect(cleanReply('Sure.\nsam: ok then', 'Ava', 'Sam')).toBe('Sure.')
    expect(cleanReply('Sure.\nUser: ok then', 'Ava', 'Sam')).toBe('Sure.')
    expect(cleanReply('Ava says hi', 'Ava', 'Sam')).toBe('Ava says hi')
  })
})

describe('Character Chat: Remember', () => {
  const DOG = 'My dog is called Biscuit and he loves the beach'
  const on = { remember: true }

  beforeEach(() => {
    __useTestSinks(true)
    __setFlowsForTest({ activeFlowId: 'f1', flows: [{ id: 'f1', nodes: [{ id }] }] })
  })
  afterEach(() => {
    __setFlowsForTest(null)
    __useTestSinks(false)
  })

  /** Send `message` and run frames until the reply is in. */
  async function say(h: unknown, message: string, controls: Record<string, unknown> = on): Promise<Map<string, unknown>> {
    const before = run({ message }, controls, h).get('reply')
    run({ message, send: 1 }, controls, h)
    let out = run({ message }, controls, h)
    for (let i = 0; i < 30 && (out.get('reply') === before || out.get('generating')); i++) {
      await flush()
      out = run({ message }, controls, h)
    }
    return out
  }

  async function remembered(): Promise<number> {
    const m = openMemory(memoryName('f1', id, 'Boxy'), false)
    const count = await memoryCount(m)
    closeMemory(m)
    return count
  }

  it('brings what was said back in a later conversation, under the message, after Stop', async () => {
    const { h, sent } = endpoint(['Biscuit is a great name!', 'You told me: Biscuit.', 'Sure.'])
    await loaded(h, on)
    expect((await say(h, DOG)).get('reply')).toBe('Biscuit is a great name!')
    expect(sent(0)[1].content).toBe(DOG) // nothing to recall yet

    resetNodeState() // Stop
    await loaded(h, on)
    const out = await say(h, 'What is my dog called?')
    expect(out.get('reply')).toBe('You told me: Biscuit.')
    const second = sent(1)
    const memory = '[memory] They said: "My dog is called Biscuit and he loves the beach" I answered: "Biscuit is a great name!"'
    expect(second[second.length - 1].content).toBe(`What is my dog called?\n${memory}`)
    expect(second[0].content).toMatch(/Lines that start with \[memory\]/)
    expect(out.get('recalled')).toEqual([memory.slice('[memory] '.length)])
    expect(out.get('history')).toEqual([
      { role: 'assistant', content: GREETING },
      { role: 'user', content: 'What is my dog called?' },
      { role: 'assistant', content: 'You told me: Biscuit.' },
    ])

    // The next request sends that turn as it was sent, so the start of the prompt never changes.
    await say(h, 'Can you say his name again?')
    expect(sent(2)[1].content).toBe(`What is my dog called?\n${memory}`)
    expect(sent(2)[0].content).toBe(second[0].content)
  })

  it('keeps nothing with Remember off', async () => {
    const { h, sent } = endpoint(['Biscuit is a great name!'])
    await loaded(h)
    await say(h, DOG, {})
    await flush()
    expect(await remembered()).toBe(0)
    expect(sent(0)[0].content).not.toMatch(/\[memory\]/)
  })

  it('opens its memory again when another node forgot it, and keeps what is said next', async () => {
    const { h } = endpoint(['Biscuit is a great name!', 'Noted.'])
    await loaded(h, on)
    await say(h, DOG)
    await forgetMemory(memoryName('f1', id, 'Boxy')) // another instance of its subflow pressed Forget
    await say(h, 'My cat is called Pepper and she sleeps all day')
    await flush()
    expect(await remembered()).toBe(1) // the cat, in the memory opened again
  })

  it("says Remember is paused while another tab has this character's memory, and talks on", async () => {
    let elsewhere = true
    const locks = { request: async (n: string, _o: unknown, cb: (lock: { name: string } | null) => unknown) => cb(elsewhere ? null : { name: n }) }
    Object.defineProperty(navigator, 'locks', { value: locks, configurable: true })
    try {
      const { h } = endpoint(['Hello!', 'Lovely.'])
      let out = await loaded(h, on)
      for (let i = 0; i < 5; i++) {
        await flush()
        out = run({}, on, h)
      }
      expect(out.get('_error')).toBe(MEMORY_BUSY)
      out = await say(h, DOG)
      expect(out.get('reply')).toBe('Hello!')
      expect(out.get('_error')).toBe(MEMORY_BUSY) // tried again on Send: still open there
      expect(await remembered()).toBe(0)
      elsewhere = false // closed there: the next Send has it
      out = await say(h, 'My cat is called Pepper and she sleeps all day')
      await flush()
      expect(out.get('_error')).toBeNull()
      expect(await remembered()).toBe(1)
    } finally {
      Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })
    }
  })

  it('Forget deletes what it remembers', async () => {
    const { h, sent } = endpoint(['Biscuit is a great name!', 'I do not know.'])
    await loaded(h, on)
    await say(h, DOG)
    await flush()
    expect(await remembered()).toBe(1)
    run({ forget: 1 }, on, h)
    await flush()
    expect(await remembered()).toBe(0)
    const out = await say(h, 'What is my dog called?')
    expect(sent(1)[sent(1).length - 1].content).toBe('What is my dog called?')
    expect(out.get('recalled')).toEqual([])
  })

  it("a Stop press while it's remembering sends nothing", async () => {
    const { h } = endpoint(['Biscuit is a great name!', 'never'])
    await loaded(h, on)
    await say(h, DOG)
    run({ message: 'What is my dog called?', send: 1 }, on, h)
    expect(run({}, on, h).get('generating')).toBe(true) // remembering
    run({ stop: 1 }, on, h)
    for (let i = 0; i < 5; i++) {
      await flush()
      run({}, on, h)
    }
    expect(h.stream).toHaveBeenCalledTimes(1)
    expect(run({}, on, h).get('generating')).toBe(false)
  })
})
