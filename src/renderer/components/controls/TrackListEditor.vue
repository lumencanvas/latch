<script setup lang="ts">
/**
 * The Bellows Workstation's tracks (Tier-B aggregate: one `tracks` list ↔ the strips). Each strip
 * is a role, an instrument, mute and solo, a level fader and a light that flashes when the track
 * plays; More opens pan, octave, density and reverb. Up to MAX_TRACKS, added and removed here.
 * On the canvas the strips are compact (More is per strip); the panel opens them all.
 */
import { computed, nextTick, ref } from 'vue'
import { useRuntimeStore } from '@/stores/runtime'
import { ENGINE_LABELS, ENGINES, PRESETS, paramDefault } from '@/registry/audio/bellows-instrument/engineParams'
import { euclid, styleOf } from '@/services/audio/workstation/composer'
import {
  MAX_TRACKS, ROLES, engineOf, macrosFor, newTrack, nextTrackId, roleInfo, soundFor, trackName,
  type Macro, type Role, type Track,
} from '@/services/audio/workstation/tracks'

const props = defineProps<{
  modelValue: Track[]
  nodeId: string
  /** The node's style, for what "the style's choice" plays. */
  styleId: string
  /** Canvas node: details fold away per strip. */
  compact?: boolean
  /** The Tracks input is wired: these strips don't play, so they can't be edited. */
  wired?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: Track[]] }>()

const runtime = useRuntimeStore()
const activity = computed(() => {
  const a = runtime.getNodeMetrics(props.nodeId)?.outputValues?.activity
  return Array.isArray(a) ? (a as number[]) : []
})
/** The 16th playing now (-1 when stopped), for the pattern lamps. */
const nowStep = computed(() => {
  const s = runtime.getNodeMetrics(props.nodeId)?.outputValues?.step
  return typeof s === 'number' && runtime.isRunning ? s : -1
})
const patternOf = (t: Track) => euclid(t.hits, 16, t.rot)

// Rhythm: 0 hits follows the song; 1–16 spreads that many over the bar, rotated.
function setHits(t: Track, hits: number) {
  patch(t, { hits: Math.max(0, Math.min(16, hits)) })
}
function setRot(t: Track, rot: number) {
  patch(t, { rot: ((rot % 16) + 16) % 16 })
}

// Macros: the instrument's own settings; unset shows the instrument's value as "auto".
const macrosOf = (t: Track) => macrosFor(t, styleOf(props.styleId))
function macroValue(t: Track, m: Macro): number {
  const v = t.macros[m.key]
  if (typeof v === 'number') return v
  const engine = m.target ?? engineOf(soundFor(t, styleOf(props.styleId)))
  return paramDefault(engine, m.param) ?? (m.min + m.max) / 2
}
function macroText(t: Track, m: Macro): string {
  const v = t.macros[m.key]
  if (typeof v !== 'number') return 'auto'
  const span = m.max - m.min
  return span >= 100 ? String(Math.round(v)) : span >= 10 ? v.toFixed(1) : v.toFixed(2)
}
function setMacro(t: Track, m: Macro, v: number) {
  patch(t, { macros: { ...t.macros, [m.key]: v } })
}
function clearMacro(t: Track, m: Macro) {
  const rest = { ...t.macros }
  delete rest[m.key]
  patch(t, { macros: rest })
}

const FAMILY_LABELS: Record<string, string> = {
  guitars: 'Guitars', strings: 'Strings', winds: 'Winds', brass: 'Brass',
  keys: 'Keys', mallets: 'Mallets', voices: 'Voices', synth: 'Synth',
}
const DRUM_ENGINES = new Set(['kick', 'snare', 'hat', 'clap', 'tom'])
const families = computed(() => {
  const m = new Map<string, Array<{ id: string; label: string }>>()
  for (const p of PRESETS) {
    const list = m.get(p.family) ?? []
    list.push({ id: p.id, label: p.label })
    m.set(p.family, list)
  }
  return [...m].map(([family, items]) => ({ label: FAMILY_LABELS[family] ?? family, items }))
})
const engines = ENGINES.filter((e) => !DRUM_ENGINES.has(e)).map((id) => ({ id, label: ENGINE_LABELS[id] ?? id }))
/** A drums track plays the kit, or every drum on one sound. */
const DRUM_SOUNDS = [
  { id: 'tom', label: 'Toms' }, { id: 'noise', label: 'Noise' },
  { id: 'woodblock', label: 'Woodblock' }, { id: 'timpani', label: 'Timpani' }, { id: 'steel-drum', label: 'Steel Drum' },
]

