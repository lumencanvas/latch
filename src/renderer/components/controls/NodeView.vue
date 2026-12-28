<script setup lang="ts">
import type { SampleKind } from '@/services/assets/samples'
/**
 * NodeView — the single interpreter for the declarative `ui` schema (Phase 3 bullet 2). Renders a
 * node's `ui.rows` on either surface, evaluating the same `when` as everything else and delegating
 * primitive widgets to <ControlRenderer> (reuse), Tier-A rich widgets, and Tier-B AGGREGATE widgets
 * (one structured value ↔ several flat controls) to a closed registry private to this file.
 * Presentational: it reads `values` + runtime outputs and emits `update(controlId, value)` (aggregates
 * fan out one per changed field); the host owns the write/undo path. See the DECLARATIVE_UI design doc.
 */
import { computed, reactive } from 'vue'
import type { NodeDefinition, ControlDefinition, UIWidget, Surface } from '@/stores/nodes'
import { runNodeAction } from '@/engine/nodeActions'
import TexturePreview from '@/components/preview/TexturePreview.vue'
import { evaluateWhen } from '@/composables/useControlHelpers'
import { useRuntimeStore } from '@/stores/runtime'
import ControlRenderer from '@/components/controls/ControlRenderer.vue'
import RotaryKnob from '@/components/controls/RotaryKnob.vue'
import AssetPickerControl from '@/components/controls/AssetPickerControl.vue'
import ConnectionSelect from '@/components/connections/ConnectionSelect.vue'
import EnvelopeEditor, { type EnvelopeData } from '@/components/controls/EnvelopeEditor.vue'
import EQEditor, { type EQBand, type EQData } from '@/components/controls/EQEditor.vue'
import WaveformEditor, { type WaveformData } from '@/components/controls/WaveformEditor.vue'
import XYPad, { type XYValue } from '@/components/controls/XYPad.vue'
import TrackListEditor from '@/components/controls/tracks/TrackListEditor.vue'
import { useFlowsStore } from '@/stores/flows'
import { useControlPanelStore } from '@/stores/controlPanel'
import { normalizeTracks, trackPorts, type Track } from '@/services/audio/workstation/tracks'

const props = defineProps<{
  nodeId: string
  definition: NodeDefinition
  values: Record<string, unknown>
  surface: Surface
}>()

const emit = defineEmits<{
  update: [controlId: string, value: unknown]
}>()

const runtimeStore = useRuntimeStore()

/** Primitive widget types delegate to <ControlRenderer>; the rest dispatch below. */
const PRIMITIVES = new Set(['slider', 'number', 'toggle', 'select', 'text', 'code', 'color', 'gradient', 'curve'])

// ── button: runs a node action (E5) inside the click, so permission prompts, pickers, fullscreen
// and windows get the user gesture they require. Works while the flow is stopped.
const actionState = reactive({ pending: new Set<string>(), errors: {} as Record<string, string>, messages: {} as Record<string, string>, lastClicked: '' })

function onAction(w: UIWidget): void {
  const id = w.bind
  delete actionState.errors[id]
  delete actionState.messages[id]
  actionState.lastClicked = id
  actionState.pending.add(id)
  // Called synchronously here, not after an await: the gesture only lasts for this task.
  runNodeAction(props.definition.id, id, props.nodeId, props.values)
    .then((message) => {
      if (typeof message === 'string' && message) actionState.messages[id] = message
    })
    .catch((err: unknown) => {
      actionState.errors[id] = err instanceof Error ? err.message : String(err)
    })
    .finally(() => actionState.pending.delete(id))
}

// A row of only buttons sits side by side, with the last-clicked button's message once below it,
// so a message never pushes the other buttons out from under the pointer.
function isButtonRow(row: { widgets: UIWidget[] }): boolean {
  return row.widgets.length > 1 && row.widgets.every((w) => w.type === 'button')
}
function rowFeedback(row: { widgets: UIWidget[] }): { text: string; error: boolean } | null {
  const id = actionState.lastClicked
  if (!id || !row.widgets.some((w) => w.bind === id)) return null
  if (actionState.errors[id]) return { text: actionState.errors[id], error: true }
  if (actionState.messages[id]) return { text: actionState.messages[id], error: false }
  return null
}

// ── image: a texture output (`source: 'output'`), or an image URL held in a control.
function imageSrc(w: UIWidget): string | null {
  const v = props.values[w.bind]
  return typeof v === 'string' && /^(https:|data:image\/|blob:)/.test(v) ? v : null
}

