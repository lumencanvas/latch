/**
 * MIDI learn and key mapping (node parity plan, 2.4): a control or a node's button bound to a knob,
 * fader, pad or key. Bindings are saved in the flow (`flow.bindings`, beside the exposed controls),
 * with the MIDI device's name so a flow opened with another controller can be re-bound.
 *
 * This module is store-free: what a binding is, which controls take one, how a message becomes a
 * value, and `BindingEngine`, which turns MIDI messages and key presses into writes through
 * injected functions (the bindings store plugs in the flow, the E12 override layer and node actions).
 */
import type { ControlDefinition } from '@/stores/nodes'
import { isPresettable } from '@/utils/presets'
import type { MidiMessage } from '@/services/midi/midi'

export type MidiSource = {
  kind: 'midi'
  /** The port's name; '' = any device. */
  device: string
  channel: number
  type: 'cc' | 'note'
  /** Controller number (CC) or note number. */
  number: number
}

export type KeySource = {
  kind: 'key'
  /** KeyboardEvent.code: the key's place, whatever the layout. */
  code: string
  /** What the key printed when learned, for showing it. */
  label: string
}

export type BindingSource = MidiSource | KeySource

/**
 * How a press (key, note, or CC crossing the middle) moves a value. Toggle flips it on each press;
 * momentary holds it while pressed. A fader or knob (CC) always sets the value directly.
 */
export type PressMode = 'toggle' | 'momentary'

export interface ControlBinding {
  id: string
  source: BindingSource
  nodeId: string
  /** A control id, or a node action id (a button) when `action` is set. */
  controlId: string
  action?: boolean
  mode?: PressMode
}

/** Control types a binding can move. Text, colours, code, files and device pickers can't. */
export const BINDABLE_CONTROL_TYPES: ReadonlySet<string> = new Set(['slider', 'number', 'toggle', 'select'])

/**
 * A control takes a binding when its type can be moved by a knob or a key, it isn't a device picker
 * or something presets may not touch (code, a code node's source, internal `_` keys), and its
 * definition doesn't say `bindable: false`.
 */
export function isBindableControl(c: Pick<ControlDefinition, 'id' | 'type' | 'bindable' | 'props'>, nodeType: string | undefined): boolean {
  if (c.bindable === false || !BINDABLE_CONTROL_TYPES.has(c.type)) return false
  if (c.type === 'select' && (c.props?.deviceType || c.props?.optionsFrom)) return false
  return isPresettable(c, nodeType)
}

/** Keys a binding can't take: the editor's own (canvas navigation, wiring) and keys that leave a field. */
const RESERVED_KEYS = new Set(['Escape', 'Tab', 'Enter', 'NumpadEnter', 'Space', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyN', 'MetaLeft', 'MetaRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'CapsLock'])

/** Why a key can't be learned ('' when it can). */
export function keyRefusal(e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey'>): string {
  if (e.metaKey || e.ctrlKey || e.altKey) return 'Keys with ⌘, Ctrl or Alt are kept for shortcuts: press a plain key'
  if (!e.code || RESERVED_KEYS.has(e.code)) return 'That key is used by the editor: press another (letters, digits, F-keys…)'
  return ''
}

/** Input types that take typed text; sliders, checkboxes and buttons don't, so keys stay mappings there. */
const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'url', 'password', 'tel', 'date', 'time', 'datetime-local', 'month', 'week', ''])

/** A key typed into a text field or a code editor is never a binding's. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return false
  if (el.closest('textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], .monaco-editor, .cm-editor')) return true
  const input = el.closest('input') as HTMLInputElement | null
  return !!input && TEXT_INPUTS.has((input.getAttribute('type') ?? '').toLowerCase())
}

export function sameSource(a: BindingSource, b: BindingSource): boolean {
  if (a.kind === 'key' || b.kind === 'key') return a.kind === 'key' && b.kind === 'key' && a.code === b.code
  return a.device === b.device && a.channel === b.channel && a.type === b.type && a.number === b.number
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** "CC 21 · ch 1 · Launch Control XL", "Note C3 · ch 10 · any device", "Key F". */
export function describeSource(s: BindingSource): string {
  if (s.kind === 'key') return shortSource(s)
  return `${shortSource(s)} · ch ${s.channel + 1} · ${s.device || 'any device'}`
}