function soundLabel(id: string): string {
  if (id === 'kit') return 'kick, snare, hat, clap'
  return PRESETS.find((p) => p.id === id)?.label ?? ENGINE_LABELS[id] ?? id
}
const styleChoice = (t: Track) => soundLabel(soundFor({ ...t, sound: '' }, styleOf(props.styleId)))

const open = ref(new Set<string>())
// Details fold on both surfaces: in the panel every strip open made a five-track band ~60 rows long.
const isOpen = (t: Track) => open.value.has(t.id)
const allOpen = computed(() => props.modelValue.length > 0 && props.modelValue.every((t) => open.value.has(t.id)))
function toggleAll() {
  open.value = allOpen.value ? new Set() : new Set(props.modelValue.map((t) => t.id))
}
function toggleOpen(t: Track) {
  const s = new Set(open.value)
  if (s.has(t.id)) s.delete(t.id)
  else s.add(t.id)
  open.value = s
}

function patch(t: Track, change: Partial<Track>) {
  emit('update:modelValue', props.modelValue.map((x) => (x.id === t.id ? { ...x, ...change } : x)))
}
function setRole(t: Track, role: Role) {
  // A new role keeps the sound only when it isn't a drum sound going melodic, or the reverse.
  const keep = t.sound && (role === 'drums') === (t.role === 'drums')
  const info = roleInfo(role)
  patch(t, { role, sound: keep ? t.sound : '', reverb: info.reverb, delay: info.delay, macros: keep ? t.macros : {} })
}
/** A new instrument has its own settings: the old one's macros don't carry over. */
function setSound(t: Track, sound: string) {
  patch(t, { sound, macros: {} })
}
const root = ref<HTMLElement | null>(null)
function remove(t: Track) {
  if (props.modelValue.length <= 1) return
  const i = props.modelValue.findIndex((x) => x.id === t.id)
  emit('update:modelValue', props.modelValue.filter((x) => x.id !== t.id))
  // Focus goes to the strip that took its place (or the one before), not off the page.
  void nextTick(() => {
    const roles = root.value?.querySelectorAll<HTMLSelectElement>('select.role') ?? []
    roles[Math.min(i, roles.length - 1)]?.focus()
  })
}
/** Delete or Backspace on a macro puts the instrument's own value back (the keyboard's double-click). */
function onMacroKey(t: Track, m: Macro, e: KeyboardEvent) {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return
  e.preventDefault()
  clearMacro(t, m)
}
const addRole = ref<Role>('lead')
function add() {
  if (props.modelValue.length >= MAX_TRACKS) return
  emit('update:modelValue', [...props.modelValue, newTrack(addRole.value, nextTrackId(props.modelValue))])
}
function num(e: Event): number {
  return Number((e.target as HTMLInputElement).value)
}
const name = (t: Track) => trackName(props.modelValue, t)
</script>

