/**
 * Web MIDI (node parity plan, 2.4): one MIDIAccess for the page, ports chosen by name, and MIDI
 * messages parsed into plain objects (and back).
 *
 * Ports are matched by name because a port's id isn't stable across machines, and a flow names the
 * controller it was made with ("Launch Control XL"); an empty name means every input (MIDI In) or
 * the first output (MIDI Out). Each subscriber adds its own listener, so any number of nodes can
 * read one controller, and ports plugged in later are picked up.
 */

export type MidiMessage =
  | { type: 'noteon'; channel: number; note: number; velocity: number }
  | { type: 'noteoff'; channel: number; note: number; velocity: number }
  | { type: 'cc'; channel: number; controller: number; value: number }
  | { type: 'program'; channel: number; program: number }
  /** Channel pressure (aftertouch). */
  | { type: 'pressure'; channel: number; value: number }
  | { type: 'polypressure'; channel: number; note: number; value: number }
  /** Pitch bend, 0–16383 (8192 = centre). */
  | { type: 'bend'; channel: number; value: number }
  | { type: 'clock' } | { type: 'start' } | { type: 'continue' } | { type: 'stop' }
  /** Song position, in MIDI beats (sixteenth notes). */
  | { type: 'songposition'; beats: number }
  | { type: 'other'; bytes: number[] }

const b7 = (n: number) => Math.max(0, Math.min(127, Math.round(Number(n) || 0)))
const ch4 = (n: number) => Math.max(0, Math.min(15, Math.floor(Number(n) || 0)))

/** One MIDI message (as Web MIDI delivers it: whole messages, no running status). */
export function parseMidi(data: ArrayLike<number>): MidiMessage | null {
  const status = data[0]
  if (status === undefined) return null
  if (status >= 0xf0) {
    switch (status) {
      case 0xf8: return { type: 'clock' }
      case 0xfa: return { type: 'start' }
      case 0xfb: return { type: 'continue' }
      case 0xfc: return { type: 'stop' }
      case 0xf2: return { type: 'songposition', beats: ((data[2] ?? 0) << 7) | (data[1] ?? 0) }
      default: return { type: 'other', bytes: Array.from(data) }
    }
  }
  const channel = status & 0x0f
  const d1 = data[1] ?? 0
  const d2 = data[2] ?? 0
  switch (status & 0xf0) {
    case 0x90: return d2 > 0 ? { type: 'noteon', channel, note: d1, velocity: d2 } : { type: 'noteoff', channel, note: d1, velocity: 0 }
    case 0x80: return { type: 'noteoff', channel, note: d1, velocity: d2 }
    case 0xb0: return { type: 'cc', channel, controller: d1, value: d2 }
    case 0xc0: return { type: 'program', channel, program: d1 }
    case 0xd0: return { type: 'pressure', channel, value: d1 }
    case 0xa0: return { type: 'polypressure', channel, note: d1, value: d2 }
    case 0xe0: return { type: 'bend', channel, value: (d2 << 7) | d1 }
    default: return { type: 'other', bytes: Array.from(data) }
  }
}

/** The bytes of a message, every value clamped to what MIDI can carry. */
export function encodeMidi(m: MidiMessage): number[] {
  switch (m.type) {
    case 'noteon': return [0x90 | ch4(m.channel), b7(m.note), b7(m.velocity)]
    case 'noteoff': return [0x80 | ch4(m.channel), b7(m.note), b7(m.velocity)]
    case 'cc': return [0xb0 | ch4(m.channel), b7(m.controller), b7(m.value)]
    case 'program': return [0xc0 | ch4(m.channel), b7(m.program)]
    case 'pressure': return [0xd0 | ch4(m.channel), b7(m.value)]
    case 'polypressure': return [0xa0 | ch4(m.channel), b7(m.note), b7(m.value)]
    case 'bend': {
      const v = Math.max(0, Math.min(16383, Math.round(Number(m.value) || 0)))
      return [0xe0 | ch4(m.channel), v & 0x7f, v >> 7]
    }
    case 'clock': return [0xf8]
    case 'start': return [0xfa]
    case 'continue': return [0xfb]
    case 'stop': return [0xfc]
    case 'songposition': {
      const v = Math.max(0, Math.min(16383, Math.round(m.beats)))
      return [0xf2, v & 0x7f, v >> 7]
    }
    case 'other': return m.bytes.slice()
  }
}