/** "CC 21", "Note C3", "Key F": for a small label. */
export function shortSource(s: BindingSource): string {
  if (s.kind === 'key') return `Key ${s.label}`
  return s.type === 'cc' ? `CC ${s.number}` : `Note ${NOTE_NAMES[s.number % 12]}${Math.floor(s.number / 12) - 1}`
}

/** The source a learned MIDI message makes (CC, or a note's on), or null for anything else. */
export function midiSourceOf(m: MidiMessage, device: string): MidiSource | null {
  if (m.type === 'cc') return { kind: 'midi', device, channel: m.channel, type: 'cc', number: m.controller }
  if (m.type === 'noteon') return { kind: 'midi', device, channel: m.channel, type: 'note', number: m.note }
  return null
}

// ── Values ───────────────────────────────────────────────────────────────────

type Range = { min: number; max: number; step: number }

function rangeOf(c: Pick<ControlDefinition, 'type' | 'props'>): Range {
  const p = c.props ?? {}
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  // A number with no range moves through MIDI's own 0–127; a slider's default range is 0–1.
  const min = num(p.min) ?? 0
  const max = num(p.max) ?? (c.type === 'number' ? 127 : 1)
  return { min, max, step: num(p.step) ?? 0 }
}

function snap(v: number, r: Range): number {
  let x = r.step > 0 ? r.min + Math.round((v - r.min) / r.step) * r.step : v
  x = Math.min(Math.max(x, Math.min(r.min, r.max)), Math.max(r.min, r.max))
  return Number(x.toFixed(10)) // 0.1 × 3 lands on 0.3, not 0.30000000000000004
}

/** A select's option values. */
export function selectValues(c: Pick<ControlDefinition, 'props'>): unknown[] {
  const opts = (c.props?.options ?? []) as unknown[]
  return opts.map((o) => (o && typeof o === 'object' && 'value' in o ? (o as { value: unknown }).value : o))
}

/** The value a fader or knob at `v` (0–127) gives the control. */
export function valueFromLevel(c: Pick<ControlDefinition, 'type' | 'props'>, v: number): unknown {
  const t = Math.max(0, Math.min(127, v)) / 127
  if (c.type === 'toggle') return v >= 64
  if (c.type === 'select') {
    const values = selectValues(c)
    if (!values.length) return undefined
    return values[Math.min(values.length - 1, Math.floor(t * values.length))]
  }
  const r = rangeOf(c)
  return snap(r.min + t * (r.max - r.min), r)
}

/**
 * The value a press (`down`) or release gives the control, from its `current` value. Toggle mode
 * flips a toggle, swaps a number between its ends and steps a select on each press; momentary
 * holds a toggle on, or a number at its top, while pressed. Undefined = no change.
 */
export function valueFromPress(c: Pick<ControlDefinition, 'type' | 'props'>, mode: PressMode, down: boolean, current: unknown): unknown {
  if (c.type === 'select') {
    if (!down) return undefined
    const values = selectValues(c)
    if (!values.length) return undefined
    const i = values.findIndex((v) => v === current || String(v) === String(current))
    return values[(i + 1) % values.length]
  }
  if (c.type === 'toggle') {
    if (mode === 'momentary') return down
    return down ? !(current === true) : undefined
  }
  const r = rangeOf(c)
  if (mode === 'momentary') return down ? r.max : r.min
  if (!down) return undefined
  const mid = (r.min + r.max) / 2
  return typeof current === 'number' && current > mid ? r.min : r.max
}

// ── Sanitising (files, the store) ────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi

function sanitizeSource(s: unknown): BindingSource | null {
  if (!isObj(s)) return null
  if (s.kind === 'key') {
    if (typeof s.code !== 'string' || !s.code || s.code.length > 40) return null
    return { kind: 'key', code: s.code, label: typeof s.label === 'string' ? s.label.slice(0, 20) : s.code }
  }
  if (s.kind === 'midi') {
    if (!int(s.channel, 0, 15) || !int(s.number, 0, 127) || (s.type !== 'cc' && s.type !== 'note')) return null
    return { kind: 'midi', device: typeof s.device === 'string' ? s.device.slice(0, 200) : '', channel: s.channel as number, type: s.type, number: s.number as number }
  }
  return null
}

