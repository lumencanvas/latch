/**
 * What a node executor gets each frame (its inputs, controls, time and typed accessors), how the
 * engine builds it, and how a value is coerced to an input port's type. Out of the engine class
 * (refactor 3.2); `engine/ExecutionEngine.ts` re-exports all of it.
 */
import type { NodeDefinition } from '@/engine/nodeDefinition'
import type { ConnectionHandle } from '@/services/connections/ConnectionHandle'
import { takePress } from './nodePresses'
import { risingEdge, isHigh } from './trigger'
import { resolveConnectionHandle, type ConnectionCapabilityContext } from './connection'

/**
 * Context passed to node executors
 */
export interface ExecutionContext {
  nodeId: string
  inputs: Map<string, unknown>
  controls: Map<string, unknown>
  definition: NodeDefinition
  deltaTime: number
  totalTime: number
  frameCount: number
  /**
   * Output port ids of this node that have at least one wire. Lets a source whose sound
   * otherwise plays on its own (bellows → master) leave that path only while its output is
   * wired. Absent in contexts built outside the engine (tests) → treat as "nothing wired".
   */
  connectedOutputs?: ReadonlySet<string>
  /**
   * Runtime overrides for this node's controls (E12: scene morphs, MIDI CC). Already merged into
   * `controls`; the typed accessors also rank them above a wired input.
   */
  overrides?: ReadonlyMap<string, unknown>
  /** input ?? control ?? fallback, coerced to a finite number (NaN/±Infinity → fallback). */
  num(id: string, fallback?: number): number
  /** input ?? control ?? fallback, coerced to a boolean. */
  bool(id: string, fallback?: boolean): boolean
  /** input ?? control ?? fallback, coerced to a string. */
  str(id: string, fallback?: string): string
  /** Rising edge (low→high transition) of an input/control this frame (= risingEdge). */
  trig(id: string): boolean
  /** Whether an input/control is currently high (= isHigh). */
  level(id: string): boolean
  /**
   * Resolve the no-secret {@link ConnectionHandle} for this node's selected
   * connection (the broker holds the credential), auto-connecting with a shared
   * throttle. Returns `null` when unselected / unavailable / protocol mismatch.
   */
  connection<T extends ConnectionHandle = ConnectionHandle>(
    opts?: { controlId?: string; protocol?: string }
  ): T | null
}

/** The plain data fields of a context; the typed accessors are added by the factory. */
export type ExecutionContextData = Omit<
  ExecutionContext,
  'num' | 'bool' | 'str' | 'trig' | 'level' | 'connection'
>

/**
 * Build an {@link ExecutionContext} with the typed input accessors wired up. The
 * production construction site and any test that needs a context should go through
 * this so executors can rely on `ctx.num/bool/str/trig/level` (EXTENSIBILITY §5.2).
 * Accessors read `input ?? control` for the given id, then fall back to the
 * supplied default. Additive: raw `ctx.inputs.get()` keeps working unchanged.
 */
export function createExecutionContext(
  data: ExecutionContextData,
  cap?: ConnectionCapabilityContext
): ExecutionContext {
  // `cap` is CLOSED OVER, never placed on the returned ctx — so an executor (esp. an
  // untrusted community one) can't reach or mutate its own trust tier to spoof `core`
  // and bypass the capability gate (SECURITY_MODEL step 2; audit finding).
  // `input ?? control`: a connected input falls through to the control not only when
  // absent (undefined) but also when it emits `null`, matching the documented accessor
  // semantics (EXTENSIBILITY §5.2) so a null-emitting upstream can't mask the control.
  // E12: an override (scene morph, MIDI CC) wins over a wired input as well as the control.
  const read = (id: string): unknown =>
    data.overrides?.has(id) ? data.overrides.get(id) : (data.inputs.get(id) ?? data.controls.get(id))
  return {
    ...data,
    num(id, fallback = 0) {
      const v = read(id)
      const n =
        typeof v === 'number' ? v
        : typeof v === 'boolean' ? (v ? 1 : 0)
        : typeof v === 'string' ? parseFloat(v)
        : NaN
      return Number.isFinite(n) ? n : fallback
    },
    bool(id, fallback = false) {
      const v = read(id)
      if (v === undefined || v === null) return fallback
      if (typeof v === 'boolean') return v
      if (typeof v === 'number') return v !== 0
      if (typeof v === 'string') return v === 'true' || v === '1'
      return Boolean(v)
    },
    str(id, fallback = '') {
      const v = read(id)
      if (v === undefined || v === null) return fallback
      if (typeof v === 'string') return v
      if (typeof v === 'number' || typeof v === 'boolean') return String(v)
      return fallback
    },
    trig(id) {
      // The input's rising edge, or a press of the node's button of the same name (nodePresses).
      // Both are read every frame, so the edge state stays current while a button is used.
      const edge = risingEdge(data.nodeId, id, read(id))
      return takePress(data.nodeId, id) || edge
    },
    level(id) {
      return isHigh(read(id))
    },
    connection<T extends ConnectionHandle = ConnectionHandle>(opts?: {
      controlId?: string
      protocol?: string
    }): T | null {
      return resolveConnectionHandle<T>(read, opts, cap)
    },
  }
}

/**
 * Node executor function type
 */
export type NodeExecutorFn = (ctx: ExecutionContext) => Promise<Map<string, unknown>> | Map<string, unknown>

/**
 * Coerce an input value to its target port's declared primitive type. Honors the
 * connection matrix's promised number/boolean/string coercions
 * (`utils/connections.ts`: number→{string,boolean}, boolean→{number,string}) that
 * the engine previously skipped — e.g. a boolean into a `number` port arrived as
 * `true`, so `true + 0 === 1` and `?? 0` never caught it (the "coercion lie",
 * AUDIT §D). Conservative: only primitive number/boolean/string targets are
 * coerced, and only when the value's runtime type mismatches; `any`, trigger,
 * textures, 3D types, `data`, and unknown/placeholder ports pass through untouched.
 */
export function coerceToPortType(value: unknown, portType: string | undefined): unknown {
  switch (portType) {
    case 'number':
      return typeof value === 'boolean' ? (value ? 1 : 0) : value
    case 'boolean':
      return typeof value === 'number' ? value !== 0 : value
    case 'string':
      return typeof value === 'number' || typeof value === 'boolean' ? String(value) : value
    default:
      return value
  }
}
