<script setup lang="ts">
/** The settings a strip folds away: the track's own rhythm, where it sits, and its instrument's macros. */
import { computed } from 'vue'
import { paramDefault } from '@/registry/audio/bellows-instrument/engineParams'
import { styleOf } from '@/services/audio/workstation/composer'
import { engineOf, macrosFor, soundFor, type Macro, type Track } from '@/services/audio/workstation/tracks'
import TrackFader from './TrackFader.vue'

const props = defineProps<{ track: Track; name: string; styleId: string }>()
const emit = defineEmits<{ change: [change: Partial<Track>] }>()

// Rhythm: 0 hits follows the song; 1–16 spreads that many over the bar, rotated.
function setHits(hits: number) {
  emit('change', { hits: Math.max(0, Math.min(16, hits)) })
}
function setRot(rot: number) {
  emit('change', { rot: ((rot % 16) + 16) % 16 })
}

const percent = (x: number) => String(Math.round(x * 100))
const panText = computed(() => {
  const { pan } = props.track
  return pan === 0 ? 'C' : (pan < 0 ? 'L' : 'R') + percent(Math.abs(pan))
})

// Macros: the instrument's own settings; unset shows the instrument's value as "auto".
const macros = computed(() => macrosFor(props.track, styleOf(props.styleId)))
function macroValue(m: Macro): number {
  const v = props.track.macros[m.key]
  if (typeof v === 'number') return v
  const engine = m.target ?? engineOf(soundFor(props.track, styleOf(props.styleId)))
  return paramDefault(engine, m.param) ?? (m.min + m.max) / 2
}
function macroText(m: Macro): string {
  const v = props.track.macros[m.key]
  if (typeof v !== 'number') return 'auto'
  const span = m.max - m.min
  return span >= 100 ? String(Math.round(v)) : span >= 10 ? v.toFixed(1) : v.toFixed(2)
}
function setMacro(m: Macro, v: number) {
  emit('change', { macros: { ...props.track.macros, [m.key]: v } })
}
function clearMacro(m: Macro) {
  const rest = { ...props.track.macros }
  delete rest[m.key]
  emit('change', { macros: rest })
}
</script>

<template>
  <div class="details">
    <div
      class="rhythm"
      role="group"
      :aria-label="`${name} rhythm`"
    >
      <span>{{ track.role === 'drums' ? 'Hats' : 'Hits' }}</span>
      <button
        type="button"
        :aria-label="`Fewer hits for ${name}`"
        :disabled="track.hits <= 0"
        @click="setHits(track.hits - 1)"
      >
        −
      </button>
      <output :title="track.hits ? 'Hits spread evenly over the bar' : 'The song\'s own rhythm'">{{ track.hits || 'auto' }}</output>
      <button
        type="button"
        :aria-label="`More hits for ${name}`"
        :disabled="track.hits >= 16"
        @click="setHits(track.hits + 1)"
      >
        +
      </button>
      <span>Rotate</span>
      <button
        type="button"
        :aria-label="`Rotate ${name} back`"
        :disabled="track.hits <= 0"
        @click="setRot(track.rot - 1)"
      >
        −
      </button>
      <output>{{ track.rot }}</output>
      <button
        type="button"
        :aria-label="`Rotate ${name} on`"
        :disabled="track.hits <= 0"
        @click="setRot(track.rot + 1)"
      >
        +
      </button>
    </div>
    <TrackFader
      title="Double-click, or Delete, to put it back in the center"
      label="Pan"
      :name="`${name} pan`"
      :min="-1"
      :max="1"
      :step="0.01"
      :value="track.pan"
      :text="panText"
      resets
      @update="(pan) => emit('change', { pan })"
      @reset="emit('change', { pan: 0 })"
    />
    <TrackFader
      v-if="track.role !== 'drums'"
      label="Octave"
      :name="`${name} octave`"
      :min="-2"
      :max="2"
      :step="1"
      :value="track.octave"
      :text="track.octave > 0 ? `+${track.octave}` : String(track.octave)"
      @update="(octave) => emit('change', { octave })"
    />
    <TrackFader
      label="Density"
      :name="`${name} density: share of its notes played`"
      :min="0"
      :max="1"
      :step="0.05"
      :value="track.density"
      :text="`${percent(track.density)}%`"
      @update="(density) => emit('change', { density })"
    />
    <TrackFader
      label="Reverb"
      :name="`${name} reverb send`"
      :min="0"
      :max="1"
      :step="0.01"
      :value="track.reverb"
      :text="percent(track.reverb)"
      @update="(reverb) => emit('change', { reverb })"
    />
    <TrackFader
      label="Delay"
      :name="`${name} delay send`"
      :min="0"
      :max="1"
      :step="0.01"
      :value="track.delay"
      :text="percent(track.delay)"
      @update="(delay) => emit('change', { delay })"
    />
    <TrackFader
      v-for="m in macros"
      :key="m.key"
      :title="`${m.label}: double-click, or Delete, to put back the instrument's own`"
      :label="m.label"
      :name="`${name} ${m.label}`"
      :min="m.min"
      :max="m.max"
      :step="(m.max - m.min) / 100"
      :value="macroValue(m)"
      :text="macroText(m)"
      resets
      @update="(v) => setMacro(m, v)"
      @reset="clearMacro(m)"
    />
  </div>
</template>

<style scoped src="./trackControls.css"></style>
<style scoped>
.details {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.rhythm {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-neutral-600);
}

.rhythm output {
  min-width: 28px;
  font-family: var(--font-mono);
  text-align: center;
  color: var(--color-neutral-800);
}

.rhythm span + button {
  margin-left: auto;
}

.rhythm span:not(:first-child) {
  margin-left: var(--space-2);
}
</style>
