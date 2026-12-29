/**
 * What a phone remote and the computer say to each other, once they have a channel (keys.ts) and a
 * pipe over it (pipe.ts), and where on the relay they say it.
 */
import type { NodeDefinition } from '@/stores/nodes'
import type { SharedNode, SharedPanel } from './share'

/** CLASP's public relay. It passes messages on and keeps none of these (they're events). */
export const RELAY_URL = 'wss://relay.clasp.to'

/** Asking to join, sealed with the link's secret: here's my key, and what I'm called. */
export interface Ask {
  id: string
  key: string
  name: string
}
/** The computer's key for the phone that asked. */
export interface Answer {
  key: string
}

export const addresses = {
  ask: (room: string) => `${room}/ask`,
  answer: (room: string, id: string) => `${room}/answer/${id}`,
  /** Phone to computer; the computer listens with `*`. */
  up: (room: string, id: string) => `${room}/up/${id}`,
  down: (room: string, id: string) => `${room}/down/${id}`,
}

/** Computer to phone. */
export type FromComputer =
  /** `token` lets this phone back in without asking, while the remote is on. */
  | { t: 'state'; state: 'waiting' | 'in' | 'out'; token?: string }
  | { t: 'definition'; definition: NodeDefinition }
  | { t: 'node'; node: SharedNode }
  | { t: 'panel'; panel: SharedPanel | null }
  | { t: 'value'; node: string; control: string; value: unknown }
  | { t: 'live'; node: string; values: Record<string, unknown> }
  | { t: 'playing'; on: boolean; fps: number }

/** Phone to computer. `flow` is the one the phone shows: a change for another is too late to make. */
export type FromPhone =
  | { t: 'hello'; token?: string }
  | { t: 'set'; flow: string; node: string; values: Record<string, unknown> }
  | { t: 'scene'; flow: string; id: string }
  | { t: 'morph'; flow: string; a: string; b: string; amount: number }
  | { t: 'morphed'; flow: string }
  | { t: 'play'; on: boolean }
  | { t: 'bye' }

/** Each side says it's there this often. */
export const BEAT_MS = 2000
/** Heard nothing for this long: gone, for now. A phone that's gone lets go of what it held. */
export const AWAY_MS = 7000