/** −1…1 from a 14-bit pitch bend (8192 = 0); the top step reaches exactly 1. */
export function bendToUnit(v: number): number {
  return v >= 8192 ? (v - 8192) / 8191 : (v - 8192) / 8192
}

export function unitToBend(u: number): number {
  const x = Math.max(-1, Math.min(1, Number(u) || 0))
  return Math.round(x >= 0 ? 8192 + x * 8191 : 8192 + x * 8192)
}

// ── Access ───────────────────────────────────────────────────────────────────

type Access = Pick<MIDIAccess, 'inputs' | 'outputs' | 'addEventListener' | 'removeEventListener'>
type RequestAccess = () => Promise<Access>

const defaultRequest: RequestAccess = () => navigator.requestMIDIAccess({ sysex: false })
let request: RequestAccess = defaultRequest
let access: Promise<Access> | null = null
let failedAt = -Infinity
/** After a refusal (no MIDI, or access denied), ask again at most this often. */
const RETRY_MS = 5000

export function midiSupported(): boolean {
  return request !== defaultRequest || (typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function')
}

/** The page's MIDIAccess, asked for once (the browser may show its permission prompt then). */
export function getMidiAccess(): Promise<Access> {
  if (!access && !midiSupported()) return Promise.reject(new Error('Web MIDI is not available in this browser (Safari has none): use Chrome, Edge, Firefox or the desktop app'))
  if (!access && performance.now() - failedAt < RETRY_MS) return Promise.reject(new Error('MIDI access was refused'))
  return requestMidiAccess().catch((e: unknown) => {
    failedAt = performance.now()
    const name = (e as Error)?.name
    throw new Error(name === 'SecurityError' || name === 'NotAllowedError' ? 'MIDI access was not allowed: allow MIDI for this site in the browser settings' : `MIDI isn't available: ${(e as Error)?.message ?? e}`)
  })
}

/** The same MIDIAccess, asked for now if there is none; the browser's own error when it's refused. */
export function requestMidiAccess(): Promise<Access> {
  access ??= request().then((a) => {
    for (const fn of [...accessListeners]) fn()
    return a
  }, (e: unknown) => {
    access = null
    throw e
  })
  return access
}

const accessListeners = new Set<() => void>()

/** Run `fn` whenever this page gets MIDI access (a node or Learn asked). Returns an unsubscribe. */
export function onMidiAccess(fn: () => void): () => void {
  accessListeners.add(fn)
  return () => accessListeners.delete(fn)
}

/** Tests: a fake requestMIDIAccess (null = the browser's), dropping the page's access. */
export function __setMidiAccessForTest(fake: RequestAccess | null): void {
  request = fake ?? defaultRequest
  access = null
  failedAt = -Infinity
}

/**
 * Is MIDI usable without asking? True once this page has access, or when the browser says MIDI is
 * already allowed. Background listeners (mappings) use it so that opening a flow never prompts.
 */
export async function midiAllowed(): Promise<boolean> {
  if (!midiSupported()) return false
  if (access || request !== defaultRequest) return true
  try {
    return (await navigator.permissions?.query({ name: 'midi' as PermissionName }))?.state === 'granted'
  } catch {
    return false
  }
}

/** Port names for a device picker, only if MIDI is already allowed (a panel opening must not prompt). */
export async function midiPortNames(kind: 'input' | 'output'): Promise<string[]> {
  if (!midiSupported()) return []
  if (request === defaultRequest) {
    try {
      const state = (await navigator.permissions?.query({ name: 'midi' as PermissionName }))?.state
      if (state !== 'granted' && !access) return []
    } catch {
      if (!access) return []
    }
  }
  try {
    const a = await getMidiAccess()
    const ports = kind === 'input' ? a.inputs : a.outputs
    return [...new Set([...ports.values()].map((p) => p.name ?? '').filter(Boolean))]
  } catch {
    return []
  }
}

const matches = (port: MIDIPort, device: string) => port.state !== 'disconnected' && (!device || port.name === device)

// ── Input ────────────────────────────────────────────────────────────────────

export interface MidiListener {
  /** Ports this listener receives from now. */
  readonly ports: number
  /** Why it can't listen ('' when fine). */
  readonly error: string
  close(): void
}

/** Receive every message from the input named `device` ('' = all inputs) until close(). */
export function listenMidi(device: string, onMessage: (m: MidiMessage, timeStamp: number, port: string) => void): MidiListener {
  const attached = new Set<MIDIInput>()
  let closed = false
  let error = ''
  let acc: Access | null = null
  const handler = (e: Event) => {
    const data = (e as MIDIMessageEvent).data
    const m = data && parseMidi(data)
    if (m) onMessage(m, (e as MIDIMessageEvent).timeStamp, (e.currentTarget as MIDIInput | null)?.name ?? '')
  }
  const sync = () => {
    if (!acc || closed) return
    for (const input of acc.inputs.values()) {
      const want = matches(input, device)
      if (want && !attached.has(input)) { input.addEventListener('midimessage', handler); attached.add(input) }
      else if (!want && attached.has(input)) { input.removeEventListener('midimessage', handler); attached.delete(input) }
    }
    for (const input of [...attached]) if (input.state === 'disconnected') attached.delete(input)
  }
  getMidiAccess().then((a) => {
    if (closed) return
    acc = a
    a.addEventListener('statechange', sync)
    sync()
  }, (e: Error) => { error = e.message })
  return {
    get ports() { return attached.size },
    get error() { return error },
    close() {
      closed = true
      acc?.removeEventListener('statechange', sync)
      for (const input of attached) input.removeEventListener('midimessage', handler)
      attached.clear()
    },
  }
}

// ── Output ───────────────────────────────────────────────────────────────────

export interface MidiSender {
  /** The port it sends to ('' while there is none). */
  readonly name: string
  readonly error: string
  /** Send now, or at `timestamp` (performance.now() time). False when there is no port. */
  send(bytes: number[], timestamp?: number): boolean
  /** Drop what is queued but not yet sent, where the browser supports it (Chrome doesn't). */
  clear(): boolean
  close(): void
}

/** Send to the output named `device` ('' = the first one), following it as it comes and goes. */
export function midiSender(device: string): MidiSender {
  let port: MIDIOutput | null = null
  let acc: Access | null = null
  let closed = false
  let error = ''
  const pick = () => {
    if (!acc || closed) return
    if (port && matches(port, device)) return
    port = [...acc.outputs.values()].find((p) => matches(p, device)) ?? null
  }
  getMidiAccess().then((a) => {
    if (closed) return
    acc = a
    a.addEventListener('statechange', pick)
    pick()
  }, (e: Error) => { error = e.message })
  return {
    get name() { return port?.name ?? '' },
    get error() { return error },
    send(bytes, timestamp) {
      if (!port) return false
      try {
        port.send(bytes, timestamp)
        return true
      } catch {
        port = null // unplugged mid-send: pick again on the next state change
        pick()
        return false
      }
    },
    clear() {
      const c = (port as (MIDIOutput & { clear?: () => void }) | null)?.clear
      if (!port || typeof c !== 'function') return false
      try {
        c.call(port)
        return true
      } catch {
        return false
      }
    },
    close() {
      closed = true
      acc?.removeEventListener('statechange', pick)
      port = null
    },
  }
}
