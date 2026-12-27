/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories on a scripted network,
 * recorded by tests/unit/vectors/net.test.ts for the native replay. Replies stream from an AI
 * Endpoint connection's handle (`chatText`, `chatEnd`, `chatFail`); the shape is sent with the
 * request, and the reply is read leniently and checked against it when it ends.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const BASE = { engine: 'endpoint', endpoint: 'ai', prompt: 'A mood for rain', system: '', maxTokens: 256, temperature: 0.3 }

/** A frame: what happened before it, its inputs, and control changes from BASE. */
const at = (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}): Step => ({
  inputs,
  controls: { ...BASE, ...controls },
  net,
})
const ai: NetEvent = { conn: 'ai', protocol: 'ai-endpoint', status: 'connected' }
/** Reply n says `text` and ends. */
const says = (n: number, text: string): NetEvent[] => [{ chatText: n, text }, { chatEnd: n }]

/** Press, then reply n says `text`: two frames, then one to let go. */
const ask = (n: number, text: string, controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}): Step[] => [
  at([], { trigger: 1, ...inputs }, controls),
  at(says(n, text), { trigger: 0, ...inputs }, controls),
  at([], {}, controls),
]

const SCHEMA = JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Look',
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 40 },
    hue: { type: 'integer', default: 0 },
    tags: { type: 'array', items: { type: 'string', pattern: '^[a-z]+$' }, minItems: 1 },
    mode: { enum: ['day', 'night'] },
    level: { anyOf: [{ type: 'number' }, { type: 'null' }] },
  },
  required: ['title', 'hue', 'mode'],
})

