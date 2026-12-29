<script setup lang="ts">
/**
 * A Tier-B AGGREGATE widget of the `ui` schema: an editor of one structured value (an envelope, an EQ's
 * bands) that the node keeps in several flat controls, or a list with ports of its own (tracks).
 *
 * The widget's `props.fields` names the bound control ids, positionally matched to the widget's structured
 * keys. Aggregates are built-in only (validateUISchema forbids them for custom nodes), so this trusted
 * mapping never crosses the boundary. Each edit fans out one `update` per field: the host's debounced
 * recordParamEdit coalesces them into a single undo step.
 */
import type { NodeDefinition, Surface, UIWidget } from '@/stores/nodes'
import EnvelopeEditor, { type EnvelopeData } from '@/components/controls/EnvelopeEditor.vue'
import EQEditor, { type EQBand, type EQData } from '@/components/controls/EQEditor.vue'
import WaveformEditor, { type WaveformData } from '@/components/controls/WaveformEditor.vue'
import XYPad, { type XYValue } from '@/components/controls/XYPad.vue'
import TrackListEditor from '@/components/controls/tracks/TrackListEditor.vue'
import { normalizeTracks, trackPorts, type Track } from '@/services/audio/workstation/tracks'
import { useFlowsStore } from '@/stores/flows'

const props = defineProps<{
  widget: UIWidget
  nodeId: string
  definition: NodeDefinition
  values: Record<string, unknown>
  surface: Surface
}>()
const emit = defineEmits<{ update: [controlId: string, value: unknown] }>()

const defaultOf = (id: string): unknown => props.definition.controls.find((c) => c.id === id)?.default

// env: 4 flat controls ↔ { attack, decay, sustain, release }.
const ENV_ORDER: (keyof EnvelopeData)[] = ['attack', 'decay', 'sustain', 'release']

function aggregateFields(): string[] {
  const f = props.widget.props?.fields
  return Array.isArray(f) ? f.map((x) => String(x)) : []
}

/**
 * One aggregate field, read as a number: bound value → the control's declared default → 0. Mirrors
 * each bespoke node's per-field defaults, so a missing field never collapses to a uniform 0. Shared
 * by the env and eq adapters (both fan positional scalar controls into a structured widget value).
 */
function fieldNumber(fields: string[], i: number): number {
  const v = props.values[fields[i]]
  if (typeof v === 'number') return v
  const def = defaultOf(fields[i])
  return typeof def === 'number' ? def : 0
}

function envValue(): EnvelopeData {
  const fields = aggregateFields()
  return {
    attack: fieldNumber(fields, 0),
    decay: fieldNumber(fields, 1),
    sustain: fieldNumber(fields, 2),
    release: fieldNumber(fields, 3),
  }
}

function onEnv(data: EnvelopeData): void {
  const fields = aggregateFields()
  ENV_ORDER.forEach((k, i) => {
    if (fields[i]) emit('update', fields[i], data[k])
  })
}

// eq: 9 flat controls chunked by 3 ↔ { bands: [{frequency,gain,q}×3] } (mirrors bespoke _parametric-eq:
// band b ← [freq_(b+1), gain_(b+1), q_(b+1)]). Positional, like env.
const EQ_BAND_KEYS: (keyof EQBand)[] = ['frequency', 'gain', 'q']
const EQ_BANDS = 3

function eqValue(): EQData {
  const fields = aggregateFields()
  const bands: EQBand[] = []
  for (let b = 0; b < EQ_BANDS; b++) {
    bands.push({
      frequency: fieldNumber(fields, b * 3),
      gain: fieldNumber(fields, b * 3 + 1),
      q: fieldNumber(fields, b * 3 + 2),
    })
  }
  return { bands }
}

function onEq(data: EQData): void {
  const fields = aggregateFields()
  data.bands.forEach((band, b) => {
    EQ_BAND_KEYS.forEach((k, j) => {
      const idx = b * 3 + j
      if (fields[idx]) emit('update', fields[idx], band[k])
    })
  })
}

