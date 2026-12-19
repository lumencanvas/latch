/**
 * Replies streamed through the AI Endpoint adapter, recorded by tests/unit/vectors/adapters.test.ts
 * on the real adapter with a scripted `fetch` (what each request sent, what the reply yielded, how
 * it ended) for the native port, which runs the same chat code (aiEndpointChat.ts) in QuickJS
 * behind its own `fetch` (native/crates/latch-code). Bodies arrive in the chunks given, so lines
 * and characters split across reads.
 */
import type { AiEndpointCase, ChatReplyScript } from '../../../../../tests/helpers/vectorFormat'

const ollama = { api: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'gemma4:e4b' } as const
const hosted = { api: 'openai', baseUrl: 'https://api.test/v1/', model: 'big', apiKey: 'sk-secret-1234' } as const
const claude = { api: 'anthropic', baseUrl: 'http://localhost:11434/v1', model: 'claude-x', apiKey: 'ak-secret' } as const
const proxied = { api: 'anthropic', baseUrl: 'https://proxy.test/v1/', model: 'claude-x' } as const

const user = (content: string) => [{ role: 'user', content }]
const opts = { maxTokens: 512, temperature: 0.7 }

/** An OpenAI-style stream: each delta as one `data:` event, then `[DONE]`. */
const oai = (...deltas: Array<Record<string, unknown>>): string[] => [
  ...deltas.map((d) => `data: ${JSON.stringify(d)}\n\n`),
  'data: [DONE]\n\n',
]
const delta = (content: string, extra: Record<string, unknown> = {}) => ({ choices: [{ delta: { content }, ...extra }] })
const ok = (chunks: Array<string | number[]>): ChatReplyScript => ({ status: 200, chunks })
/** Anthropic's events, each `event:` and `data:`. */
const ant = (...events: Array<Record<string, unknown>>): string[] =>
  events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`)

const SCHEMA = { type: 'object', properties: { mood: { type: 'string' } }, required: ['mood'] }

export const cases: AiEndpointCase[] = [
  {
    name: 'a reply streamed, with usage',
    config: ollama,
    turns: [{
      messages: [{ role: 'system', content: 'Be brief' }, { role: 'user', content: 'Hi' }],
      opts,
      replies: [ok(oai(delta('Hel'), delta('lo'), delta(' there', { finish_reason: 'stop' }), { choices: [], usage: { prompt_tokens: 9, completion_tokens: 3 } }))],
    }],
  },
  {
    name: 'lines and a character split across reads, CRLF, comments, other events',
    config: ollama,
    turns: [{
      messages: user('Café?'),
      opts,
      replies: [ok([
        ': keep-alive\r\n\r\ndata: {"choices":[{"delta":{"content":"Caf',
        [0xc3],
        [0xa9, 0x20, 0xe2, 0x98],
        [0x95, 0x22, 0x7d, 0x7d, 0x5d, 0x7d, 0x0d, 0x0a, 0x0d, 0x0a],
        'event: ping\ndata: {"choices":[{"delta":{"content":" ok"}}]}\n\n',
        'data: not json\n\ndata: {"choices":[{"delta":{}}]}\n\ndata: {"choices":[{"delta":{"content":"!"}',
        ',"finish_reason":"length"}]}\n\n',
        'data: [DONE]\n\n',
      ])],
    }],
  },
  {
    name: 'bytes that are not UTF-8, one split across reads',
    config: ollama,
    turns: [{
      messages: user('x'),
      opts,
      replies: [ok(['data: {"choices":[{"delta":{"content":"a', [0xff, 0xe2, 0x41, 0xe0], [0x80, 0x42, 0xf0, 0x9f], [0x98], [0x80, 0xc0, 0xaf], '"}}]}\n\n', 'data: [DONE]\n\n'])],
    }],
  },
  {
    name: 'reasoning, think tags split across chunks, markers',
    config: ollama,
    turns: [{
      messages: user('Think'),
      opts,
      replies: [ok(oai(
        { choices: [{ delta: { reasoning_content: 'Let me see.' } }] },
        { choices: [{ delta: { reasoning: ' Hmm.' } }] },
        delta('<thi'),
        delta('nk>inner</th'),
        delta('ink>Answer<|im_end|> done <'),
        delta('think>left open'),
      ))],
    }],
  },
  {
    name: 'tool calls in pieces',
    config: hosted,
    turns: [{
      messages: user('Weather?'),
      opts,
      replies: [ok(oai(
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'get_', arguments: '{"ci' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'weather', arguments: 'ty":"Oslo"}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      ))],
    }],
  },
  {
    name: 'a byte-order mark split across reads, then one in an error page',
    config: ollama,
    turns: [
      { messages: user('x'), opts, replies: [ok([[0xef, 0xbb], [0xbf], ...oai(delta('\ufeffkept'))])] },
      { messages: user('y'), opts, replies: [{ status: 500, chunks: [[0xef, 0xbb, 0xbf], 'oops'] }] },
    ],
  },
  {
    name: 'an error in the stream',
    config: ollama,
    turns: [{ messages: user('x'), opts, replies: [ok(['data: {"choices":[{"delta":{"content":"so far"}}]}\n\n', 'data: {"error":{"message":"model crashed"}}\n\n'])] }],
  },
  {
    name: 'a refusal that echoes the key',
    config: hosted,
    turns: [{ messages: user('x'), opts, replies: [{ status: 401, chunks: ['{"error":"bad key sk-secret-1234", ', '"hint":"check sk-secret-1234"}'] }] }],
  },
  {
    name: 'no server',
    config: ollama,
    turns: [{ messages: user('x'), opts, replies: [{ fail: 'Failed to fetch' }] }],
  },
  {
    name: 'a refused schema falls back to words, and stays off for the connection',
    config: ollama,
    turns: [
      {
        messages: [{ role: 'system', content: 'JSON please' }, { role: 'user', content: 'mood?' }],
        opts: { maxTokens: 256, temperature: 0.3, schema: SCHEMA },
        replies: [{ status: 400, chunks: ['{"error":"response_format is not supported"}'] }, ok(oai(delta('{"mood": "calm"}')))],
      },
      {
        messages: user('again?'),
        opts: { maxTokens: 256, temperature: 0.3, schema: SCHEMA },
        replies: [ok(oai(delta('{"mood": "wet"}')))],
      },
    ],
  },
  {
    name: 'a schema sent and kept; a 400 not about it is an error',
    config: hosted,
    turns: [
      { messages: user('mood?'), opts: { maxTokens: 256, temperature: 0.3, schema: SCHEMA }, replies: [ok(oai(delta('{"mood": "grey"}')))] },
      { messages: user('long'), opts: { maxTokens: 256, temperature: 0.3, schema: SCHEMA }, replies: [{ status: 400, chunks: ['context length exceeded'] }] },
    ],
  },
  {
    name: 'a body that ends without a blank line or [DONE]',
    config: ollama,
    turns: [{ messages: user('x'), opts: { maxTokens: Number.NaN, temperature: '0.5' }, replies: [ok(['data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: {"choices":[{"delta":{"content":"b"}}]}'])] }],
  },
  {
    name: "Anthropic's Messages API on its own URL, with thinking",
    config: claude,
    turns: [{
      messages: [{ role: 'assistant', content: 'dropped' }, { role: 'system', content: 'One' }, { role: 'system', content: 'Two' }, { role: 'user', content: 'a' }, { role: 'user', content: 'b' }],
      opts,
      replies: [ok(ant(
        { type: 'message_start', message: { usage: { input_tokens: 12 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'mull' } },
        { type: 'content_block_start', index: 1, content_block: { type: 'text' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Yes' } },
        { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 7 } },
        { type: 'message_stop' },
      ))],
    }],
  },
  {
    name: 'Anthropic through a proxy: a tool call, then an error event',
    config: proxied,
    turns: [
      {
        messages: user('use a tool'),
        opts: { maxTokens: 100 },
        replies: [ok(ant(
          { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'look' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"at":' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '1}' } },
          { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        ))],
      },
      { messages: user('again'), opts: { maxTokens: 100 }, replies: [ok(ant({ type: 'error', error: { message: 'overloaded' } }))] },
    ],
  },
]
