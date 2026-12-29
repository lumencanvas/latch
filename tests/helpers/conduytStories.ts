/**
 * Stories for the CONDUYT capability nodes' vectors: a CONDUYT Board runs first in each frame (its
 * port chosen before the first), on a scripted board (tests/helpers/fakeConduyt.ts).
 */
import type { Step } from './vectorScenarios'
import type { NetEvent } from './vectorFormat'
import type { ConduytConfig } from './fakeConduyt'

export interface Frame {
  inputs?: Record<string, unknown>
  net?: NetEvent[]
  controls?: Record<string, unknown>
  t?: number
  /** What `performance.now()` reads (unset: the frame's time, t × 1000). */
  perfNow?: number
  /** No Board wired into the node this frame. */
  unwired?: boolean
}

/** PIN_CAP bits: digital in and out, PWM, analog in. */
const D = 0b0011
const P = 0b0111
const A = 0b1011
/** An Uno-like board: pins 0–13 digital (3, 5, 6, 9, 10, 11 PWM), 14–19 analog. */
export const UNO = [D, D, D, P, D, P, P, D, D, P, P, P, D, D, A, A, A, A, A, A]

/** The port chosen and a board on it with these modules (ids from 0 in this order). */
export function plugged(modules: string[] = [], more: ConduytConfig = {}): NetEvent[] {
  return [{ serialPick: true }, { conduyt: { firmware: 'LatchTest', version: [1, 2, 3], pins: UNO, modules, ...more } }]
}

/** Frames 0.1 s apart (unless one says), the clocks agreeing, a Board at 115200 baud wired in. */
export function story(controls: Record<string, unknown>, frames: Frame[]): Step[] {
  return frames.map((f, i) => {
    const t = f.t ?? 1 + i * 0.1
    return {
      inputs: f.inputs ?? {},
      controls: { ...controls, ...f.controls },
      net: f.net ?? [],
      t,
      perfNow: f.perfNow ?? t * 1000,
      ...(f.unwired ? {} : { board: { baudRate: 115200 } }),
    }
  })
}

/** Little-endian bytes. */
export const i32le = (n: number): number[] => [...new Uint8Array(new Int32Array([n]).buffer)]
export const f32le = (n: number): number[] => [...new Uint8Array(new Float32Array([n]).buffer)]