// wave: 2 heterogeneous fields ↔ { samples[], preset } (mirrors bespoke _wavetable: waveform↔samples,
// preset↔preset). Unlike env/eq the fields are non-numeric, so fall back per-type: array default → [],
// string default → 'sine'.
function waveValue(): WaveformData {
  const fields = aggregateFields()
  const rawSamples = props.values[fields[0]]
  const defSamples = defaultOf(fields[0])
  const samples = Array.isArray(rawSamples)
    ? (rawSamples as number[])
    : Array.isArray(defSamples)
      ? (defSamples as number[])
      : []
  const rawPreset = props.values[fields[1]]
  const defPreset = defaultOf(fields[1])
  const preset = typeof rawPreset === 'string'
    ? rawPreset
    : typeof defPreset === 'string'
      ? defPreset
      : 'sine'
  return { samples, preset: preset as WaveformData['preset'] }
}

function onWave(data: WaveformData): void {
  const fields = aggregateFields()
  if (fields[0]) emit('update', fields[0], data.samples)
  if (fields[1]) emit('update', fields[1], data.preset)
}

// xy: 2 flat controls ↔ { x, y } (both 0..1). Positional, like env; mirrors bespoke xy-pad's
// normalizedX/normalizedY (range min/max stays as separate primitive controls, per the design).
function xyValue(): XYValue {
  const fields = aggregateFields()
  return { x: fieldNumber(fields, 0), y: fieldNumber(fields, 1) }
}

function onXy(data: XYValue): void {
  const fields = aggregateFields()
  if (fields[0]) emit('update', fields[0], data.x)
  if (fields[1]) emit('update', fields[1], data.y)
}

// tracks (Bellows Workstation): one list ↔ the strips. Each track has a level inlet, so the ports
// change with the list (one undo step: the same burst), and wires to a removed track's inlet go.
function tracksValue(): Track[] {
  return normalizeTracks(props.values[props.widget.bind])
}
/** The Tracks input is wired: the band comes from the flow, and the strips only show the panel's. */
function tracksWired(): boolean {
  return !!props.nodeId && (useFlowsStore().activeFlow?.edges ?? []).some((e) => e.target === props.nodeId && e.targetHandle === 'tracks')
}
function onTracks(list: Track[]): void {
  if (tracksWired()) return
  const ports = trackPorts(list)
  emit('update', props.widget.bind, list)
  emit('update', '_dynamicInputs', ports)
  if (!props.nodeId) return
  const valid = new Set([...props.definition.inputs.map((i) => i.id), ...ports.map((p) => p.id)])
  const flows = useFlowsStore()
  const stale = (flows.activeFlow?.edges ?? []).filter((e) => e.target === props.nodeId && !valid.has(e.targetHandle ?? ''))
  if (stale.length) flows.removeEdges(stale.map((e) => e.id))
}
</script>

<template>
  <EnvelopeEditor
    v-if="widget.type === 'env'"
    :model-value="envValue()"
    @update:model-value="onEnv"
  />
  <EQEditor
    v-else-if="widget.type === 'eq'"
    :model-value="eqValue()"
    @update:model-value="onEq"
  />
  <WaveformEditor
    v-else-if="widget.type === 'wave'"
    :model-value="waveValue()"
    @update:model-value="onWave"
  />
  <XYPad
    v-else-if="widget.type === 'xy'"
    :model-value="xyValue()"
    @update:model-value="onXy"
  />
  <TrackListEditor
    v-else-if="widget.type === 'tracks'"
    :model-value="tracksValue()"
    :node-id="nodeId"
    :style-id="String(values.style ?? 'lofi')"
    :compact="surface === 'node'"
    :wired="tracksWired()"
    @update:model-value="onTracks"
  />
</template>
