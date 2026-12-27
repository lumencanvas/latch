<script setup lang="ts">
import { computed, ref } from 'vue'
import type { NodeProps } from '@vue-flow/core'
import { ChevronDown, ChevronRight, Music } from '@lucide/vue'
import { categoryMeta, type NodeDefinition, useNodesStore } from '@/stores/nodes'
import { useFlowsStore } from '@/stores/flows'
import RotaryKnob from '@/components/controls/RotaryKnob.vue'
import { SYNTH_SOUNDS } from './sounds'
import NodePorts from '@/components/nodes/NodePorts.vue'

const props = defineProps<NodeProps>()
const flowsStore = useFlowsStore()
const nodesStore = useNodesStore()

const isCollapsed = ref(false)

// Sound is made by the node's executor (bellows), never by this panel: the panel used to run its
// own oscillators straight to the speakers, bypassing Audio Output and holding notes forever.

// Get definition from nodesStore
const definition = computed<NodeDefinition | null>(() => {
  const nodeType = (props.data?.nodeType as string) ?? 'synth'
  return nodesStore.getDefinition(nodeType) ?? props.data?.definition ?? null
})

const categoryColor = computed(() => {
  if (!definition.value) return 'var(--color-neutral-400)'
  return categoryMeta[definition.value.category]?.color ?? 'var(--color-neutral-400)'
})


// Control values
const instrument = computed({
  get: () => (props.data?.instrument as string) ?? 'sine',
  set: (value: string) => flowsStore.updateNodeData(props.id, { instrument: value }),
})

const volume = computed({
  get: () => (props.data?.volume as number) ?? -6,
  set: (value: number) => flowsStore.updateNodeData(props.id, { volume: value }),
})

const attack = computed({
  get: () => (props.data?.attack as number) ?? 0.01,
  set: (value: number) => flowsStore.updateNodeData(props.id, { attack: value }),
})

const decay = computed({
  get: () => (props.data?.decay as number) ?? 0.1,
  set: (value: number) => flowsStore.updateNodeData(props.id, { decay: value }),
})

const sustain = computed({
  get: () => (props.data?.sustain as number) ?? 0.7,
  set: (value: number) => flowsStore.updateNodeData(props.id, { sustain: value }),
})

const release = computed({
  get: () => (props.data?.release as number) ?? 0.3,
  set: (value: number) => flowsStore.updateNodeData(props.id, { release: value }),
})

// Moog-specific
const cutoff = computed({
  get: () => (props.data?.cutoff as number) ?? 2000,
  set: (value: number) => flowsStore.updateNodeData(props.id, { cutoff: value }),
})

const resonance = computed({
  get: () => (props.data?.resonance as number) ?? 1,
  set: (value: number) => flowsStore.updateNodeData(props.id, { resonance: value }),
})

const filterEnv = computed({
  get: () => (props.data?.filterEnv as number) ?? 0.5,
  set: (value: number) => flowsStore.updateNodeData(props.id, { filterEnv: value }),
})

// Pluck-specific
const brightness = computed({
  get: () => (props.data?.brightness as number) ?? 0.5,
  set: (value: number) => flowsStore.updateNodeData(props.id, { brightness: value }),
})

const damping = computed({
  get: () => (props.data?.damping as number) ?? 0.5,
  set: (value: number) => flowsStore.updateNodeData(props.id, { damping: value }),
})

// Pad-specific
const detune = computed({
  get: () => (props.data?.detune as number) ?? 10,
  set: (value: number) => flowsStore.updateNodeData(props.id, { detune: value }),
})

