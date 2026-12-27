import { describe, it, expect, vi, beforeEach } from 'vitest'

// A real WebLLMService over a scripted engine: the node runs the service's streaming, schema
// fallback and state, with no WebGPU or model. A native host has no WebGPU, so these runs aren't
// the node's there: the stories in node.vectors.ts (an AI Endpoint, and this GPU without WebGPU)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()
const h = vi.hoisted(() => ({
  reply: '',
  refuseSchema: false,
  calls: [] as Array<{ messages: Array<{ role: string; content: string }>; response_format?: { type: string; schema?: string } }>,
}))
vi.mock('@/services/ai/WebLLMService', async (orig) => {
  const real = await orig<typeof import('@/services/ai/WebLLMService')>()
  const engine = {
    chat: {
      completions: {
        create: async (opts: (typeof h.calls)[number]) => {
          h.calls.push(opts)
          if (opts.response_format && h.refuseSchema) throw new Error('xgrammar: failed to compile the JSON schema')
          const parts = h.reply.match(/.{1,5}/gs) ?? []
          return (async function* () {
            for (const p of parts) yield { choices: [{ delta: { content: p } }] }
          })()
        },
      },
    },
    interruptGenerate() {},
    async unload() {},
  }
  return {
    ...real,
    webLLMService: new real.WebLLMService({
      gpuCheck: async () => true,
      engineFactory: async () => ({ engine, dispose: async () => {} }),
    }),
  }
})

import spec from '@latch/engine-ts/nodes/ai/llm-json'
import { runNode } from '../../../../../tests/helpers/testNode'

const flush = () => new Promise((r) => setTimeout(r, 0))

/** Pulse Generate, let the stream finish, and run the frames after it. */
async function generate(nodeId: string, controls: Record<string, unknown>, inputs: Record<string, unknown> = {}) {
  const frames: Array<Map<string, unknown>> = []
  frames.push(await runNode(spec, { nodeId, inputs: { ...inputs, trigger: true }, controls }))
  for (let i = 0; i < 5; i++) await flush()
  frames.push(await runNode(spec, { nodeId, inputs, controls }))
  frames.push(await runNode(spec, { nodeId, inputs, controls }))
  return frames
}

beforeEach(() => {
  h.reply = ''
  h.refuseSchema = false
  h.calls = []
})

describe('LLM → JSON', () => {
  it('asks for the example\'s shape and outputs the object once it is whole', async () => {
    h.reply = '{"mood": "wild", "color": "#ff0000", "speed": 0.9}'
    const [first, after, next] = await generate('j1', { prompt: 'a storm' })
    expect(first.get('generating')).toBe(true)
    const sent = JSON.parse(h.calls[0].response_format!.schema!)
    expect(sent.required).toEqual(['mood', 'color', 'speed'])
    expect(sent.properties.speed).toEqual({ type: 'number' })
    expect(after.get('json')).toEqual({ mood: 'wild', color: '#ff0000', speed: 0.9 })
    expect(after.get('valid')).toBe(true)
    expect(after.get('done')).toBe(true)
    expect(next.get('done')).toBe(false) // one pulse
    expect(after.get('error')).toBe('')
  })

  it('says what is wrong with a reply that misses the shape, and keeps the last good object', async () => {
    h.reply = '{"mood": "calm", "color": "#00f", "speed": 0.1}'
    await generate('j2', { prompt: 'a lake' })
    h.reply = '{"mood": 3, "color": "#0f0"' // cut off at Max Tokens, and a wrong type
    const [, after] = await generate('j2', { prompt: 'a field' })
    expect(after.get('valid')).toBe(false)
    expect(after.get('json')).toEqual({ mood: 'calm', color: '#00f', speed: 0.1 })
    expect(after.get('error')).toMatch(/speed is missing/)
    expect(after.get('error')).toMatch(/mood should be string/)
    expect(after.get('text')).toBe(h.reply)
  })

  it('asks in words when the runtime refuses the schema, and reads JSON out of prose', async () => {
    h.refuseSchema = true
    h.reply = 'Sure! Here it is: {"mood": "sad", "color": "#222", "speed": 0.2} Hope that helps.'
    const [, after] = await generate('j3', { prompt: 'rain', system: 'Be brief.' })
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1].response_format).toBeUndefined()
    const sys = h.calls[1].messages.find((m) => m.role === 'system')!.content
    expect(sys).toMatch(/^Be brief\./)
    expect(sys).toMatch(/Reply with one JSON object/)
    expect(after.get('json')).toEqual({ mood: 'sad', color: '#222', speed: 0.2 })
    expect(after.get('valid')).toBe(true)
  })

  it('takes a JSON Schema with choices, from the Shape input', async () => {
    const shape = { type: 'object', properties: { scene: { type: 'string', enum: ['day', 'night'], pattern: '^[a-z]+$' } }, required: ['scene'] }
    h.reply = '{"scene": "dusk"}'
    const [, after] = await generate('j4', { prompt: 'sunset' }, { shape })
    const sent = JSON.parse(h.calls[0].response_format!.schema!)
    expect(sent.properties.scene.enum).toEqual(['day', 'night'])
    expect(sent.properties.scene.pattern).toBeUndefined() // grammar compilers refuse it
    expect(after.get('valid')).toBe(false)
    expect(after.get('error')).toMatch(/scene should be one of "day", "night"/)
  })

  it('Generate on the node does what the Generate input does', async () => {
    h.reply = '{"mood": "calm", "color": "#fff", "speed": 1}'
    await spec.actions!.generate('j7')
    await runNode(spec, { nodeId: 'j7', controls: { prompt: 'a pond' } })
    for (let i = 0; i < 5; i++) await flush()
    const out = await runNode(spec, { nodeId: 'j7', controls: { prompt: 'a pond' } })
    expect(h.calls).toHaveLength(1)
    expect(out.get('valid')).toBe(true)
  })

  it('does not generate with a broken shape or no prompt', async () => {
    const [bad] = await generate('j5', { prompt: 'x', shape: '{"mood": ' })
    expect(bad.get('error')).toMatch(/^Shape: .*valid JSON/)
    const [none] = await generate('j6', { prompt: '' })
    expect(none.get('error')).toBe('Give a prompt')
    expect(h.calls).toHaveLength(0)
  })
})

describe('LLM → JSON system prompt', () => {
  it('an empty wired System leaves the typed one', async () => {
    h.reply = '{"mood": "calm", "color": "#00ff00", "speed": 0.1}'
    await generate('j9', { prompt: 'a pond', system: 'Answer as a pirate' }, { system: '' })
    expect(h.calls[0].messages.find((m) => m.role === 'system')?.content).toContain('Answer as a pirate')
  })
})
