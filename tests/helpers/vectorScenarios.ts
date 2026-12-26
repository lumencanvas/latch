/**
 * Hand-written scenarios for the vector grid (tests/unit/vectors/grid.test.ts), which records
 * every ported node over generated cases for the native port to replay. A node whose behaviour
 * the generated cases miss keeps its own in `node.vectors.ts` beside its `node.ts`:
 *
 * - `extra`: control combinations the one-at-a-time cases miss, options that only matter together
 *   (a regex with Use Regex on, flags with a pattern, Check All with several conditions). Each
 *   runs two frames.
 * - `sequences`: stateful scenarios that need more than two frames, each frame's inputs and
 *   controls; 0.1 s apart unless a frame says otherwise. A key present with `undefined` is a wired
 *   input with nothing on it.
 * - `net`: sequences on a scripted network (tests/helpers/fakeNet.ts), for the nodes that use
 *   connections: each frame can say what happened before it (`net`: connections, messages,
 *   publishes settling). tests/unit/vectors/net.test.ts runs them, not the grid.
 * - `prepare`: run before the grid records the node, for what a running flow has ready and the
 *   native port always has: a library the node loads lazily (CSV's papaparse), which the first
 *   frames of a case would otherwise race.
 *
 * The grid checks every input and control id named here against the node's definition.
 */

import type { NetEvent } from './vectorFormat'

export interface Scenario {
  inputs: Record<string, unknown>
  controls: Record<string, unknown>
}

/** One frame of a sequence: unset timing is 0.1 s per frame from 1 s, frame count from 0. */
export interface Step extends Scenario {
  dt?: number
  t?: number
  frame?: number
  /** What `performance.now()` reads during the frame; unset, the real clock. */
  perfNow?: number
  /** What `Date.now()` reads during the frame (ms since 1970); unset, the real clock. */
  dateNow?: number
  /** Before the frame, on the scripted network (`net` stories only). */
  net?: NetEvent[]
  /** The node's Choose button pressed before the frame: its `choose` action, a CONDUYT Board's or
   *  DMX Out's, or File Open's `open` (`net` stories only). */
  choose?: boolean
  /** One of the node's other buttons pressed before the frame (Depth to 3D's `export`; `net`
   *  stories only), run on the frame's controls as the node's face runs it. */
  action?: string
  /**
   * Stop, then Play, before the frame, once what its time set off has settled (`net` stories
   * only): every node's state disposed, as the Stop button does. What a module keeps for the
   * session (DMX Out's chosen interface) stays.
   */
  stop?: boolean
  /** The node's output ports with a wire this frame (`ctx.connectedOutputs`; `net` stories only). */
  wired?: string[]
  /**
   * A CONDUYT Board node runs first in the frame on these controls (Choose board… pressed before
   * its first frame), its Board output wired into this node's `board` input (`net` stories only).
   */
  board?: Record<string, unknown>
  /**
   * Another node run first in the frame on these controls, unwired: what it does to the page's
   * shared state is what this node meets (a Bellows Tuning before an instrument; `net` stories
   * only).
   */
  before?: { node: string; controls: Record<string, unknown> }
}

export interface NodeVectors {
  extra?: Scenario[]
  sequences?: Step[][]
  net?: Step[][]
  prepare?: () => Promise<unknown>
  /**
   * The engine's frame hooks around each `net` step: every lifecycle's `beginFrame` before the
   * node runs and `endFrame` after, as a running flow has them (an Avatar applies its pose and
   * expressions at the end of each frame).
   */
  frameHooks?: boolean
  /**
   * The page's `setInterval` and `clearInterval` faked too in `net` stories, beside `setTimeout`
   * (a CLASP Video Send's presence, every five seconds); every other story keeps the real ones.
   */
  intervals?: boolean
}

/** A node's scenarios (typed; returns them as given). */
export const defineVectors = (v: NodeVectors): NodeVectors => v

/** One frame per entry of `inputs`, all on the same controls. */
export const steps = (controls: Record<string, unknown>, inputs: Array<Record<string, unknown>>): Step[] =>
  inputs.map((i) => ({ inputs: i, controls }))

/**
 * `n` frames `dt` apart (time 1 + f·dt, and `performance.now()` the same in ms): each frame's
 * inputs and control changes from `at(f)`.
 */
export const timed = (
  n: number,
  dt: number,
  controls: Record<string, unknown>,
  at: (f: number) => { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; frame?: number; perfNow?: number } = () => ({}),
): Step[] =>
  Array.from({ length: n }, (_, f) => {
    const s = at(f)
    const t = 1 + f * dt
    return { inputs: s.inputs ?? {}, controls: { ...controls, ...s.controls }, dt, t, frame: s.frame ?? f, perfNow: s.perfNow ?? t * 1000 }
  })

/** A trigger high on the listed frames. */
export const on = (frames: number[]) => (f: number) => (frames.includes(f) ? 1 : 0)