<template>
  <div
    ref="root"
    class="tracks nodrag"
    :class="{ compact, wired }"
  >
    <p
      v-if="wired"
      class="wired-note"
      role="note"
    >
      The band comes from the Tracks input; unwire it to edit these.
    </p>
    <button
      v-if="!compact && modelValue.length"
      type="button"
      class="toggle-all"
      :aria-expanded="allOpen"
      @click="toggleAll"
    >
      {{ allOpen ? 'Hide all details' : 'Show all details' }}
    </button>
    <fieldset
      class="strips"
      :disabled="wired"
    >
      <div
        v-for="(t, i) in modelValue"
        :key="t.id"
        class="strip"
        :class="{ muted: t.mute, soloed: t.solo }"
        role="group"
        :aria-label="`${name(t)} track`"
      >
        <div class="strip-top">
          <span
            class="lamp"
            :style="{ opacity: wired ? 0.15 : 0.15 + 0.85 * (activity[i] ?? 0) }"
            aria-hidden="true"
          />
          <select
            class="role"
            :value="t.role"
            :aria-label="`${name(t)}: role`"
            @change="setRole(t, ($event.target as HTMLSelectElement).value as Role)"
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
            :class="{ lit: t.mute }"
            :aria-pressed="t.mute"
            :aria-label="`Mute ${name(t)}`"
            title="Mute"
            @click="patch(t, { mute: !t.mute })"
          >
            M
          </button>
          <button
            type="button"
            class="ms solo"
            :class="{ lit: t.solo }"
            :aria-pressed="t.solo"
            :aria-label="`Solo ${name(t)}`"
            title="Solo"
            @click="patch(t, { solo: !t.solo })"
          >
            S
          </button>
          <button
            type="button"
            class="more"
            :aria-expanded="isOpen(t)"
            :aria-label="`More for ${name(t)}`"
            title="Pan, octave, density, reverb"
            @click="toggleOpen(t)"
          >
            {{ isOpen(t) ? '▾' : '▸' }}
          </button>
          <button
            type="button"
            class="remove"
            :disabled="modelValue.length <= 1"
            :aria-label="`Remove ${name(t)}`"
            title="Remove track"
            @click="remove(t)"
          >
            ×
          </button>
        </div>
        <!-- The instrument: always in the panel; on the node, in the strip's details (its names are long). -->
        <div
          v-if="!compact || isOpen(t)"
          class="sound-row"
        >
          <select
            class="sound"
            :value="t.sound"
            :aria-label="`${name(t)}: instrument`"
            @change="setSound(t, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">
              Style: {{ styleChoice(t) }}
            </option>
            <template v-if="t.role === 'drums'">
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
                v-for="f in families"
                :key="f.label"
                :label="f.label"
              >
                <option
                  v-for="p in f.items"
                  :key="p.id"
                  :value="p.id"
                >
                  {{ p.label }}
                </option>
              </optgroup>
              <optgroup label="Engines">
                <option
                  v-for="e in engines"
                  :key="e.id"
                  :value="e.id"
                >
                  {{ e.label }}
                </option>
              </optgroup>
            </template>
          </select>
        </div>
        <div
          v-if="t.hits > 0"
          class="pattern"
          aria-hidden="true"
        >
          <i
            v-for="(on, k) in patternOf(t)"
            :key="k"
            :class="{ on: !!on, now: k === nowStep }"
          />
        </div>
        <label class="fader">
          <span>Level</span>
          <input
            type="range"
            min="0"
            max="1.5"
            step="0.01"
            :value="t.level"
            :aria-label="`${name(t)} level`"
            @input="patch(t, { level: num($event) })"
          >
          <output>{{ t.level.toFixed(2) }}</output>
        </label>
        <div
          v-if="isOpen(t)"
          class="details"
        >
          <div
            class="rhythm"
            role="group"
            :aria-label="`${name(t)} rhythm`"
          >
            <span>{{ t.role === 'drums' ? 'Hats' : 'Hits' }}</span>
            <button
              type="button"
              :aria-label="`Fewer hits for ${name(t)}`"
              :disabled="t.hits <= 0"
              @click="setHits(t, t.hits - 1)"
            >
              −
            </button>
            <output :title="t.hits ? 'Hits spread evenly over the bar' : 'The song\'s own rhythm'">{{ t.hits || 'auto' }}</output>
            <button
              type="button"
              :aria-label="`More hits for ${name(t)}`"
              :disabled="t.hits >= 16"
              @click="setHits(t, t.hits + 1)"
            >
              +
            </button>
            <span>Rotate</span>
            <button
              type="button"
              :aria-label="`Rotate ${name(t)} back`"
              :disabled="t.hits <= 0"
              @click="setRot(t, t.rot - 1)"
            >
              −
            </button>
            <output>{{ t.rot }}</output>
            <button
              type="button"
              :aria-label="`Rotate ${name(t)} on`"
              :disabled="t.hits <= 0"
              @click="setRot(t, t.rot + 1)"
            >
              +
            </button>
          </div>
          <label class="fader">
            <span>Pan</span>
            <input
              type="range"
              min="-1"
              max="1"
              step="0.01"
              :value="t.pan"
              :aria-label="`${name(t)} pan`"
              @input="patch(t, { pan: num($event) })"
              @dblclick="patch(t, { pan: 0 })"
            >
            <output>{{ t.pan === 0 ? 'C' : (t.pan < 0 ? 'L' : 'R') + Math.round(Math.abs(t.pan) * 100) }}</output>
          </label>
          <label
            v-if="t.role !== 'drums'"
            class="fader"
          >
            <span>Octave</span>
            <input
              type="range"
              min="-2"
              max="2"
              step="1"
              :value="t.octave"
              :aria-label="`${name(t)} octave`"
              @input="patch(t, { octave: num($event) })"
            >
            <output>{{ t.octave > 0 ? `+${t.octave}` : t.octave }}</output>
          </label>
          <label class="fader">
            <span>Density</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              :value="t.density"
              :aria-label="`${name(t)} density: share of its notes played`"
              @input="patch(t, { density: num($event) })"
            >
            <output>{{ Math.round(t.density * 100) }}%</output>
          </label>
          <label class="fader">
            <span>Reverb</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="t.reverb"
              :aria-label="`${name(t)} reverb send`"
              @input="patch(t, { reverb: num($event) })"
            >
            <output>{{ Math.round(t.reverb * 100) }}</output>
          </label>
          <label class="fader">
            <span>Delay</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="t.delay"
              :aria-label="`${name(t)} delay send`"
              @input="patch(t, { delay: num($event) })"
            >
            <output>{{ Math.round(t.delay * 100) }}</output>
          </label>
          <label
            v-for="m in macrosOf(t)"
            :key="m.key"
            class="fader macro"
            :title="`${m.label}: double-click, or Delete, to put back the instrument's own`"
          >
            <span>{{ m.label }}</span>
            <input
              type="range"
              :min="m.min"
              :max="m.max"
              :step="(m.max - m.min) / 100"
              :value="macroValue(t, m)"
              :aria-label="`${name(t)} ${m.label}`"
              @input="setMacro(t, m, num($event))"
              @dblclick="clearMacro(t, m)"
              @keydown="onMacroKey(t, m, $event)"
            >
            <output>{{ macroText(t, m) }}</output>
          </label>
        </div>
      </div>
    </fieldset>
    <div
      v-if="!wired"
      class="add-row"
    >
      <select
        v-model="addRole"
        aria-label="Role of the new track"
        :disabled="modelValue.length >= MAX_TRACKS"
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
        class="add"
        :disabled="modelValue.length >= MAX_TRACKS"
        @click="add"
      >
        + Add track
      </button>
      <span class="count">{{ modelValue.length }}/{{ MAX_TRACKS }}</span>
    </div>
  </div>
