<script setup lang="ts">
/**
 * A Synth's tile: its Instrument menu and the knobs that instrument responds to, as on the node. The
 * sounds, the knobs each one shows and their ranges come from the node (SYNTH_SOUNDS and its controls).
 */
import { computed } from 'vue'
import RotaryKnob from '@/components/controls/RotaryKnob.vue'
import { tileValue, type PanelTileProps } from '@/components/controlPanel/panelTile'
import { SYNTH_SOUNDS } from './sounds'

const props = defineProps<PanelTileProps>()
const controls = computed(() => props.definition?.controls ?? [])

/** Knob captions, short enough for a small knob. */
const SHORT: Record<string, string> = {
  volume: 'VOL', attack: 'ATK', decay: 'DEC', sustain: 'SUS', release: 'REL',
  cutoff: 'CUT', resonance: 'RES', filterEnv: 'ENV', brightness: 'BRT', damping: 'DAMP', detune: 'DET',
  m_tone: 'TONE', m_attack: 'ATK', m_release: 'REL', m_length: 'LEN', m_vibrato: 'VIB',
}

const instrument = computed(() => String(tileValue(props, 'instrument') ?? 'sine'))

function signed(v: number): string {
  return v === 0 ? '0' : `${v > 0 ? '+' : ''}${Math.round(v * 100)}`
}

const knobs = computed(() => {
  const ids = SYNTH_SOUNDS.find((s) => s.value === instrument.value)?.knobs ?? ['volume']
  return ids.flatMap((id) => {
    const c = controls.value.find((d) => d.id === id)
    if (!c) return []
    const p = (c.props ?? {}) as { min?: number; max?: number; step?: number }
    const value = props.node.data?.[id]
    return [{
      id,
      label: SHORT[id] ?? c.label,
      title: c.label,
      min: p.min ?? 0,
      max: p.max ?? 1,
      step: p.step ?? 0.01,
      value: typeof value === 'number' ? value : (c.default as number | undefined) ?? 0,
      // Shaping knobs orange, the filter pink, the modelled instruments' dials purple (as on the node).
      color: id.startsWith('m_') ? '#a855f7' : id === 'cutoff' || id === 'resonance' || id === 'filterEnv' ? '#ec4899' : '#f59e0b',
      format: id.startsWith('m_') ? signed : id === 'volume' ? (v: number) => `${Math.round(v)}dB` : id === 'cutoff' ? (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`) : undefined,
    }]
  })
})
</script>

<template>
  <div class="synth-control">
    <div
      class="synth-instrument"
      :data-bind-node="node.id"
      data-bind-control="instrument"
    >
      <select
        :value="instrument"
        aria-label="Instrument"
        @change="set({ instrument: ($event.target as HTMLSelectElement).value })"
      >
        <option
          v-for="s in SYNTH_SOUNDS"
          :key="s.value"
          :value="s.value"
        >
          {{ s.label }}
        </option>
      </select>
    </div>
    <div class="synth-knobs">
      <RotaryKnob
        v-for="k in knobs"
        :key="k.id"
        :data-bind-node="node.id"
        :data-bind-control="k.id"
        :title="k.title"
        :model-value="k.value"
        :min="k.min"
        :max="k.max"
        :step="k.step"
        :label="k.label"
        size="small"
        :accent-color="k.color"
        v-bind="k.format ? { valueFormat: k.format } : {}"
        @update:model-value="(v: number) => set({ [k.id]: v })"
      />
    </div>
  </div>
</template>

<style scoped>
.synth-control {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.synth-instrument {
  display: flex;
  justify-content: center;
}

.synth-instrument select {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 4px 8px;
  background: #1a1a1a;
  color: #f59e0b;
  border: 1px solid #333;
  border-radius: 4px;
  cursor: pointer;
}

.synth-instrument select:focus-visible {
  outline: 2px solid #f59e0b;
  outline-offset: 1px;
}

.synth-knobs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: center;
}
</style>
