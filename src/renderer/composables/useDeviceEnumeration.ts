/** The cameras, microphones and MIDI ports a device control offers (`props.deviceType`). */

import { ref } from 'vue'
import { midiPortNames } from '@/services/midi/midi'

export interface DeviceOption {
  value: string
  label: string
}

export type DeviceType = 'audio-input' | 'video-input' | 'midi-input' | 'midi-output'

const ANY_MICROPHONE = { value: 'default', label: 'Default Microphone' }
const ANY_CAMERA = { value: 'default', label: 'Default Camera' }
// MIDI ports go by name ('' = every input / the first output); see services/midi/midi.ts.
const ANY_MIDI_INPUT = { value: '', label: 'All MIDI inputs' }
const ANY_MIDI_OUTPUT = { value: '', label: 'First MIDI output' }

const microphones = ref<DeviceOption[]>([ANY_MICROPHONE])
const cameras = ref<DeviceOption[]>([ANY_CAMERA])
const midiInputs = ref<DeviceOption[]>([ANY_MIDI_INPUT])
const midiOutputs = ref<DeviceOption[]>([ANY_MIDI_OUTPUT])

/**
 * `read`, as often as a picker is drawn but at most every 2 s: not every browser says when what it
 * can name changed.
 */
function sometimes(read: () => Promise<void>): () => void {
  let readAt = -Infinity
  return () => {
    const now = performance.now()
    if (now - readAt < 2000) return
    readAt = now
    void read()
  }
}

/**
 * Reads the cameras and microphones. It never asks for either: a picker opening must not show the
 * browser's prompt. Until one is allowed, the browser says only that there are some, unnamed.
 */
async function readMedia(): Promise<void> {
  const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? []
  const choices = (kind: MediaDeviceKind, word: string): DeviceOption[] =>
    all
      .filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default')
      .map((d) => ({ value: d.deviceId, label: d.label || `${word} ${d.deviceId.slice(0, 8)}` }))
  microphones.value = [ANY_MICROPHONE, ...choices('audioinput', 'Microphone')]
  cameras.value = [ANY_CAMERA, ...choices('videoinput', 'Camera')]
}
const refreshMedia = sometimes(readMedia)

let watching = false

/** Reads them when one is plugged in or out, and when the person lets the browser use one. */
function watchMedia(): void {
  if (watching) return
  watching = true
  navigator.mediaDevices?.addEventListener?.('devicechange', () => void readMedia())
  for (const name of ['microphone', 'camera'] as PermissionName[]) {
    navigator.permissions
      ?.query({ name })
      .then((permission) => permission.addEventListener('change', () => void readMedia()))
      .catch(() => {}) // Not a permission this browser can tell of.
  }
}

/** Reads the MIDI ports, once MIDI is allowed (`midiPortNames`), for the same reason. */
const refreshMidi = sometimes(async () => {
  const [ins, outs] = await Promise.all([midiPortNames('input'), midiPortNames('output')])
  midiInputs.value = [ANY_MIDI_INPUT, ...ins.map((n) => ({ value: n, label: n }))]
  midiOutputs.value = [ANY_MIDI_OUTPUT, ...outs.map((n) => ({ value: n, label: n }))]
})

function devices(type: DeviceType): DeviceOption[] {
  switch (type) {
    case 'audio-input':
    case 'video-input':
      watchMedia()
      refreshMedia()
      return type === 'audio-input' ? microphones.value : cameras.value
    case 'midi-input':
    case 'midi-output':
      refreshMidi()
      return type === 'midi-input' ? midiInputs.value : midiOutputs.value
    default:
      return []
  }
}

/**
 * The devices of a type to choose from, and the one `picked` if it isn't among them (unplugged, or
 * picked on another computer), so a picker is never blank. Reactive: the lists fill in once known.
 */
export function getDeviceOptions(type: DeviceType, picked?: unknown): DeviceOption[] {
  const here = devices(type)
  if (typeof picked !== 'string' || !picked || here.some((d) => d.value === picked)) return here
  // A browser's id for a device, which says nothing to a person.
  const name = /^[0-9a-f]{64}$/.test(picked) ? 'Saved device' : picked
  return [...here, { value: picked, label: `${name} (not found)` }]
}
