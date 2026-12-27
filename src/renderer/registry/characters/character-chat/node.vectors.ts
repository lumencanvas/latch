/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories on a scripted network,
 * recorded by tests/unit/vectors/net.test.ts for the native replay. Cards are fetched (a URL, or a
 * library file's), read by the card library's wasm core (the crate native links), and replies
 * stream through an AI Endpoint connection the stories script; this GPU and Chrome's built-in
 * model are what a host without them reports. Remember needs the node in a flow, which no story
 * puts it in: its memory (IndexedDB and an embedding model) isn't native.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'
import { characterLib } from '@latch/engine-ts/nodes/characters/character-chat'

const BOXY = '/samples/boxy-card.json'
const BASE = { engine: 'endpoint', endpoint: 'ai', file: null, url: BOXY, user: 'Ann', remember: false, message: '', maxTokens: 256, temperature: 0.8 }

/** A frame: what happened before it, its inputs, and control changes from BASE. */
const at = (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}, more: Partial<Step> = {}): Step => ({
  inputs,
  controls: { ...BASE, ...controls },
  net,
  ...more,
})
const ai: NetEvent = { conn: 'ai', protocol: 'ai-endpoint', status: 'connected' }
const text = (n: number, t: string): NetEvent => ({ chatText: n, text: t })
const boxy = (n: number): NetEvent => ({ respond: n, status: 200, contentType: 'application/json', file: 'public/samples/boxy-card.json' })
const json = (n: number, card: unknown): NetEvent => ({ respond: n, status: 200, contentType: 'application/json', body: JSON.stringify(card) })

/** A V2 card with every part of the prompt, and a lorebook of each kind of key. */
const LORE_CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: '  Wren ',
    description: '{{char}} keeps a lighthouse.',
    personality: 'patient, dry',
    scenario: '<USER> visits <BOT> at dusk.',
    first_mes: '  Evening, {{ user }}.  ',
    mes_example: '<START>\n{{user}}: hi\n{{char}}: Mind the steps.\n<start>\n{{char}}: Tea?',
    system_prompt: 'Keep it short. {{original}}',
    post_history_instructions: 'Never break character.',
    alternate_greetings: [],
    tags: [],
    creator: '',
    character_version: '',
    creator_notes: '',
    extensions: {},
    character_book: {
      scan_depth: 2,
      token_budget: 30,
      extensions: {},
      entries: [
        { keys: ['lamp', 'light'], content: 'The lamp is {{char}}’s oldest friend.', enabled: true, insertion_order: 2, extensions: {} },
        { keys: ['/s(ea|hip)s?\\b/i'], content: 'Ships pass at night.', enabled: true, insertion_order: 1, use_regex: true, extensions: {} },
        { keys: ['(a+)+$'], content: 'A slow key.', enabled: true, insertion_order: 0, use_regex: true, extensions: {} },
        { keys: ['(?=x)x', 'storm'], content: 'Storms come from the west.', enabled: true, insertion_order: 3, use_regex: true, extensions: {} },
        { keys: ['Tea'], content: 'Tea is always on.', enabled: true, insertion_order: 1, priority: 5, case_sensitive: true, extensions: {} },
        { keys: ['tea'], secondary_keys: ['cold'], selective: true, content: 'Cold tea is a crime.', enabled: true, insertion_order: 1, priority: 9, extensions: {} },
        { keys: [], content: 'Always: the bell.', enabled: true, constant: true, insertion_order: 0, extensions: {} },
        { keys: ['lamp'], content: 'Disabled.', enabled: false, insertion_order: 0, extensions: {} },
        { keys: ['  '], content: 'An empty key.', enabled: true, insertion_order: 0, extensions: {} },
      ],
    },
  },
}

/** A V1 card: the fields at the top, no spec. */
const V1 = { name: '', description: 'An old card.', personality: '', scenario: '', first_mes: 'Hello <USER>!', mes_example: '' }

