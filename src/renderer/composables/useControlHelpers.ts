/**
 * Shared control-rendering helpers (Phase 3, step 1 — de-duplication ahead of a unified
 * `<ControlRenderer>`). `BaseNode.vue` and `PropertiesPanel.vue` each carried byte-identical
 * copies of the select-option resolver + the number clamp; this is the single source.
 *
 * The pieces are split by purity: `isDeviceOptions` + `clampControlNumber` are pure
 * functions; `useControlSelectOptions` is a composable because option resolution reads the
 * live device enumeration. Each caller keeps its own thin wrapper (value source + write path
 * differ per component), so behavior is preserved exactly.
 */

import { pictureSources } from '@/services/share/sources'
import { getDeviceOptions, type DeviceType, type DeviceOption } from './useDeviceEnumeration'
import type { WhenSchema } from '@/stores/nodes'
import { useFlowsStore } from '@/stores/flows'

export type { DeviceOption, DeviceType }

/** Whether `cond` is a non-null object carrying operator key `k` (e.g. `{ in }`, `{ gt }`). */
function hasOp<K extends string>(cond: unknown, k: K): cond is Record<K, unknown> {
  return typeof cond === 'object' && cond !== null && k in cond
}

/**
 * Evaluate the unified conditional-visibility schema (Phase 3). Returns true when EVERY key matches
 * the corresponding value in `values` (AND). A bare condition tests strict equality; the operator
 * objects add `{ in }` (membership), `{ ne }` (inequality), and `{ gt }`/`{ lt }` (numeric ordering,
 * false for non-numbers). An absent/undefined schema is always visible. Pure — the single source of
 * truth the three legacy schemas (`visibleWhen`/`showWhen`/`showIf`) each map onto at their call site.
 */
export function evaluateWhen(when: WhenSchema | undefined, values: Record<string, unknown>): boolean {
  if (!when) return true
  for (const [key, cond] of Object.entries(when)) {
    const actual = values[key]
    if (hasOp(cond, 'in') && Array.isArray(cond.in)) {
      if (!cond.in.includes(actual)) return false
    } else if (hasOp(cond, 'ne')) {
      if (actual === cond.ne) return false
    } else if (hasOp(cond, 'gt')) {
      if (!(typeof actual === 'number' && actual > (cond.gt as number))) return false
    } else if (hasOp(cond, 'lt')) {
      if (!(typeof actual === 'number' && actual < (cond.lt as number))) return false
    } else if (actual !== cond) {
      return false
    }
  }
  return true
}

/** Options are device options (objects with value/label) rather than a plain `string[]`. */
export function isDeviceOptions(options: DeviceOption[] | string[]): options is DeviceOption[] {
  return options.length > 0 && typeof options[0] === 'object' && 'value' in options[0]
}

/**
 * Coerce the raw string a native `<select>` emits back to the TYPE of the matching option.
 * A `<select>` value is always a string, so a numeric-option select (e.g. MQTT QoS `[0,1,2]`,
 * Serial baud `[9600,…]`) would store the number as a default but a string once edited — and
 * executors that read it `as number` then hand a string to the adapter API. This restores the
 * option's original value (number stays number). Unmatched → the raw string (device options,
 * free values). Pure. `options` is the resolved list (string[] or DeviceOption[]).
 */
export function coerceSelectValue(raw: string, options: DeviceOption[] | string[]): unknown {
  for (const opt of options) {
    const native = typeof opt === 'object' ? (opt as DeviceOption).value : opt
    if (String(native) === raw) return native
  }
  return raw
}

/**
 * Parse + clamp a number-control input. `fallback` is used when the raw value isn't finite
 * (the caller supplies it from its own current value / default). Pure — returns the value;
 * the caller commits it however it persists.
 */
export function clampControlNumber(
  raw: string,
  opts: { min?: unknown; max?: unknown; fallback: number }
): number {
  let value = parseFloat(raw)
  if (!Number.isFinite(value)) value = opts.fallback
  if (typeof opts.min === 'number' && value < opts.min) value = opts.min
  if (typeof opts.max === 'number' && value > opts.max) value = opts.max
  return value
}

/**
 * Resolve a select control's options, supporting dynamic device enumeration
 * (`props.deviceType`) with a fallback to the static `props.options`. A composable because
 * it reads the reactive device lists.
 */
export function useControlSelectOptions() {
  /** `value` is the control's own, for a device that was picked and isn't here now. */
  function getSelectOptions(control: { props?: Record<string, unknown> }, value?: unknown): DeviceOption[] | string[] {
    const deviceType = control.props?.deviceType as DeviceType | undefined
    if (deviceType) return getDeviceOptions(deviceType, value)
    // The project's subflows (the Subflow node's picker), except the one being edited (a subflow
    // can't contain itself).
    if (control.props?.optionsFrom === 'subflows') {
      const flows = useFlowsStore()
      return [
        { value: '', label: 'Choose a subflow…' },
        ...flows.subflows.filter((f) => f.id !== flows.activeFlowId).map((f) => ({ value: f.id, label: f.name })),
      ] as DeviceOption[]
    }
    // What other apps share (Syphon / Spout In), and the one picked if its app isn't there now.
    if (control.props?.optionsFrom === 'sharedPictures') {
      const here = pictureSources().map((s) => ({ value: s, label: s }))
      const gone = typeof value === 'string' && value && !here.some((s) => s.value === value)
      return [{ value: '', label: 'First one found' }, ...here, ...(gone ? [{ value, label: `${value} (not found)` }] : [])]
    }
    return (control.props?.options as string[] | DeviceOption[]) ?? []
  }

  return { getSelectOptions, isDeviceOptions }
}