const controlContext = computed(() => (props.surface === 'node' ? 'canvas' : 'panel'))

/** The rows visible on this surface (the schema's `surfaces`, then each row's). */
const rows = computed(() => {
  const ui = props.definition.ui
  if (!ui) return []
  const surfaces = ui.surfaces ?? ['node', 'panel']
  if (!surfaces.includes(props.surface)) return []
  return ui.rows.filter((r) => !r.surfaces || r.surfaces.includes(props.surface))
})

// The Properties panel's "expose to Control Panel", for the widgets bound to a control (auto-layout
// nodes have it on every control; a `ui` node lost it when its panel became this view).
const controlPanel = useControlPanelStore()
function exposable(w: UIWidget): boolean {
  // Values a Control Panel widget can hold (primitives and knobs), not editors of whole structures.
  return props.surface === 'panel' && !!props.nodeId && w.source !== 'output' && (PRIMITIVES.has(w.type) || w.type === 'knob') && !!controlFor(w.bind)
}
function isExposed(w: UIWidget): boolean {
  return controlPanel.isControlExposed(props.nodeId, w.bind)
}
function toggleExposed(w: UIWidget): void {
  if (isExposed(w)) controlPanel.unexposeControl(props.nodeId, w.bind)
  else controlPanel.exposeControl(props.nodeId, w.bind, w.label ?? controlFor(w.bind)?.label ?? w.bind)
}

function controlFor(bind: string): ControlDefinition | undefined {
  return props.definition.controls.find((c) => c.id === bind)
}

function isVisible(when: UIWidget['when']): boolean {
  return evaluateWhen(when, props.values)
}

/** Read the bound value — a control value, or a runtime output for `source: 'output'`. */
function readValue(w: UIWidget): unknown {
  if (w.source === 'output') {
    return runtimeStore.getNodeMetrics(props.nodeId)?.outputValues?.[w.bind]
  }
  return props.values[w.bind]
}

function readout(w: UIWidget): string {
  const v = readValue(w)
  if (v === undefined || v === null) return '—'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(3)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'string') return v
  return typeof v === 'object' ? 'Object' : String(v)
}

/**
 * What a readout shows on the node itself. Text there wraps and stops after a few lines (the
 * Properties panel and the tooltip have all of it), so a long message can't stretch the node.
 * `props.tail` (characters) shows the end instead of the start, for text that grows, such as an
 * Agent's running commentary.
 */
function nodeReadout(w: UIWidget): string {
  const text = readout(w)
  const tail = typeof w.props?.tail === 'number' ? w.props.tail : 0
  return props.surface === 'node' && tail > 0 && text.length > tail ? `…${text.slice(-tail).replace(/^\S*\s/, '')}` : text
}

function num(w: UIWidget, key: string, fallback: number): number {
  const fromWidget = w.props?.[key]
  if (typeof fromWidget === 'number') return fromWidget
  const fromControl = controlFor(w.bind)?.props?.[key]
  return typeof fromControl === 'number' ? fromControl : fallback
}
function str(w: UIWidget, key: string, fallback: string): string {
  const fromWidget = w.props?.[key]
  if (typeof fromWidget === 'string') return fromWidget
  // As num(): the bound control's props (an Endpoint picker's protocol lives on its control; without
  // this it listed WebSocket connections instead of AI Endpoints).
  const fromControl = controlFor(w.bind)?.props?.[key]
  return typeof fromControl === 'string' ? fromControl : fallback
}

// Typed value accessors — kept in <script> so the template avoids `|` union casts (which the
// vue/no-deprecated-filter lint rule reads as a filter pipe).
function assetValue(w: UIWidget): string | null {
  const v = props.values[w.bind]
  return typeof v === 'string' ? v : null
}
function connectionValue(w: UIWidget): string | undefined {
  const v = props.values[w.bind]
  return typeof v === 'string' ? v : undefined
}
/** The samples (S1) an asset widget offers, from its `samples` prop. */
function sampleKind(w: UIWidget): SampleKind | undefined {
  // The widget's own prop, else the bound control's (one place to say it, both surfaces show it).
  const own = str(w, 'samples', '') || (controlFor(w.bind)?.props?.samples as string | undefined)
  return (own || undefined) as SampleKind | undefined
}

function assetType(w: UIWidget): 'image' | 'video' | 'audio' | 'all' {
  const t = str(w, 'assetType', 'all')
  return t === 'image' || t === 'video' || t === 'audio' ? t : 'all'
}

