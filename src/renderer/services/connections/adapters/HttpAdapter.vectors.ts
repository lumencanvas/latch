/**
 * Calls into the HTTP adapter, recorded with what it sent and what it gave back by
 * tests/unit/vectors/adapters.test.ts for the native port (native/crates/latch-net/src/http_conn.rs).
 */
import type { AdapterCase, AdapterReply } from '../../../../../tests/helpers/vectorFormat'

const templates = [
  { id: 'getUser', name: 'Get user', method: 'GET', path: '/users/{{id}}', headers: { 'X-Trace': 'trace-{{trace}}' } },
  { id: 'create', name: 'Create', method: 'POST', path: 'users', bodyTemplate: '{"name": "{{name}}", "age": {{age}}}' },
  { id: 'note', name: 'Note', method: 'PUT', path: '/notes/{{id}}', bodyTemplate: 'note: {{text}}' },
  { id: 'same', name: 'Same origin', method: 'GET', path: 'https://API.test/other' },
  { id: 'away', name: 'Elsewhere', method: 'GET', path: 'https://elsewhere.test/x' },
  { id: 'chars', name: 'String params', method: 'GET', path: '/{{length}}/{{1}}' },
  { id: 'inherited', name: 'Inherited', method: 'GET', path: '/{{constructor}}/{{__proto__}}' },
  { id: 'noMethod', name: 'No method', path: '/plain' },
  { id: 'badPath', name: 'Bad path', method: 'GET', path: 5 },
  { id: 'badHeader', name: 'Bad header', method: 'GET', path: '/', headers: { 'X-N': 3 } },
  { id: 'nullPath', name: 'Null path', method: 'GET', path: null },
  {
    id: 'search', name: 'Search', method: 'POST', path: '/search/{{kind}}?limit={{limit}}', headers: { 'X-Lang': '{{lang}}' }, bodyTemplate: '{"q": "{{q}}", "opts": {{opts}}}',
    parameters: [
      { name: 'q', type: 'string', required: true }, { name: 'limit', type: 'number', default: '10' }, { name: 'lang', type: 'string', default: 'en', required: true },
      { name: 'opts', type: 'json', default: { deep: true } }, { name: 'kind', type: 'string', required: false },
    ],
  },
  { id: 'emptyDefault', name: 'Empty default', method: 'GET', path: '/{{a}}', parameters: [{ name: 'a', type: 'string', default: '', required: true }] },
  { id: 'nullParameters', name: 'Null parameters', method: 'GET', path: '/{{a}}', parameters: null },
]
const api = {
  id: 'api', protocol: 'http', baseUrl: 'https://api.test/v1/', timeout: 5000,
  headers: { Authorization: 'Bearer t', 'X-App': 'latch' }, templates,
}
const bare = { id: 'bare', protocol: 'http', baseUrl: 'https://bare.test' }

const req = (request: Record<string, unknown>, reply?: AdapterReply, config: Record<string, unknown> = api): AdapterCase => ({ config, call: { request }, reply })
const tpl = (id: unknown, params?: unknown, overrides?: unknown, reply?: AdapterReply): AdapterCase => ({ config: api, call: { template: [id, params, overrides] }, reply })
const json = (body: unknown, status = 200): AdapterReply => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