</template>

<style scoped>
.tracks {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  font-size: var(--font-size-xs);
}

.strips {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: none;
}

.strips:disabled {
  opacity: 0.6;
}

.wired-note {
  margin: 0;
  color: var(--color-neutral-600);
}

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

.strip-top {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.lamp {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: var(--radius-full);
  background: var(--color-primary-500);
}

select {
  min-width: 0;
  padding: 2px var(--space-1);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-800);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-400);
  border-radius: var(--radius-xs);
}

.role {
  flex: 0 0 auto;
  width: 84px;
}

.sound {
  flex: 1 1 auto;
}

/* The panel is narrow: the instrument gets a line of its own under the role and the buttons. */
.tracks:not(.compact) .strip-top {
  flex-wrap: wrap;
}

.sound-row .sound {
  width: 100%;
  min-width: 0;
}

.toggle-all {
  align-self: flex-end;
  margin-bottom: var(--space-1);
}

.tracks:not(.compact) .role {
  flex: 1 1 auto;
  width: auto;
}


button {
  flex: none;
  min-width: 22px;
  height: 22px;
  padding: 0 var(--space-1);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-400);
  border-radius: var(--radius-xs);
  cursor: pointer;
}

button:disabled {
  opacity: 0.4;
  cursor: default;
}

button:focus-visible,
select:focus-visible,
input:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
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

.fader {
  display: grid;
  grid-template-columns: 62px 1fr 34px;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-neutral-600);
}

.fader input {
  width: 100%;
  min-width: 0;
  accent-color: var(--color-primary-500);
}

.fader output {
  font-family: var(--font-mono);
  text-align: right;
  color: var(--color-neutral-700);
}

.details {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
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

.add-row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.add-row select {
  width: 84px;
}

.add {
  flex: 1 1 auto;
}

.count {
  font-family: var(--font-mono);
  color: var(--color-neutral-500);
}
</style>
