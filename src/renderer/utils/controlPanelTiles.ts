/**
 * Which nodes the Control Panel shows as tiles, and the controls each tile sets. The panel builds
 * its tiles from this, and a scene saves these controls with the exposed ones: what a performer
 * sets on the panel is what a scene brings back (scenes used to save only exposed controls, so the
 * panel's own faders, knobs and pads were left out).
 */
import type { NodeDefinition } from '@/stores/nodes'

/** Nodes with a hand-built control tile. A node can instead declare `performance` (E4). */
export const CONTROL_TILE_TYPES: readonly string[] = ['slider', 'knob', 'trigger', 'xy-pad', 'lfo', 'envelope-visual', 'parametric-eq', 'wavetable', 'keyboard', 'synth', 'gamepad-visual']

/** Nodes shown as a read-only tile. */
export const MONITOR_TILE_TYPES: readonly string[] = ['monitor', 'oscilloscope', 'main-output']

/**
 * The controls each hand-built tile sets. A trigger, a keyboard and a gamepad are played, not set,
 * so a scene leaves them alone, as it does a node's other settings (a Knob's range, say).
 */
const TILE_CONTROLS: Readonly<Record<string, readonly string[]>> = {
  slider: ['value'],
  knob: ['value'],
  'xy-pad': ['normalizedX', 'normalizedY'],
  lfo: ['frequency', 'amplitude'],
  'envelope-visual': ['attack', 'decay', 'sustain', 'release'],
  'parametric-eq': ['freq1', 'gain1', 'q1', 'freq2', 'gain2', 'q2', 'freq3', 'gain3', 'q3'],
  wavetable: ['preset', 'waveform'],
  synth: [
    'instrument', 'volume', 'attack', 'decay', 'sustain', 'release', 'cutoff', 'resonance', 'filterEnv',
    'brightness', 'damping', 'detune', 'm_tone', 'm_attack', 'm_release', 'm_length', 'm_vibrato',
  ],
}

/** Whether a node of this type has a tile on the panel. */
export function hasPanelTile(nodeType: string, def: NodeDefinition | undefined): boolean {
  return !!def?.performance || CONTROL_TILE_TYPES.includes(nodeType) || MONITOR_TILE_TYPES.includes(nodeType)
}

/** The controls a node's tile sets: a hand-built tile's, or every control of a declared (E4) tile. */
export function tileControls(nodeType: string, def: NodeDefinition | undefined): readonly string[] {
  if (def?.performance) return def.controls.map((c) => c.id)
  return TILE_CONTROLS[nodeType] ?? []
}