export default defineVectors({
  net: [
    // The example shape: a reply streamed in chunks, then replies in fences, after a think block,
    // with a trailing comma, cut off, a field missing (JSON holds the last good object), not an
    // object at all, no JSON, empty.
    [
      at([ai], { trigger: 1 }),
      at([{ chatText: 0, text: '{"mood": "grey", ' }]),
      at([{ chatText: 0, text: '"color": "#778899", "speed": 0.2}' }]),
      at([{ chatEnd: 0 }]),
      at([]),
      ...ask(1, 'Here:\n```json\n{"mood": "wet", "color": "#123", "speed": 1}\n```'),
      ...ask(2, '<think>{"mood": 1}</think>{"mood": "calm", "color": "red", "speed": 3,}'),
      ...ask(3, '{"mood": "cut", "color": "blue", "speed": 0.5, "extra": "unfinish'),
      ...ask(4, '{"mood": "half", "speed": "fast"}'),
      ...ask(5, '[1, 2, 3]'),
      ...ask(6, 'I would rather not.'),
      ...ask(7, '  \n '),
      ...ask(8, ''),
      ...ask(9, 'noise {"a": {"mood": "inner", "color": "x", "speed": 2}} trailing } {'),
    ],
    // A JSON Schema: the keywords grammars refuse are dropped (a property called "title" stays);
    // integers, enums, anyOf, array items; then examples with nested objects and arrays, a field
    // called "type" that names no JSON type, "type": [] and "items": null (which read as schemas).
    [
      at([ai], { trigger: 1 }, { shape: SCHEMA }),
      at(says(0, '{"title": "Dusk", "hue": 210, "tags": ["blue", "cold"], "mode": "night", "level": null}'), {}, { shape: SCHEMA }),
      at([], {}, { shape: SCHEMA }),
      ...ask(1, '{"title": 5, "hue": 2.5, "tags": ["ok", 3], "mode": "noon", "level": "high"}', { shape: SCHEMA }),
      ...ask(2, '{"hue": 1}', { shape: SCHEMA }),
      ...ask(3, '{"a": {"b": [1, 2]}, "c": [{"d": true}], "e": null}', { shape: '{"a": {"b": [0]}, "c": [{"d": false}], "e": null}' }),
      ...ask(4, '{"a": {"b": ["x"]}, "c": [], "e": 0}', { shape: '{"a": {"b": [0]}, "c": [{"d": false}], "e": null}' }),
      ...ask(5, '{"type": "storm", "n": 2}', { shape: '{"type": "storm", "n": 1}' }),
      ...ask(6, '{"anything": 1}', { shape: '{"type": []}' }),
      ...ask(7, '[]', { shape: '{"items": null}' }),
      ...ask(8, '{"toString": 1}', { shape: '{"toString": "x", "constructor": 1}' }),
      ...ask(9, '{}', { shape: '{"toString": "x", "constructor": 1}' }),
    ],
    // Shapes that aren't: empty, not JSON, not an object, wired (an object, a number, an empty
    // string); a bad shape pressed while a reply streams leaves it running, unread at its end.
    [
      at([ai], { trigger: 1 }, { shape: '' }),
      at([], { trigger: 0 }, { shape: '{nope' }),
      at([], { trigger: 1 }, { shape: '{nope' }),
      at([], { trigger: 0 }, { shape: '[1]' }),
      at([], { trigger: 1 }, { shape: '[1]' }),
      at([], { trigger: 0, shape: 5 }),
      at([], { trigger: 1, shape: 5 }),
      at([], { trigger: 0, shape: '' }),
      at([], { trigger: 1, shape: '' }),
      at([], { trigger: 0, shape: { x: 1 } }),
      at([], { trigger: 1, shape: { x: 1 } }),
      at(says(0, '{"x": 2}'), { trigger: 0 }),
      at([], { trigger: 1 }),
      at([{ chatText: 1, text: '{"mood"' }], { trigger: 0 }, { shape: 'oops' }),
      at([], { trigger: 1 }, { shape: 'oops' }),
      at(says(1, ': "a", "color": "b", "speed": 1}'), { trigger: 0 }, { shape: 'oops' }),
      at([], { trigger: 0 }, { shape: 'oops' }),
    ],
    // Its request: the system prompt wired (trimmed), wired empty (the typed one stays), Max
    // Tokens and Temperature read as numbers, or their defaults when unset; no prompt; a second
    // press aborts the first reply; a failure is the error.
    [
      at([ai], { trigger: 1, system: '  Be terse  ' }, { maxTokens: '100', temperature: '0.9' }),
      at([], { trigger: 0 }),
      at([], { trigger: 1, system: '' }, { system: ' Typed ', maxTokens: 'lots', temperature: 12.7 }),
      at(says(0, '{"stale": true}'), { trigger: 0 }),
      at([], { trigger: 1, prompt: '' }),
      at([], { trigger: 0 }),
      at([], { trigger: 1 }, { prompt: '' }),
      at([{ chatText: 1, text: '{"mood": ' }], { trigger: 0 }),
      at([{ chatFail: 1, error: 'http 400 from api.test: response_format is not supported' }]),
      at([]),
      ...ask(2, '{"mood": "ok", "color": "ok", "speed": 1}', { maxTokens: 12.7 }),
      // Max Tokens and Temperature unset (a flow saved before they were): their defaults.
      ...ask(3, '{"mood": "ok", "color": "ok", "speed": 2}', { maxTokens: undefined, temperature: undefined }),
    ],
    // A shape with a `__proto__` key: as JSON.parse reads it, then made a schema (its properties
    // object takes the key as its prototype).
    [
      at([ai], { trigger: 1 }, { shape: '{"__proto__": {"type": "array"}, "a": 1}' }),
      at(says(0, '{"a": 2}'), { trigger: 0 }, { shape: '{"__proto__": {"type": "array"}, "a": 1}' }),
      at([], {}, { shape: '{"__proto__": {"type": "array"}, "a": 1}' }),
    ],
    // No endpoint, Chrome's model (none), this GPU (no WebGPU); a reply finishing while another
    // engine is chosen is read when the endpoint is chosen again.
    [
      at([ai], { trigger: 1 }, { endpoint: '' }),
      at([], { trigger: 0 }, { engine: 'chrome' }),
      at([], { trigger: 1 }, { engine: 'chrome' }),
      at([], { trigger: 0 }, { engine: 'gpu' }),
      at([], { trigger: 1 }, { engine: 'gpu' }),
      at([], { trigger: 0 }, { engine: 'gpu' }),
      at([], { trigger: 1 }),
      at(says(0, '{"mood": "m", "color": "c", "speed": 0}'), { trigger: 0 }, { engine: 'gpu' }),
      at([], { trigger: 0 }),
      at([], { trigger: 0 }),
    ],
    // Stop mid-reply: what had come is read as it is (cut off, so no whole object; then an object
    // that had all of its fields), and what comes late goes nowhere.
    [
      at([ai], { trigger: 1 }),
      at([{ chatText: 0, text: '{"mood": "cut' }], { trigger: 0 }),
      { ...at([]), action: 'stop' },
      at(says(0, '", "color": "x", "speed": 1}')),
      at([], { trigger: 1 }),
      at([{ chatText: 1, text: '{"mood": "ok", "color": "x", "speed": 1}' }], { trigger: 0 }),
      { ...at([]), action: 'stop' },
      at([]),
    ],
  ],
})