// ── Tier-B aggregate widgets: one structured value ↔ several flat controls ──────────────────────
// The widget's `props.fields` names the bound control ids, positionally matched to the widget's
// structured keys. Aggregates are built-in only (validateUISchema forbids them for custom nodes), so
// this trusted mapping never crosses the boundary. Each edit fans out one `update` per field — the
// host's debounced recordParamEdit coalesces them into a single undo step.
const ENV_ORDER: (keyof EnvelopeData)[] = ['attack', 'decay', 'sustain', 'release']

function aggregateFields(w: UIWidget): string[] {
  const f = w.props?.fields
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
  const def = controlFor(fields[i])?.default
  return typeof def === 'number' ? def : 0
}

function envValue(w: UIWidget): EnvelopeData {
  const fields = aggregateFields(w)
  return {
    attack: fieldNumber(fields, 0),
    decay: fieldNumber(fields, 1),
    sustain: fieldNumber(fields, 2),
    release: fieldNumber(fields, 3),
  }
}

function onEnv(w: UIWidget, data: EnvelopeData): void {
  const fields = aggregateFields(w)
  ENV_ORDER.forEach((k, i) => {
    if (fields[i]) emit('update', fields[i], data[k])
  })
}

// eq: 9 flat controls chunked by 3 ↔ { bands: [{frequency,gain,q}×3] } (mirrors bespoke _parametric-eq:
// band b ← [freq_(b+1), gain_(b+1), q_(b+1)]). Positional, like env.
const EQ_BAND_KEYS: (keyof EQBand)[] = ['frequency', 'gain', 'q']
const EQ_BANDS = 3

