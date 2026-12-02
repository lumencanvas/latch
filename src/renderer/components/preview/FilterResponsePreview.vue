<script setup lang="ts">
/**
 * On Filter and SVF Filter: the response curve of the settings (20 Hz–20 kHz, +18 to −36 dB), the
 * same maths as the Web Audio biquad they run (utils/biquadResponse). SVF Filter gives four outputs
 * at once, so it draws four curves. Wired modulation isn't drawn: these are the node's own settings.
 */
import { computed } from 'vue'
import { biquadResponseDb, logFrequencies, type BiquadType } from '@/utils/biquadResponse'

const props = defineProps<{ data: Record<string, unknown> }>()

const W = 120
const H = 56
const TOP = 18
const BOTTOM = -36
const FREQS = logFrequencies(80)
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

const curves = computed<Array<{ type: BiquadType; color: string; d: string }>>(() => {
  const svf = props.data?.nodeType === 'svf-filter'
  const f0 = num(svf ? props.data?.cutoff : props.data?.frequency, 1000)
  // As the executors do: SVF Filter maps Resonance 0–1 onto Q 0.5–20; Filter clamps Q to 0.0001–100.
  const Q = svf
    ? 0.5 + Math.min(1, Math.max(0, num(props.data?.resonance, 0.5))) * 19.5
    : Math.min(100, Math.max(0.0001, num(props.data?.Q, 1) || 0.0001))
  const typed = String(props.data?.type ?? 'lowpass')
  const one: BiquadType = typed === 'highpass' || typed === 'bandpass' || typed === 'notch' ? typed : 'lowpass'
  const list: Array<[BiquadType, string]> = svf
    ? [['lowpass', '#38bdf8'], ['highpass', '#f472b6'], ['bandpass', '#a3e635'], ['notch', '#fbbf24']]
    : [[one, 'var(--color-primary-500, #2aab8a)']]
  return list.map(([type, color]) => {
    const db = biquadResponseDb(type, f0, Q, FREQS)
    const pts = db.map((v, i) => {
      const x = (i / (FREQS.length - 1)) * W
      const y = ((TOP - Math.min(TOP, Math.max(BOTTOM, v))) / (TOP - BOTTOM)) * H
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    return { type, color, d: `M${pts.join('L')}` }
  })
})
const zeroY = (TOP / (TOP - BOTTOM)) * H
const cutoffX = computed(() => {
  const f0 = num(props.data?.nodeType === 'svf-filter' ? props.data?.cutoff : props.data?.frequency, 1000)
  return (Math.log(Math.min(20000, Math.max(20, f0)) / 20) / Math.log(1000)) * W
})
</script>

<template>
  <svg
    class="filter-response"
    :viewBox="`0 0 ${W} ${H}`"
    :width="W"
    :height="H"
    aria-hidden="true"
    focusable="false"
  >
    <line
      class="ref"
      x1="0"
      :y1="zeroY"
      :x2="W"
      :y2="zeroY"
    />
    <line
      class="ref"
      :x1="cutoffX"
      y1="0"
      :x2="cutoffX"
      :y2="H"
    />
    <path
      v-for="c in curves"
      :key="c.type"
      :d="c.d"
      :stroke="c.color"
      class="curve"
    />
  </svg>
</template>

<style scoped>
.filter-response {
  display: block;
}

.ref {
  stroke: currentColor;
  opacity: 0.15;
  stroke-width: 1;
}

.curve {
  fill: none;
  stroke-width: 1.5;
}
</style>
