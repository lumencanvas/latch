/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories on a scripted network,
 * which tests/unit/vectors/net.test.ts records with their traffic for the native replay. Frames
 * are 0.1 s apart unless a step says otherwise; a request's timeout fires on the fake clock.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const BASE = { connectionId: '', templateId: '', url: 'https://api.test/items', method: 'GET', timeout: 30000 }

/** A frame: what happened before it, its inputs, and control changes from BASE. */
const at = (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}): Step => ({
  inputs,
  controls: { ...BASE, ...controls },
  net,
})
const json = (n: number, body: unknown, status = 200): NetEvent => ({ respond: n, status, contentType: 'application/json', body: JSON.stringify(body) })
const api: NetEvent = { conn: 'api', protocol: 'http', status: 'connected' }

export default defineVectors({
  net: [
    // Direct GET: the rising edge fires, a held trigger doesn't; JSON is parsed, other text kept;
    // a status outside 2xx is an error with the response kept.
    [
      at([], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([json(0, { items: [1, 2], ok: true })], { trigger: 1 }),
      at([], { trigger: 1 }),
      at([], { trigger: 0 }),
      at([], { trigger: true }),
      at([{ respond: 1, status: 404, contentType: 'text/html', body: '<h1>Not here</h1>' }], { trigger: false }),
      at([], { trigger: 1 }),
      at([{ respond: 2, status: 204, body: '' }], { trigger: 0 }),
      at([], { trigger: 'yes' }),
      at([], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([{ respond: 3, status: 201, contentType: 'application/json; charset=utf-8', body: '"made"' }], { trigger: 0 }),
    ],
    // A press while a request is in flight is ignored; a failure is shown, the last response
    // kept until then.
    [
      at([], { trigger: 1 }),
      at([json(0, 7)], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([{ fail: 1, error: 'fetch failed' }], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([{ respond: 2, status: 200, contentType: 'application/json', body: '{"broken": ' }], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([{ respond: 3, status: 500, contentType: 'application/json', body: '{"why":"down"}' }], { trigger: 0 }),
    ],
    // Timeouts: the request is aborted when the node's timeout runs out, whatever its type.
    [
      at([], { trigger: 1 }, { timeout: 250 }),
      at([], { trigger: 0 }, { timeout: 250 }),
      at([], { trigger: 0 }, { timeout: 250 }),
      at([], { trigger: 0 }, { timeout: 250 }),
      at([], { trigger: 1 }, { timeout: '150' }),
      at([], { trigger: 0 }, { timeout: '150' }),
      at([], { trigger: 0 }, { timeout: '150' }),
      at([], { trigger: 1 }, { timeout: 1000 }),
      at([json(2, 'in time')], { trigger: 0 }, { timeout: 1000 }),
      at([], { trigger: 0 }, { timeout: 1000 }),
    ],
    // What is sent: headers over the JSON default, in JavaScript's key order; a body only when
    // the method isn't GET or HEAD, as text or as JSON; methods as typed.
    [
      at([], { trigger: 1, headers: { 'X-Key': 'k', 2: 'two', 'Content-Type': 'text/plain' }, body: { a: 1 } }, { method: 'POST' }),
      at([json(0, null)], { trigger: 0 }, { method: 'POST' }),
      at([], { trigger: 1, body: 'raw text' }, { method: 'put' }),
      at([json(1, 1)], { trigger: 0 }, { method: 'put' }),
      at([], { trigger: 1, body: { a: 1 } }, { method: 'GET' }),
      at([json(2, 2)], { trigger: 0 }, { method: 'GET' }),
      at([], { trigger: 1, body: [1, 2] }, { method: 'HEAD' }),
      at([json(3, 3)], { trigger: 0 }, { method: 'HEAD' }),
      at([], { trigger: 1, body: 0, headers: 'ab' }, { method: 'DELETE' }),
      at([json(4, 4)], { trigger: 0 }, { method: 'DELETE' }),
      at([], { trigger: 1, body: true, headers: [9, 8] }, { method: 'PATCH' }),
      at([json(5, 5)], { trigger: 0 }, { method: 'PATCH' }),
      at([], { trigger: 1, url: 'http://plain.test/' }, { url: '' }),
    ],
    // No direct URL and no connection; then a connection: unknown, another protocol, and HTTP
    // ones, inline (the URL as a path) and by template.
    [
      at([], { trigger: 1 }, { url: '/path' }),
      at([], { trigger: 0 }, { url: 'ftp://files.test/' }),
      at([], { trigger: 1 }, { url: 'ftp://files.test/' }),
      at([{ conn: 'mq', protocol: 'mqtt', status: 'connected' }], { trigger: 0 }, { connectionId: 'nowhere' }),
      at([], { trigger: 1 }, { connectionId: 'nowhere' }),
      at([], { trigger: 0 }, { connectionId: 'mq' }),
      at([], { trigger: 1 }, { connectionId: 'mq' }),
      at([api], { trigger: 0 }, { connectionId: 'api', url: '/users' }),
      at([], { trigger: 1, headers: { A: 'b' }, body: { q: 1 } }, { connectionId: 'api', url: '/users', method: 'POST' }),
      at([{ answer: 0, data: { users: ['ada'] } }], { trigger: 0 }, { connectionId: 'api', url: '/users' }),
      at([], { trigger: 1 }, { connectionId: 'api', url: '' }),
      at([{ refuse: 1, error: 'HTTP 503: Service Unavailable' }], { trigger: 0 }, { connectionId: 'api', url: '' }),
      at([], { trigger: 1, params: { id: 3 } }, { connectionId: 'api', templateId: 'getUser' }),
      at([{ answer: 2, data: 'ok' }], { trigger: 0 }, { connectionId: 'api', templateId: 'getUser' }),
      at([], { trigger: 1, headers: { A: 'b' } }, { connectionId: 'api', templateId: 'getUser' }),
      at([{ refuse: 3, error: 'no template' }], { trigger: 0 }, { connectionId: 'api', templateId: 'getUser' }),
      at([], { trigger: 1, body: null }, { connectionId: 'api', templateId: 'getUser' }),
      at([{ answer: 4, data: [1] }], { trigger: 0 }, { connectionId: 'api', templateId: 'getUser' }),
      at([{ conn: 'cold', protocol: 'http' }], { trigger: 1 }, { connectionId: 'cold', url: '/x' }),
    ],
    // A URL that isn't text throws when the node fires (`url.startsWith`), not before.
    [
      at([], { trigger: 0, url: 5 }),
      at([], { trigger: 1, url: 5 }),
    ],
  ],
})