export const cases: AdapterCase[] = [
  // Not connected: refused before anything else, but a missing template is found missing first.
  { config: api, connected: false, call: { request: { path: '/x' } } },
  { config: api, connected: false, call: { template: ['getUser', { id: 1 }] } },
  { config: api, connected: false, call: { template: ['nope'] } },

  // URLs: base and path joined with one slash; absolute paths kept, the connection's headers only
  // for its own origin.
  req({ method: 'GET', path: '/users' }, json([{ id: 1 }])),
  req({ method: 'GET', path: 'users' }, json([]), bare),
  req({ method: 'GET', path: '/' }, json(null), bare),
  req({}, { status: 200, body: 'root' }),
  req({ path: 'https://api.test/v1/x' }),
  req({ path: 'HTTPS://api.test:443/x' }),
  req({ path: 'https://elsewhere.test/', headers: { Mine: '1' } }),
  req({ path: 'http://api.test/x' }),
  req({ path: 5 }),
  req({ path: ['a', 'b'] }),
  req({ path: '/x' }, undefined, { ...bare, baseUrl: undefined }),
  req({ path: '/x' }, undefined, { ...bare, baseUrl: 7 }),
  req({ path: 'https://ok.test/x' }, undefined, { ...bare, baseUrl: 7 }),

  // Headers and bodies.
  req({ method: 'POST', path: '/p', body: { a: 1 } }, json({ made: true }, 201)),
  req({ method: 'POST', path: '/p', body: 'plain', headers: { 'Content-Type': 'text/plain' } }),
  req({ method: 'POST', path: '/p', body: { x: 1 }, headers: { 'Content-Type': '' } }),
  req({ method: 'POST', path: '/p', body: { x: 1 } }, undefined, { ...bare, headers: { 'Content-Type': 'text/csv' } }),
  req({ method: 'GET', path: '/p', body: { a: 1 } }),
  req({ method: 'get', path: '/p', body: 'sent anyway' }),
  req({ method: 'DELETE', path: '/p', body: 0 }),
  req({ method: 'PATCH', path: '/p', body: true }),
  req({ method: 'PUT', path: '/p', body: [1, 'two'] }),
  req({ path: '/p', headers: 'ab' }),
  req({ path: '/p', headers: [9, 8], body: 'x' }),
  req({ path: '/p', headers: { 2: 'two', b: 'B', 1: 'one', Authorization: 'mine' } }),
  req({ path: '/p' }, undefined, { ...bare, timeout: '2500' }),
  req({ path: '/p' }, undefined, { ...bare, timeout: null }),

  // Replies.
  req({ path: '/r' }, { status: 404, contentType: 'text/html', body: '<h1>Not here</h1>' }),
  req({ path: '/r' }, json({ why: 'down' }, 503)),
  req({ path: '/r' }, { status: 200, contentType: 'application/json', body: '{"broken": ' }),
  req({ path: '/r' }, { status: 201, contentType: 'application/json; charset=utf-8', body: '"made"' }),
  req({ path: '/r' }, { status: 200, contentType: 'text/plain', body: '{"looks":"like json"}' }),
  req({ path: '/r' }, { status: 204, body: '' }),
  req({ path: '/r' }, { status: 299, body: 'edge' }),
  req({ path: '/r' }, { status: 300, body: 'moved' }),
  req({ path: '/r' }, { fail: 'Failed to fetch' }),
  req({ path: '/r' }, { timeout: true }),

  // Templates: placeholders in path, headers and body.
  tpl('getUser', { id: 7, trace: 't1' }, undefined, json({ id: 7 })),
  tpl('getUser', {}),
  tpl('getUser', { id: { a: [1] }, trace: null }),
  tpl('getUser', { id: 'x' }, { headers: { 'X-Trace': 'over', Extra: 'e' } }),
  tpl('getUser', { id: 1 }, { headers: 'zz' }),
  tpl('getUser', { id: 1 }, { headers: undefined, body: undefined }),
  tpl('create', { name: 'Ada', age: 36 }, undefined, json({ ok: 1 }, 201)),
  tpl('create', { name: 'Ada' }),
  tpl('create', { name: 'Ada', age: 36 }, { body: { custom: true } }),
  tpl('create', { name: 'Ada', age: 36 }, { body: null }),
  tpl('create', { name: 'Ada', age: 36 }, { headers: { X: 'y' }, body: undefined }),
  tpl('note', { id: 3, text: 'hello {{id}}' }),
  tpl('same', {}),
  tpl('away', {}),
  tpl('chars', 'abc'),
  tpl('chars', [5, 6]),
  tpl('chars', 42),
  tpl('inherited', {}),
  tpl('inherited', { constructor: 'mine' }),
  tpl('noMethod', {}),
  // Parameters: the template's own value for one not given, and a required one that has neither.
  tpl('search', { q: 'cats' }),
  tpl('search', { q: 'cats', limit: 3, lang: 'fr', opts: [1], kind: 'all' }),
  tpl('search', { q: 'cats', limit: null, lang: undefined, opts: false }),
  tpl('search', { q: 'cats', lang: '' }),
  tpl('search', { limit: 5 }),
  tpl('search', { q: '' }),
  tpl('search', { q: 0 }),
  tpl('search', { q: [] }),
  tpl('search'),
  tpl('emptyDefault', {}),
  tpl('emptyDefault', { a: 'x' }),
  tpl('nullParameters', {}),

  tpl('getUser'),
  tpl('missing', {}),
  tpl(5, {}),
  tpl('badPath', {}),
  tpl('badHeader', {}),
  tpl('nullPath', {}),
  { config: bare, call: { template: ['x'] } },
  { config: { ...bare, templates: null }, call: { template: ['x'] } },
  { config: { ...bare, templates: {} }, call: { template: ['x'] } },
  { config: { ...bare, templates: [null] }, call: { template: ['x'] } },
  { config: { ...bare, templates: [{ id: 'a', method: 'GET', path: '/a' }, { id: 'a', method: 'POST', path: '/b' }] }, call: { template: ['a'] } },
]