function eqValue(w: UIWidget): EQData {
  const fields = aggregateFields(w)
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

function onEq(w: UIWidget, data: EQData): void {
  const fields = aggregateFields(w)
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
function waveValue(w: UIWidget): WaveformData {
  const fields = aggregateFields(w)
  const rawSamples = props.values[fields[0]]
  const defSamples = controlFor(fields[0])?.default
  const samples = Array.isArray(rawSamples)
    ? (rawSamples as number[])
    : Array.isArray(defSamples)
      ? (defSamples as number[])
      : []
  const rawPreset = props.values[fields[1]]
  const defPreset = controlFor(fields[1])?.default
  const preset = typeof rawPreset === 'string'
    ? rawPreset
    : typeof defPreset === 'string'
      ? defPreset
      : 'sine'
  return { samples, preset: preset as WaveformData['preset'] }
}

function onWave(w: UIWidget, data: WaveformData): void {
  const fields = aggregateFields(w)
  if (fields[0]) emit('update', fields[0], data.samples)
  if (fields[1]) emit('update', fields[1], data.preset)
}

// xy: 2 flat controls ↔ { x, y } (both 0..1). Positional, like env; mirrors bespoke xy-pad's
// normalizedX/normalizedY (range min/max stays as separate primitive controls, per the design).
function xyValue(w: UIWidget): XYValue {
  const fields = aggregateFields(w)
  return { x: fieldNumber(fields, 0), y: fieldNumber(fields, 1) }
}

function onXy(w: UIWidget, data: XYValue): void {
  const fields = aggregateFields(w)
  if (fields[0]) emit('update', fields[0], data.x)
  if (fields[1]) emit('update', fields[1], data.y)
}

// tracks (Bellows Workstation): one list ↔ the strips. Each track has a level inlet, so the ports
// change with the list (one undo step: the same burst), and wires to a removed track's inlet go.
function tracksValue(w: UIWidget): Track[] {
  return normalizeTracks(props.values[w.bind])
}
/** The Tracks input is wired: the band comes from the flow, and the strips only show the panel's. */
function tracksWired(): boolean {
  return !!props.nodeId && (useFlowsStore().activeFlow?.edges ?? []).some((e) => e.target === props.nodeId && e.targetHandle === 'tracks')
}
function onTracks(w: UIWidget, list: Track[]): void {
  if (tracksWired()) return
  const ports = trackPorts(list)
  emit('update', w.bind, list)
  emit('update', '_dynamicInputs', ports)
  if (!props.nodeId) return
  const valid = new Set([...props.definition.inputs.map((i) => i.id), ...ports.map((p) => p.id)])
  const flows = useFlowsStore()
  const stale = (flows.activeFlow?.edges ?? []).filter((e) => e.target === props.nodeId && !valid.has(e.targetHandle ?? ''))
  if (stale.length) flows.removeEdges(stale.map((e) => e.id))
}
</script>

<template>
  <div
    class="node-view"
    :class="`nv-${surface}`"
  >
    <template
      v-for="(row, ri) in rows"
      :key="ri"
    >
      <div
        v-if="isVisible(row.when)"
        class="nv-row"
        :class="{ 'nv-button-row': isButtonRow(row), 'nv-inline-row': row.inline }"
      >
        <span
          v-if="row.label"
          class="nv-row-label"
        >{{ row.label }}</span>
        <template
          v-for="(w, wi) in row.widgets"
          :key="wi"
        >
          <!-- @mousedown.stop: on the canvas surface a widget lives inside a draggable Vue Flow node;
               without this, dragging inside an editor (envelope/waveform curve, xy pad) would drag the
               NODE instead of editing. The bespoke SFCs wrapped their editors the same way. -->
          <div
            v-if="isVisible(w.when)"
            class="nv-widget"
            :data-bind-node="nodeId || undefined"
            :data-bind-control="w.bind"
            :data-bind-action="w.type === 'button' ? '' : undefined"
            @mousedown.stop
          >
            <label
              v-if="w.label && w.type !== 'button'"
              class="nv-label"
            >{{ w.label }}</label>
            <button
              v-if="exposable(w)"
              type="button"
              class="nv-expose"
              :class="{ active: isExposed(w) }"
              :aria-pressed="isExposed(w)"
              :title="isExposed(w) ? 'Remove from Control Panel' : 'Expose to Control Panel'"
              :aria-label="`${isExposed(w) ? 'Remove' : 'Expose'} ${w.label ?? w.bind} ${isExposed(w) ? 'from' : 'to'} the Control Panel`"
              @click="toggleExposed(w)"
            >
              {{ isExposed(w) ? '✓' : '+' }}
            </button>

            <!-- Primitives → reuse <ControlRenderer> -->
            <ControlRenderer
              v-if="PRIMITIVES.has(w.type) && controlFor(w.bind)"
              :control="controlFor(w.bind) as ControlDefinition"
              :model-value="values[w.bind]"
              :context="controlContext"
              @update="(v) => emit('update', w.bind, v)"
            />

            <!-- Knob -->
            <RotaryKnob
              v-else-if="w.type === 'knob'"
              :model-value="(values[w.bind] as number) ?? num(w, 'default', 0)"
              :min="num(w, 'min', 0)"
              :max="num(w, 'max', 1)"
              :step="num(w, 'step', 0.01)"
              :accent-color="str(w, 'accentColor', 'var(--color-primary-400)')"
              @update:model-value="(v: number) => emit('update', w.bind, v)"
            />

            <!-- Asset picker -->
            <AssetPickerControl
              v-else-if="w.type === 'asset'"
              :model-value="assetValue(w)"
              :asset-type="assetType(w)"
              :samples="sampleKind(w)"
              @update:model-value="(v) => emit('update', w.bind, v)"
            />

            <!-- Connection -->
            <ConnectionSelect
              v-else-if="w.type === 'connection'"
              :model-value="connectionValue(w)"
              :protocol="str(w, 'protocol', 'websocket')"
              @update:model-value="(v) => emit('update', w.bind, v)"
            />

            <!-- Readout (control value or runtime output). A runtime output changes live, so it becomes a
                 named polite status region (announced on change); a static control-value readout stays a
                 plain text span (its content is already in the a11y tree, no live-region spam). -->
            <span
              v-else-if="w.type === 'readout'"
              class="nv-readout"
              :role="w.source === 'output' ? 'status' : undefined"
              :aria-live="w.source === 'output' ? 'polite' : undefined"
              :aria-label="w.source === 'output' && w.label ? `${w.label}: ${readout(w)}` : undefined"
              :title="surface === 'node' && readout(w).length > 40 ? readout(w) : undefined"
            >{{ nodeReadout(w) }}</span>

            <!-- Envelope (Tier-B aggregate: ADSR ↔ 4 flat controls) -->
            <EnvelopeEditor
              v-else-if="w.type === 'env'"
              :model-value="envValue(w)"
              @update:model-value="(v: EnvelopeData) => onEnv(w, v)"
            />

            <!-- Parametric EQ (Tier-B aggregate: 3 bands ↔ 9 flat controls) -->
            <EQEditor
              v-else-if="w.type === 'eq'"
              :model-value="eqValue(w)"
              @update:model-value="(v: EQData) => onEq(w, v)"
            />

            <!-- Wavetable (Tier-B aggregate: samples[] + preset ↔ 2 flat controls) -->
            <WaveformEditor
              v-else-if="w.type === 'wave'"
              :model-value="waveValue(w)"
              @update:model-value="(v: WaveformData) => onWave(w, v)"
            />

            <!-- XY pad (Tier-B aggregate: {x,y} ↔ 2 flat controls) -->
            <XYPad
              v-else-if="w.type === 'xy'"
              :model-value="xyValue(w)"
              @update:model-value="(v: XYValue) => onXy(w, v)"
            />

            <!-- Tracks (Tier-B aggregate: the Workstation's track list) -->
            <TrackListEditor
              v-else-if="w.type === 'tracks'"
              :model-value="tracksValue(w)"
              :node-id="nodeId"
              :style-id="String(values.style ?? 'lofi')"
              :compact="surface === 'node'"
              :wired="tracksWired()"
              @update:model-value="(v: Track[]) => onTracks(w, v)"
            />

            <!-- Button: a node action, run inside the click (E5) -->
            <template v-else-if="w.type === 'button'">
              <button
                type="button"
                class="nv-button nodrag"
                :disabled="actionState.pending.has(w.bind)"
                :aria-busy="actionState.pending.has(w.bind)"
                @click="onAction(w)"
              >
                {{ w.label ?? w.bind }}
              </button>
              <template v-if="!isButtonRow(row)">
                <span
                  v-if="actionState.errors[w.bind]"
                  class="nv-action-error"
                  role="alert"
                >{{ actionState.errors[w.bind] }}</span>
                <span
                  v-else-if="actionState.messages[w.bind]"
                  class="nv-action-message"
                  role="status"
                >{{ actionState.messages[w.bind] }}</span>
              </template>
            </template>

            <!-- Image: a texture output, or an image URL from a control -->
            <TexturePreview
              v-else-if="w.type === 'image' && w.source === 'output'"
              :node-id="nodeId"
              :port-id="w.bind"
              :width="num(w, 'width', 120)"
              :height="num(w, 'height', 80)"
              :show-placeholder="true"
            />
            <img
              v-else-if="w.type === 'image' && imageSrc(w)"
              class="nv-image"
              :src="imageSrc(w) ?? undefined"
              :alt="w.label ?? ''"
              :style="{ maxWidth: `${num(w, 'width', 120)}px`, maxHeight: `${num(w, 'height', 80)}px` }"
            >
          </div>
        </template>
        <span
          v-if="isButtonRow(row) && rowFeedback(row)"
          :class="rowFeedback(row)!.error ? 'nv-action-error' : 'nv-action-message'"
          :role="rowFeedback(row)!.error ? 'alert' : 'status'"
        >{{ rowFeedback(row)!.text }}</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.node-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.nv-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.nv-widget {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.nv-panel .nv-widget > :not(.nv-label):not(.nv-expose) {
  min-width: 0;
}

/* A button's message or error goes on the line below it. */
.nv-widget:has(> .nv-button) {
  flex-wrap: wrap;
}

/* After the control, at the row's end, so it never pushes the control out of the panel. */
.nv-expose {
  order: 99;
  flex-shrink: 0;
  margin-left: auto;
  width: 18px;
  height: 18px;
  padding: 0;
  line-height: 16px;
  font-size: 11px;
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  color: var(--color-neutral-500);
  cursor: pointer;
}

.nv-expose:hover {
  background: var(--color-neutral-200);
  color: var(--color-neutral-700);
}

.nv-expose.active {
  background: var(--color-primary-500);
  border-color: var(--color-primary-500);
  color: white;
}

.nv-expose:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}

.nv-row-label,
.nv-label {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.nv-readout {
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-primary-500);
  overflow-wrap: anywhere;
}

/* On the node, a long message wraps at a fixed width and stops after four lines, instead of
   stretching the node across the canvas. */
.nv-node .nv-readout {
  display: -webkit-box;
  max-width: 240px;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  line-clamp: 4;
}

.nv-button {
  padding: var(--space-1) var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-800);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-400);
  cursor: pointer;
}

.nv-button:hover:not(:disabled) {
  border-color: var(--color-neutral-600);
}

.nv-button:disabled {
  cursor: progress;
  opacity: 0.6;
}

.nv-button:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}

.nv-inline-row {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
}

.nv-button-row {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
}

.nv-action-error,
.nv-action-message {
  /* Its own line under the button, wrapping inside the node instead of widening it. */
  flex-basis: 100%;
  contain: inline-size;
  overflow-wrap: anywhere;
}

.nv-action-error {
  font-size: var(--font-size-xs);
  color: var(--color-error-700);
}

.nv-action-message {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
}

.nv-image {
  display: block;
  object-fit: contain;
}
</style>