// Dials for the modelled instruments (0 = as designed)
const MACRO_KNOBS = [
  { id: 'm_tone', label: 'Tone', min: -1 },
  { id: 'm_attack', label: 'Atk', min: -1 },
  { id: 'm_release', label: 'Rel', min: -1 },
  { id: 'm_length', label: 'Length', min: -1 },
  { id: 'm_vibrato', label: 'Vib', min: 0 },
]
function macroValue(id: string): number {
  const v = props.data?.[id]
  return typeof v === 'number' ? v : 0
}
function setMacro(id: string, value: number) {
  flowsStore.updateNodeData(props.id, { [id]: value })
}
const fmtMacro = (v: number) => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${Math.round(v * 100)}`)

// Current input values
const currentNote = computed(() => (props.data?.note as number) ?? 60)
const currentGate = computed(() => (props.data?.gate as boolean) ?? false)

const instrumentNames: Record<string, string> = Object.fromEntries(SYNTH_SOUNDS.map((x) => [x.value, x.label]))
const instrumentControls: Record<string, string[]> = Object.fromEntries(SYNTH_SOUNDS.map((x) => [x.value, x.knobs]))

const visibleControls = computed(() => instrumentControls[instrument.value] ?? ['volume'])

function toggleCollapse() {
  isCollapsed.value = !isCollapsed.value
}

</script>

<template>
  <div
    class="synth-node"
    :class="{ selected: props.selected, collapsed: isCollapsed }"
  >
    <NodePorts
      :node-id="props.id"
      node-type="synth"
      :selected="props.selected"
      layout="centered"
    />

    <!-- Node Content -->
    <div class="node-content">
      <!-- Header -->
      <div
        class="node-header"
        :style="{ borderLeftColor: categoryColor }"
      >
        <Music
          :size="14"
          class="header-icon"
        />
        <span class="node-title">Synth</span>
        <button
          class="node-collapse-btn"
          :aria-label="isCollapsed ? 'Expand node' : 'Collapse node'"
          :aria-expanded="!isCollapsed"
          @click.stop="toggleCollapse"
        >
          <ChevronDown
            v-if="!isCollapsed"
            :size="14"
          />
          <ChevronRight
            v-else
            :size="14"
          />
        </button>
      </div>

      <!-- Body -->
      <div
        v-if="!isCollapsed"
        class="node-body"
      >
        <!-- Instrument Selector -->
        <div class="control-row instrument-row">
          <label>Instrument</label>
          <select
            v-model="instrument"
            @mousedown.stop
          >
            <option
              v-for="opt in SYNTH_SOUNDS"
              :key="opt.value"
              :value="opt.value"
            >
              {{ opt.label }}
            </option>
          </select>
        </div>

        <!-- Dynamic Controls with Knobs -->
        <div
          class="knobs-grid"
          @mousedown.stop
        >
          <!-- Volume -->
          <RotaryKnob
            v-if="visibleControls.includes('volume')"
            v-model="volume"
            :min="-60"
            :max="0"
            :step="1"
            label="Vol"
            size="small"
            accent-color="#f59e0b"
            :value-format="(v: number) => `${v}dB`"
          />

          <!-- Attack -->
          <RotaryKnob
            v-if="visibleControls.includes('attack')"
            v-model="attack"
            :min="0.001"
            :max="2"
            :step="0.001"
            label="Atk"
            size="small"
            accent-color="#f59e0b"
            :value-format="(v: number) => `${v.toFixed(2)}s`"
          />

          <!-- Decay -->
          <RotaryKnob
            v-if="visibleControls.includes('decay')"
            v-model="decay"
            :min="0.001"
            :max="2"
            :step="0.001"
            label="Dec"
            size="small"
            accent-color="#f59e0b"
            :value-format="(v: number) => `${v.toFixed(2)}s`"
          />

          <!-- Sustain -->
          <RotaryKnob
            v-if="visibleControls.includes('sustain')"
            v-model="sustain"
            :min="0"
            :max="1"
            :step="0.01"
            label="Sus"
            size="small"
            accent-color="#f59e0b"
            :value-format="(v: number) => `${Math.round(v * 100)}%`"
          />

          <!-- Release -->
          <RotaryKnob
            v-if="visibleControls.includes('release')"
            v-model="release"
            :min="0.001"
            :max="5"
            :step="0.001"
            label="Rel"
            size="small"
            accent-color="#f59e0b"
            :value-format="(v: number) => `${v.toFixed(2)}s`"
          />

          <!-- Cutoff (Moog) -->
          <RotaryKnob
            v-if="visibleControls.includes('cutoff')"
            v-model="cutoff"
            :min="20"
            :max="20000"
            :step="10"
            label="Cut"
            size="small"
            accent-color="#ec4899"
            :value-format="(v: number) => v >= 1000 ? `${(v/1000).toFixed(1)}k` : `${Math.round(v)}`"
          />

          <!-- Resonance (Moog) -->
          <RotaryKnob
            v-if="visibleControls.includes('resonance')"
            v-model="resonance"
            :min="0.1"
            :max="30"
            :step="0.1"
            label="Res"
            size="small"
            accent-color="#ec4899"
            :value-format="(v: number) => v.toFixed(1)"
          />

          <!-- Filter Env (Moog) -->
          <RotaryKnob
            v-if="visibleControls.includes('filterEnv')"
            v-model="filterEnv"
            :min="0"
            :max="1"
            :step="0.01"
            label="FEnv"
            size="small"
            accent-color="#ec4899"
            :value-format="(v: number) => `${Math.round(v * 100)}%`"
          />

          <!-- Brightness (Piano/Pluck) -->
          <RotaryKnob
            v-if="visibleControls.includes('brightness')"
            v-model="brightness"
            :min="0"
            :max="1"
            :step="0.01"
            label="Bright"
            size="small"
            accent-color="#22c55e"
            :value-format="(v: number) => `${Math.round(v * 100)}%`"
          />

          <!-- Damping (Pluck) -->
          <RotaryKnob
            v-if="visibleControls.includes('damping')"
            v-model="damping"
            :min="0"
            :max="1"
            :step="0.01"
            label="Damp"
            size="small"
            accent-color="#22c55e"
            :value-format="(v: number) => `${Math.round(v * 100)}%`"
          />

          <!-- Modelled-instrument dials -->
          <template
            v-for="k in MACRO_KNOBS"
            :key="k.id"
          >
            <RotaryKnob
              v-if="visibleControls.includes(k.id)"
              :model-value="macroValue(k.id)"
              :min="k.min"
              :max="1"
              :step="0.01"
              :label="k.label"
              size="small"
              accent-color="#a855f7"
              :value-format="fmtMacro"
              @update:model-value="(v: number) => setMacro(k.id, v)"
            />
          </template>

          <!-- Detune (Pad) -->
          <RotaryKnob
            v-if="visibleControls.includes('detune')"
            v-model="detune"
            :min="0"
            :max="50"
            :step="1"
            label="Detune"
            size="small"
            accent-color="#3b82f6"
            :value-format="(v: number) => `${v}c`"
          />
        </div>

        <!-- Status indicator -->
        <div class="status-row">
          <span class="status-label">Note:</span>
          <span class="status-value">{{ currentNote }}</span>
          <span
            class="gate-indicator"
            :class="{ active: currentGate }"
          />
        </div>
      </div>

      <!-- Collapsed info -->
      <div
        v-else
        class="collapsed-info"
      >
        {{ instrumentNames[instrument] }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.synth-node {
  position: relative;
  min-width: 200px;
  max-width: 220px;
  font-family: var(--font-mono);
}

.node-content {
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  box-shadow: 3px 3px 0 0 var(--color-neutral-300);
  transition: box-shadow var(--transition-fast), border-color var(--transition-fast);
  overflow: hidden;
}

.synth-node.selected .node-content {
  border-color: var(--color-primary-400);
  box-shadow: 4px 4px 0 0 var(--color-primary-200);
}

.synth-node:hover .node-content {
  box-shadow: 4px 4px 0 0 var(--color-neutral-400);
}

/* Header */
.node-header {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  background: var(--color-neutral-50);
  border-bottom: 1px solid var(--color-neutral-200);
  border-left: 3px solid var(--color-neutral-400);
}

.header-icon {
  color: #f59e0b;
}

.node-title {
  flex: 1;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-800);
}

.node-collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  background: none;
  border: none;
  color: var(--color-neutral-400);
  cursor: pointer;
}

.node-collapse-btn:hover {
  color: var(--color-neutral-600);
}

/* Body */
.node-body {
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

/* Instrument selector */
.instrument-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.instrument-row label {
  font-size: 10px;
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-500);
  text-transform: uppercase;
}

.instrument-row select {
  flex: 1;
  padding: 4px 8px;
  font-family: var(--font-mono);
  font-size: 11px;
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-200);
  color: var(--color-neutral-700);
  cursor: pointer;
}

.instrument-row select:focus {
  outline: none;
  border-color: var(--color-primary-400);
}

/* Controls grid */
.controls-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}

/* Knobs grid - compact multi-column layout */
.knobs-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 2px 4px;
  justify-items: center;
}

.control-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.control-item label {
  font-size: 9px;
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-500);
  text-transform: uppercase;
}

.control-item input[type="range"] {
  width: 100%;
  height: 4px;
  -webkit-appearance: none;
  appearance: none;
  background: var(--color-neutral-200);
  cursor: pointer;
}

.control-item input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 10px;
  height: 10px;
  background: var(--color-primary-500);
  cursor: pointer;
}

.control-item .value {
  font-size: 9px;
  color: var(--color-neutral-600);
  text-align: right;
}

/* Status row */
.status-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-neutral-100);
}

.status-label {
  font-size: 9px;
  color: var(--color-neutral-500);
  text-transform: uppercase;
}

.status-value {
  font-size: 11px;
  font-weight: var(--font-weight-bold);
  color: var(--color-neutral-700);
  background: var(--color-neutral-100);
  padding: 2px 6px;
}

.gate-indicator {
  width: 8px;
  height: 8px;
  background: var(--color-neutral-300);
  margin-left: auto;
}

.gate-indicator.active {
  background: #22c55e;
  box-shadow: 0 0 6px rgba(34, 197, 94, 0.5);
}

/* Collapsed info */
.collapsed-info {
  padding: var(--space-2) var(--space-3);
  font-size: 11px;
  color: var(--color-neutral-600);
}

</style>
