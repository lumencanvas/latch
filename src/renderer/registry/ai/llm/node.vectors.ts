/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories on a scripted network,
 * recorded by tests/unit/vectors/net.test.ts for the native replay. Your endpoint streams through
 * an AI Endpoint connection's handle, whose replies the stories script (`chatText`, `chatEnd`,
 * `chatFail`); this GPU and Chrome's built-in model are what a host without them reports (no
 * WebGPU, no Prompt API), as natively. A picture for the endpoint's vision model goes as a JPEG
 * (named by its read) with the prompt, one answer rather than a stream.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const BASE = { engine: 'endpoint', endpoint: 'ai', prompt: 'Write a haiku', system: '', maxTokens: 512, temperature: 0.7 }

/** A frame: what happened before it, its inputs, and control changes from BASE. */
const at = (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}): Step => ({
  inputs,
  controls: { ...BASE, ...controls },
  net,
})
const ai: NetEvent = { conn: 'ai', protocol: 'ai-endpoint', status: 'connected' }
const text = (n: number, t: string): NetEvent => ({ chatText: n, text: t })
const cam = { $texture: 'cam' }
const big = { $texture: 'big' }

export default defineVectors({
  net: [
    // A reply streams in over frames (several chunks in one frame join); think and tool events
    // show nothing; Done pulses once at the end, and the text stays.
    [
      at([ai], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([text(0, 'Cold')], { trigger: 1 }),
      at([text(0, ' rain'), text(0, ' on the roof')], { trigger: 0 }),
      at([{ chatEvent: 0, event: { type: 'think', text: 'hmm' } }]),
      at([{ chatEvent: 0, event: { type: 'tool', calls: [{ name: 'x', arguments: '{}' }] } }, text(0, '\n')]),
      at([{ chatEnd: 0 }]),
      at([]),
      at([], { trigger: 1 }, { prompt: '' }),
      at([], { trigger: 0 }),
    ],
    // A system prompt (typed, then wired over it), a wired prompt (0 is a prompt, '' isn't), Max
    // Tokens floored or not a number, a non-picture Image ignored; a second press aborts the
    // reply in flight, whose later text goes nowhere.
    [
      at([ai], { trigger: 1 }, { system: 'Be brief', maxTokens: 64.9, temperature: 0.2 }),
      at([text(0, 'one')], { trigger: 0 }),
      at([], { trigger: 1, system: 'Be kind', prompt: 0, image: 'not a picture' }, { maxTokens: '300' }),
      at([text(0, 'stale'), text(1, 'two')], { trigger: 0 }),
      at([], { trigger: 1, prompt: '' }),
      at([text(1, ' more')], { trigger: 0 }),
      at([], { trigger: 1 }, { maxTokens: 'lots', temperature: undefined }),
      at([{ chatEnd: 1 }, text(2, 'three')]),
      at([{ chatEnd: 2 }]),
      at([], { trigger: 1 }, { maxTokens: undefined, temperature: '0.5' }),
      at([{ chatEnd: 3 }]),
    ],
    // A failure shows on the error output with the text so far; a new press clears it.
    [
      at([ai], { trigger: 1 }),
      at([text(0, 'Half')]),
      at([{ chatFail: 0, error: 'http 500 from localhost:11434: model not found' }]),
      at([]),
      at([], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([{ chatEnd: 1 }]),
      at([]),
    ],
    // No endpoint chosen, one the store hasn't, one that isn't an AI Endpoint; then it appears.
    [
      at([{ conn: 'mq', protocol: 'mqtt', status: 'connected' }], { trigger: 1 }, { endpoint: '' }),
      at([], { trigger: 0 }, { endpoint: '' }),
      at([], { trigger: 1 }, { endpoint: 'nowhere' }),
      at([], { trigger: 0 }, { endpoint: 'mq' }),
      at([], { trigger: 1 }, { endpoint: 'mq' }),
      at([{ conn: 'ai', protocol: 'ai-endpoint', status: 'disconnected' }], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([text(0, 'ok'), { chatEnd: 0 }], { trigger: 0 }),
    ],
    // Chrome's built-in model: there is none, so Supported is false and a press says why. This
    // GPU: a press loads, then finds no WebGPU. Switching engines mid-reply reads the engine now
    // chosen; switching back finds the reply where it got to.
    [
      at([ai], { trigger: 0 }, { engine: 'chrome' }),
      at([], { trigger: 1 }, { engine: 'chrome' }),
      at([], { trigger: 0 }, { engine: 'chrome' }),
      at([], { trigger: 1 }, { engine: 'gpu' }),
      at([], { trigger: 0 }, { engine: 'gpu' }),
      at([], { trigger: 1 }, { engine: 'gpu', model: 'not-a-model' }),
      at([], { trigger: 0 }, { engine: 'endpoint' }),
      at([], { trigger: 1 }, { engine: 'endpoint' }),
      at([text(0, 'mid')], { trigger: 0 }, { engine: 'gpu' }),
      at([text(0, 'way')], { trigger: 0 }, { engine: 'something' }),
      at([{ chatEnd: 0 }], { trigger: 0 }, { engine: 'endpoint' }),
      at([], { trigger: 0 }, { engine: 'endpoint' }),
    ],
    // A picture: asked about with the prompt and the system prompt, Loading until the whole
    // answer comes; a second press aborts the ask in flight; a failure; a big picture is sent at
    // most 1024 px; Stop with an ask out aborts it.
    [
      at([ai, { texture: ['cam', 8, 4] }], { trigger: 1, image: cam }, { system: 'Be brief' }),
      at([text(0, 'A cat')], { trigger: 0, image: cam }),
      at([text(0, ' sits'), { chatEnd: 0 }], { trigger: 0, image: cam }),
      at([], { trigger: 1, image: cam }),
      at([], { trigger: 0, image: cam }),
      at([text(1, 'late')], { trigger: 1, image: cam }),
      at([{ chatFail: 2, error: 'The endpoint answered 400: no vision' }], { trigger: 0, image: cam }),
      at([{ texture: ['big', 3000, 1500] }], { trigger: 1, image: big }, { maxTokens: 40.5 }),
      { ...at([], { trigger: 0, image: big }), stop: true },
      at([], { trigger: 0, image: big }),
    ],
    // Stop: before anything runs; mid-reply (Done, its text so far kept, what comes late goes
    // nowhere); with a picture's answer out; on this GPU; and with Generate in the same frame, which
    // starts anew.
    [
      { ...at([ai], { trigger: 0 }), action: 'stop' },
      at([], { trigger: 1 }),
      at([text(0, 'Half a')], { trigger: 0 }),
      { ...at([]), action: 'stop' },
      at([text(0, ' haiku')]),
      { ...at([]), action: 'stop' },
      at([{ texture: ['cam', 8, 4] }], { trigger: 1, image: cam }),
      { ...at([text(1, 'A cat')], { trigger: 0, image: cam }), action: 'stop' },
      at([], { trigger: 0 }),
      at([], { trigger: 1 }, { engine: 'gpu' }),
      { ...at([], { trigger: 0 }, { engine: 'gpu' }), action: 'stop' },
      at([], { trigger: 1 }),
      { ...at([text(2, 'old')], { trigger: 0 }), action: 'stop' },
      { ...at([], { trigger: 1 }), action: 'stop' },
      at([text(3, 'new'), { chatEnd: 3 }], { trigger: 0 }),
    ],
  ],
})
