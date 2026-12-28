<script setup lang="ts">
/**
 * One track of the Workstation: its role, instrument, mute and solo, a level fader, a light that flashes when
 * it plays, and More for the rest (TrackDetails).
 */
import { computed } from 'vue'
import { euclid, styleOf } from '@/services/audio/workstation/composer'
import { ROLES, roleInfo, soundFor, type Role, type Track } from '@/services/audio/workstation/tracks'
import TrackDetails from './TrackDetails.vue'
import TrackFader from './TrackFader.vue'
import { DRUM_SOUNDS, SOUND_ENGINES, SOUND_FAMILIES, soundLabel } from './trackSounds'

const props = defineProps<{
  track: Track
  name: string
  /** The node's style, for what "the style's choice" plays. */
  styleId: string
  /** How brightly its light is lit, 0 … 1. */
  glow: number
  /** The 16th playing now (-1 when stopped). */
  step: number
  open: boolean
  /** On the canvas: the instrument folds away with the details (its names are long). */
  compact?: boolean
  /** The only one left stays. */
  removable: boolean
}>()
const emit = defineEmits<{ change: [change: Partial<Track>]; toggle: []; remove: [] }>()

const pattern = computed(() => euclid(props.track.hits, 16, props.track.rot))
const styleChoice = computed(() => soundLabel(soundFor({ ...props.track, sound: '' }, styleOf(props.styleId))))
const picked = (e: Event) => (e.target as HTMLSelectElement).value

function setRole(role: Role) {
  const t = props.track
  // A new role keeps the sound only when it isn't a drum sound going melodic, or the reverse.
  const keep = t.sound && (role === 'drums') === (t.role === 'drums')
  const { reverb, delay } = roleInfo(role)
  emit('change', { role, sound: keep ? t.sound : '', reverb, delay, macros: keep ? t.macros : {} })
}
/** A new instrument has its own settings: the old one's macros don't carry over. */
function setSound(sound: string) {
  emit('change', { sound, macros: {} })
}
</script>

<template>
  <div
    class="strip"
    :class="{ compact, muted: track.mute, soloed: track.solo }"
    role="group"
    :aria-label="`${name} track`"
  >
    <div class="strip-top">
      <span
        class="lamp"
        :style="{ opacity: 0.15 + 0.85 * glow }"
        aria-hidden="true"
      />
      <select
        class="role"
        :value="track.role"
        :aria-label="`${name}: role`"
        @change="setRole(picked($event) as Role)"
      >
        <option
          v-for="r in ROLES"
          :key="r.id"
          :value="r.id"
        >
          {{ r.label }}
        </option>
      </select>
      <button
        type="button"
        class="ms"
        :class="{ lit: track.mute }"
        :aria-pressed="track.mute"
        :aria-label="`Mute ${name}`"
        title="Mute"
        @click="emit('change', { mute: !track.mute })"
      >
        M
      </button>
      <button
        type="button"
        class="ms solo"
        :class="{ lit: track.solo }"
        :aria-pressed="track.solo"
        :aria-label="`Solo ${name}`"
        title="Solo"
        @click="emit('change', { solo: !track.solo })"
      >
        S
      </button>
      <button
        type="button"
        class="more"
        :aria-expanded="open"
        :aria-label="`More for ${name}`"
        title="Pan, octave, density, reverb"
        @click="emit('toggle')"
      >
        {{ open ? '▾' : '▸' }}
      </button>
      <button
        type="button"
        class="remove"
        :disabled="!removable"
        :aria-label="`Remove ${name}`"
        title="Remove track"
        @click="emit('remove')"
      >
        ×
      </button>
    </div>
    <select
      v-if="!compact || open"
      class="sound"
      :value="track.sound"
      :aria-label="`${name}: instrument`"
      @change="setSound(picked($event))"
    >
      <option value="">
        Style: {{ styleChoice }}
      </option>
      <template v-if="track.role === 'drums'">
        <option
          v-for="d in DRUM_SOUNDS"
          :key="d.id"
          :value="d.id"
        >
          {{ d.label }}
        </option>
      </template>
      <template v-else>
        <optgroup
          v-for="f in SOUND_FAMILIES"
          :key="f.label"
          :label="f.label"
        >
          <option
            v-for="s in f.sounds"
            :key="s.id"
            :value="s.id"
          >
            {{ s.label }}
          </option>
        </optgroup>
        <optgroup label="Engines">
          <option
            v-for="s in SOUND_ENGINES"
            :key="s.id"
            :value="s.id"
          >
            {{ s.label }}
          </option>
        </optgroup>
      </template>
    </select>
    <div
      v-if="track.hits > 0"
      class="pattern"
      aria-hidden="true"
    >
      <i
        v-for="(on, k) in pattern"
        :key="k"
        :class="{ on: !!on, now: k === step }"
      />
    </div>
    <TrackFader
      label="Level"
      :name="`${name} level`"
      :min="0"
      :max="1.5"
      :step="0.01"
      :value="track.level"
      :text="track.level.toFixed(2)"
      @update="(level) => emit('change', { level })"
    />
    <TrackDetails
      v-if="open"
      :track="track"
      :name="name"
      :style-id="styleId"
      @change="(change) => emit('change', change)"
    />
  </div>
</template>

<style scoped src="./trackControls.css"></style>
<style scoped>
.strip {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-1-5);
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-sm);
  background: var(--color-neutral-50);
}

.strip.muted {
  opacity: 0.55;
}

.strip.soloed {
  border-color: var(--color-warning-400);
}

/* The panel is narrow: the instrument gets a line of its own under the role and the buttons. */
.strip-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.compact .strip-top {
  flex-wrap: nowrap;
}

.lamp {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: var(--radius-full);
  background: var(--color-primary-500);
}

.role {
  flex: 1 1 auto;
}

.compact .role {
  flex: 0 0 auto;
  width: 84px;
}

.sound {
  width: 100%;
}

.ms.lit {
  color: var(--color-neutral-0);
  background: var(--color-error-500);
  border-color: var(--color-error-500);
}

.ms.solo.lit {
  color: var(--color-neutral-900);
  background: var(--color-warning-400);
  border-color: var(--color-warning-400);
}

.pattern {
  display: grid;
  grid-template-columns: repeat(16, 1fr);
  gap: 2px;
}

.pattern i {
  height: 6px;
  border-radius: 1px;
  background: var(--color-neutral-200);
}

.pattern i:nth-child(4n + 1) {
  outline: 1px solid var(--color-neutral-300);
}

.pattern i.on {
  background: var(--color-primary-300);
}

.pattern i.now {
  background: var(--color-neutral-600);
}

.pattern i.on.now {
  background: var(--color-primary-600);
}
</style>