/** CRC-32 (PNG's), for the PNG card's chunks. */
function crc32(bytes: Uint8Array): number {
  let c = ~0
  for (const b of bytes) {
    c ^= b
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return ~c >>> 0
}

/** A 1×1 PNG carrying `card` in a `chara` tEXt chunk (base64 JSON), as character apps write it. */
function pngCard(card: unknown): number[] {
  const chunk = (type: string, data: Uint8Array) => {
    const td = new Uint8Array([...new TextEncoder().encode(type), ...data])
    const out = new Uint8Array(12 + data.length)
    const v = new DataView(out.buffer)
    v.setUint32(0, data.length)
    out.set(td, 4)
    v.setUint32(8 + data.length, crc32(td))
    return [...out]
  }
  const ihdr = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])
  // One row: filter 0 and a pixel, in a stored zlib block.
  const raw = [0, 255, 0, 0, 255]
  const adler = (() => {
    let a = 1, b = 0
    for (const x of raw) {
      a = (a + x) % 65521
      b = (b + a) % 65521
    }
    return ((b << 16) | a) >>> 0
  })()
  const idat = new Uint8Array([0x78, 0x01, 1, raw.length, 0, ~raw.length & 0xff, 0xff, ...raw, adler >>> 24, (adler >>> 16) & 255, (adler >>> 8) & 255, adler & 255])
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(card))))
  const text = new TextEncoder().encode(`chara\0${b64}`)
  return [137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', ihdr), ...chunk('tEXt', text), ...chunk('IDAT', idat), ...chunk('IEND', new Uint8Array())]
}

const send = (message: string, inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}, net: NetEvent[] = []): Step =>
  at(net, { send: 1, ...inputs }, { message, ...controls })
const idle = (net: NetEvent[] = [], controls: Record<string, unknown> = {}): Step => at(net, { send: 0 }, controls)