/**
 * A flow's bindings, kept only where well formed (a file is untrusted): known source kinds, ids as
 * strings, no `_` control ids. Whether the control exists and takes a binding is checked when it is
 * applied (the node's type may not be loaded yet).
 */
export function sanitizeBindings(raw: unknown): ControlBinding[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ControlBinding[] = []
  for (const b of raw) {
    if (!isObj(b)) continue
    const source = sanitizeSource(b.source)
    if (!source || typeof b.id !== 'string' || !b.id || typeof b.nodeId !== 'string' || !b.nodeId) continue
    if (typeof b.controlId !== 'string' || !b.controlId || b.controlId.startsWith('_')) continue
    const binding: ControlBinding = { id: b.id, source, nodeId: b.nodeId, controlId: b.controlId }
    if (b.action === true) binding.action = true
    if (b.mode === 'toggle' || b.mode === 'momentary') binding.mode = b.mode
    out.push(binding)
  }
  return out.length ? out : undefined
}

// ── Applying ─────────────────────────────────────────────────────────────────

export interface BindingTargets {
  /** The active flow's bindings. */
  bindings(): readonly ControlBinding[]
  /** A bound control's definition and current value, or undefined when it's gone or can't take one. */
  control(nodeId: string, controlId: string): { def: ControlDefinition; value: unknown } | undefined
  /** Does the node have this action (a button)? */
  hasAction(nodeId: string, actionId: string): boolean
  write(nodeId: string, controlId: string, value: unknown): void
  /** Run a node's action. A key press is a user gesture, a MIDI message isn't (`gesture`). */
  fire(nodeId: string, actionId: string, gesture: boolean): void
}

/**
 * Turns input into writes. A CC sets a control's value directly; on a button it acts when it rises
 * past the middle, so a pad that sends CC 127 then 0 works like a key. Notes and keys are presses.
 */
export class BindingEngine {
  /** Last CC value per binding, for edge detection. */
  private levels = new Map<string, number>()

  constructor(private readonly t: BindingTargets) {}

  /** A MIDI message from `device`. Returns how many bindings it moved. */
  midi(m: MidiMessage, device: string): number {
    if (m.type !== 'cc' && m.type !== 'noteon' && m.type !== 'noteoff') return 0
    let n = 0
    for (const b of this.t.bindings()) {
      const s = b.source
      if (s.kind !== 'midi' || (s.device && s.device !== device) || s.channel !== m.channel) continue
      if (m.type === 'cc') {
        if (s.type !== 'cc' || s.number !== m.controller) continue
        if (this.level(b, m.value)) n++
      } else {
        if (s.type !== 'note' || s.number !== m.note) continue
        if (this.press(b, m.type === 'noteon', false)) n++
      }
    }
    return n
  }

  /** A key went down or up. Returns how many bindings it moved (the caller then keeps the key). */
  key(code: string, down: boolean): number {
    let n = 0
    for (const b of this.t.bindings()) {
      if (b.source.kind === 'key' && b.source.code === code && this.press(b, down, true)) n++
    }
    return n
  }

  /** Bindings were edited or the flow changed: forget fader positions. */
  reset(): void {
    this.levels.clear()
  }

  private level(b: ControlBinding, v: number): boolean {
    const prev = this.levels.get(b.id)
    this.levels.set(b.id, v)
    if (b.action) {
      // A button acts when the CC rises past the middle (a pad sending 127, then 0).
      if (v >= 64 && (prev === undefined || prev < 64)) return this.press(b, true, false)
      return false
    }
    const c = this.t.control(b.nodeId, b.controlId)
    if (!c) return false
    const value = valueFromLevel(c.def, v)
    if (value === undefined) return false
    this.t.write(b.nodeId, b.controlId, value)
    return true
  }

  private press(b: ControlBinding, down: boolean, gesture: boolean): boolean {
    if (b.action) {
      if (!down || !this.t.hasAction(b.nodeId, b.controlId)) return false
      this.t.fire(b.nodeId, b.controlId, gesture)
      return true
    }
    const c = this.t.control(b.nodeId, b.controlId)
    if (!c) return false
    const value = valueFromPress(c.def, b.mode ?? 'toggle', down, c.value)
    if (value === undefined) return false
    this.t.write(b.nodeId, b.controlId, value)
    return true
  }
}
