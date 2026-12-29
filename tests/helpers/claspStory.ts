/**
 * Building CLASP stories for the scripted network (tests/helpers/fakeNet.ts): the relay's side as
 * real frames from `@clasp-to/core`'s encoder, on the socket the node's client opens.
 *
 * A client's `connect()` opens its socket and waits for a WELCOME within one frame, so the answer is
 * planned (`when`) before the frame that opens the socket; so is a reconnect's, whose timer opens
 * the socket before that frame's events. Sockets number from 0 in a story.
 */
import { encodeMessage } from '@clasp-to/core'
import type { NetEvent } from './vectorFormat'
import type { Step } from './vectorScenarios'

/** The relay's clock in a WELCOME (µs), a little ahead of the story's. */
export const RELAY_TIME = 1_800_000_000_250_000

type Msg = Record<string, unknown>

/** A frame from the relay on socket `n`. */
export const frame = (n: number, m: Msg): NetEvent => ({ sockMessage: n, bytes: Array.from(encodeMessage(m as never, { qos: 0 })) })

export const welcome = (n: number, session = 'sess-1', time = RELAY_TIME, features = ['param', 'event', 'stream']): NetEvent =>
  frame(n, { type: 'WELCOME', version: 1, session, name: 'relay', features, time })

/** Socket n's handshake goes through when it's made. */
export const accept = (n: number, session?: string): NetEvent => ({ when: n, then: [{ sockOpen: n }, welcome(n, session)] })
/** Socket n's handshake goes through, from a router that echoes GET ids (CLASP 5.0's). */
export const acceptCorrelated = (n: number): NetEvent => ({
  when: n,
  then: [{ sockOpen: n }, welcome(n, 'sess-1', RELAY_TIME, ['param', 'event', 'stream', 'resume', 'getid'])],
})
/** Socket n opens and the relay refuses its token (ERROR 300, or 302 when it has expired), then closes it. */
export const refuseToken = (n: number, code = 300, message = 'Invalid token'): NetEvent => ({
  when: n,
  then: [{ sockOpen: n }, error(n, code, message), { sockClose: n }],
})
/** Socket n fails when it's made. */
export const refuse = (n: number): NetEvent => ({ when: n, then: [{ sockError: n }, { sockClose: n }] })
/** Socket n opens but closes before a WELCOME. */
export const hangUp = (n: number): NetEvent => ({ when: n, then: [{ sockOpen: n }, { sockClose: n }] })
/** The relay drops socket n. */
export const drop = (n: number): NetEvent[] => [{ sockError: n }, { sockClose: n }]

export const set = (n: number, address: string, value: unknown): NetEvent => frame(n, { type: 'SET', address, value, revision: 1 })
export const publish = (n: number, address: string, value: unknown, signal = 'event'): NetEvent =>
  frame(n, { type: 'PUBLISH', address, signal, ...(signal === 'event' ? { payload: value } : { value }) })
export const gesture = (n: number, address: string, payload: unknown, phase: string, id: number): NetEvent =>
  frame(n, { type: 'PUBLISH', address, signal: 'gesture', payload, phase, id })
export const snapshot = (n: number, params: Array<[string, unknown]>, correlationId?: number): NetEvent =>
  frame(n, {
    type: 'SNAPSHOT',
    params: params.map(([address, value], i) => ({ address, value, revision: i + 1 })),
    ...(correlationId === undefined ? {} : { correlationId }),
  })
/** An ERROR from the relay: 201 is "no value at that address" (with the address, or a GET's id). */
export const error = (n: number, code: number, message: string, extra: { address?: string; correlationId?: number } = {}): NetEvent =>
  frame(n, { type: 'ERROR', code, message, ...extra })
/** An event from the router's log (what a resumable subscription is sent), sequence `seq`. */
export const logged = (n: number, seq: number, address: string, payload: unknown): NetEvent =>
  frame(n, { type: 'LOGGED', seq, publish: { type: 'PUBLISH', address, signal: 'event', payload } })
export const ping = (n: number): NetEvent => frame(n, { type: 'PING' })

/** A managed CLASP connection in the connections panel. */
export const relay = (id = 'relay', config: Record<string, unknown> = {}): NetEvent => ({
  conn: id,
  protocol: 'clasp',
  config: { url: 'ws://relay.test:7330', name: 'latch', reconnectDelay: 1000, ...config },
})

/** A frame at time t (seconds): what happened before it, its inputs, its controls. */
export const at = (t: number, net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}): Step => ({
  t,
  inputs,
  controls,
  net,
})