export default defineVectors({
  prepare: () => characterLib(),
  net: [
    // Boxy: the card loads (its greeting is the reply, Done fires once), a message brings in the
    // lorebook's hat entry, the reply streams and is cleaned (its name in front, a turn written
    // for the person); Actions joins the system prompt; a second Send mid-reply ends the first
    // where it got to; Stop keeps what it had; Reset starts over from the greeting.
    [
      at([ai]),
      at([boxy(0)]),
      at(),
      send('Do you have a hat?'),
      idle([text(0, 'Boxy: Yes! It is a box. ')]),
      idle([text(0, '[wave]\nAnn: wow'), { chatEnd: 0 }]),
      idle(),
      send('   '),
      idle(),
      send("Let's play", { actions: 'Tags you may use: [wave] [jump]' }),
      idle([text(1, 'Press Play')]),
      send('Wait, stop', { actions: 'Tags you may use: [wave] [jump]' }, {}, [text(1, ' and')]),
      idle([text(1, ' stale'), text(2, 'Stopping')]),
      at([], { stop: 1, send: 0 }),
      at([text(2, ' never')], { stop: 0 }),
      at([], { reset: 1 }),
      at([], { reset: 0 }),
      send('Hi again', {}, {}, []),
      idle([{ chatFail: 3, error: 'http 500 from localhost:11434: model not found' }]),
      idle(),
    ],
    // No card, then one that fails each way: not found, a fetch that rejects, a file that isn't a
    // card, and a library file the library doesn't have. Send while it loads; a card from the
    // library by id; an endpoint not chosen.
    [
      at([ai], {}, { url: '' }),
      send('hello', {}, { url: '' }),
      idle([], { url: '/cards/missing.json' }),
      idle([{ respond: 0, status: 404, statusText: 'Not Found', body: 'nope' }], { url: '/cards/missing.json' }),
      idle([], { url: 'https://example.com/a.json' }),
      idle([{ fail: 1, error: 'Failed to fetch' }], { url: 'https://example.com/a.json' }),
      idle([], { url: '/cards/bad.json' }),
      idle([json(2, { hello: 'world' })], { url: '/cards/bad.json' }),
      idle([], { url: '/cards/text.json' }),
      idle([{ respond: 3, status: 200, body: 'not json at all' }], { url: '/cards/text.json' }),
      idle([{ asset: ['asset_gone', null] }], { url: '', file: 'asset_gone' }),
      idle([], { url: '', file: 'asset_gone' }),
      idle([{ asset: ['asset_boxy', BOXY] }], { url: '', file: 'asset_boxy' }),
      send('hi', {}, { url: '', file: 'asset_boxy' }),
      idle([], { url: '', file: 'asset_boxy' }),
      idle([boxy(4)], { url: '', file: 'asset_boxy' }),
      send('hi', {}, { url: '', file: 'asset_boxy', endpoint: '' }),
      idle([], { url: '', file: 'asset_boxy' }),
      send('hi', {}, { url: '', file: 'asset_boxy', endpoint: 'nowhere' }),
      idle([], { url: '', file: 'asset_boxy' }),
      send('hi', {}, { url: '', file: 'asset_boxy', user: '  ' }),
      idle([text(0, 'User: hi')], { url: '', file: 'asset_boxy' }),
      idle([text(0, ' there\nUser: no'), { chatEnd: 0 }], { url: '', file: 'asset_boxy' }),
    ],
    // Every part of the prompt and each kind of lorebook key: plain (case and not), a regex in
    // slashes with flags, a backtracking pattern (run in linear time), lookaround (matches
    // nothing), selective with a secondary key, constant, disabled, an empty key; scan depth 2
    // and a 30-token budget. The names fill both macro spellings.
    [
      at([ai], {}, { url: '/cards/wren.json', user: 'Ann' }),
      idle([json(0, LORE_CARD)], { url: '/cards/wren.json' }),
      send('Is the lamp lit? I saw ships.', {}, { url: '/cards/wren.json' }),
      idle([text(0, 'Wren: It is.'), { chatEnd: 0 }], { url: '/cards/wren.json' }),
      send('Tea? A storm, aaaa', {}, { url: '/cards/wren.json' }),
      idle([text(1, 'Tea is on.'), { chatEnd: 1 }], { url: '/cards/wren.json' }),
      send('the tea went cold', {}, { url: '/cards/wren.json' }),
      idle([{ chatEnd: 2 }], { url: '/cards/wren.json' }),
      send('ok', {}, { url: '/cards/wren.json', maxTokens: 99.7, temperature: 'warm' }),
      idle([text(3, 'Fine.'), { chatEnd: 3 }], { url: '/cards/wren.json' }),
      // A V1 card, then a PNG card, read in place of the other.
      idle([], { url: '/cards/v1.json' }),
      idle([json(1, V1)], { url: '/cards/v1.json' }),
      send('hey', {}, { url: '/cards/v1.json', user: 'Bo' }),
      idle([], { url: '/cards/card.png' }),
      idle([{ respond: 2, status: 200, contentType: 'image/png', bytes: pngCard(LORE_CARD) }], { url: '/cards/card.png' }),
      send('ships?', {}, { url: '/cards/card.png' }),
      idle([{ chatEnd: 5 }], { url: '/cards/card.png' }),
    ],
    // Too long for the model: sent again with half of what went, three times, then with only
    // the last message, then said. The exchanges halve in length (32, 16, 8, 4 characters a
    // side), so each half still carries some. A conversation of the message alone says so at
    // once; another error is said as it is.
    [
      at([ai]),
      at([boxy(0)]),
      ...[32, 16, 8, 4].flatMap((n, k) => [send('u'.repeat(n)), idle([text(k, 'r'.repeat(n)), { chatEnd: k }])]),
      send('last'),
      idle([{ chatFail: 4, error: 'Prompt is too long for the context window' }]),
      idle([{ chatFail: 5, error: 'Prompt is too long for the context window' }]),
      idle([{ chatFail: 6, error: 'prompt is too long' }]),
      idle([{ chatFail: 7, error: 'prompt is too long' }]),
      idle([{ chatFail: 8, error: 'prompt is too long' }]),
      idle(),
      at([], { reset: 1 }),
      send('Only this.', { reset: 0 }),
      idle([{ chatFail: 9, error: 'the input is too large' }]),
      send('Again.'),
      idle([{ chatFail: 10, error: 'rate limited: too many requests' }]),
      idle(),
    ],
    // This GPU loads, then finds no WebGPU; Chrome's built-in model isn't there; a Send button
    // press; Stop then Play starts the conversation over (the card read again).
    [
      at([ai], {}, { engine: 'gpu' }),
      at([boxy(0)], {}, { engine: 'gpu' }),
      send('hello', {}, { engine: 'gpu' }),
      idle([], { engine: 'gpu' }),
      send('hello', {}, { engine: 'chrome' }),
      idle([], { engine: 'chrome' }),
      at([], {}, { message: 'pressed' }, { action: 'send' }),
      at([text(0, 'Pressed back')]),
      at([], {}, {}, { stop: true }),
      at([boxy(1)]),
      at(),
    ],
  ],
})
