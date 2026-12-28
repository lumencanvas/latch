<script setup lang="ts">
/**
 * NodeView — the single interpreter for the declarative `ui` schema (Phase 3 bullet 2). Renders a
 * node's `ui.rows` on either surface, evaluating the same `when` as everything else and delegating
 * primitive widgets to <ControlRenderer> (reuse), Tier-A rich widgets here, and Tier-B AGGREGATE widgets
 * (one structured value ↔ several flat controls) to <AggregateWidget>.
 * Presentational: it reads `values` + runtime outputs and emits `update(controlId, value)`; the host owns
 * the write/undo path. See the DECLARATIVE_UI design doc.
 */
import { computed } from 'vue'
import type { NodeDefinition, ControlDefinition, UIWidget, Surface } from '@/stores/nodes'
import TexturePreview from '@/components/preview/TexturePreview.vue'
import { evaluateWhen } from '@/composables/useControlHelpers'
import { useNodeActions } from '@/composables/useNodeActions'
import type { SampleKind } from '@/services/assets/samples'
import { useRuntimeStore } from '@/stores/runtime'
import AggregateWidget from '@/components/controls/AggregateWidget.vue'
import { AGGREGATES } from '@/components/controls/aggregates'
import ControlRenderer from '@/components/controls/ControlRenderer.vue'
import RotaryKnob from '@/components/controls/RotaryKnob.vue'
import AssetPickerControl from '@/components/controls/AssetPickerControl.vue'
import ConnectionSelect from '@/components/connections/ConnectionSelect.vue'
import { useControlPanelStore } from '@/stores/controlPanel'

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

const actions = useNodeActions(() => ({ type: props.definition.id, nodeId: props.nodeId, values: props.values }))

// A row of only buttons sits side by side, with the last-clicked button's message once below it,
// so a message never pushes the other buttons out from under the pointer.
function isButtonRow(row: { widgets: UIWidget[] }): boolean {
  return row.widgets.length > 1 && row.widgets.every((w) => w.type === 'button')
}
const feedbackOf = (row: { widgets: UIWidget[] }) => actions.lastSaid(row.widgets.map((w) => w.bind))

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

            <!-- One structured value over several flat controls (envelope, EQ, wavetable, XY pad, tracks) -->
            <AggregateWidget
              v-else-if="AGGREGATES.has(w.type)"
              :widget="w"
              :node-id="nodeId"
              :definition="definition"
              :values="values"
              :surface="surface"
              @update="(id, v) => emit('update', id, v)"
            />

            <!-- Button: a node action, run inside the click (E5) -->
            <template v-else-if="w.type === 'button'">
              <button
                type="button"
                class="nv-button nodrag"
                :disabled="actions.pending.has(w.bind)"
                :aria-busy="actions.pending.has(w.bind)"
                @click="actions.run(w.bind)"
              >
                {{ w.label ?? w.bind }}
              </button>
              <template v-if="!isButtonRow(row)">
                <span
                  v-if="actions.errors[w.bind]"
                  class="nv-action-error"
                  role="alert"
                >{{ actions.errors[w.bind] }}</span>
                <span
                  v-else-if="actions.messages[w.bind]"
                  class="nv-action-message"
                  role="status"
                >{{ actions.messages[w.bind] }}</span>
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
          v-if="isButtonRow(row) && feedbackOf(row)"
          :class="feedbackOf(row)!.error ? 'nv-action-error' : 'nv-action-message'"
          :role="feedbackOf(row)!.error ? 'alert' : 'status'"
        >{{ feedbackOf(row)!.text }}</span>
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
