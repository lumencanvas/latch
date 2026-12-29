<script setup lang="ts">
/**
 * The Bellows Workstation's tracks (Tier-B aggregate: one `tracks` list ↔ the strips). Up to MAX_TRACKS, added
 * and removed here; each one is a TrackStrip. On the canvas the strips are compact.
 */
import { computed, nextTick, ref } from 'vue'
import { useRuntimeStore } from '@/stores/runtime'
import { MAX_TRACKS, ROLES, newTrack, nextTrackId, trackName, type Role, type Track } from '@/services/audio/workstation/tracks'
import TrackStrip from './TrackStrip.vue'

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

// Details fold on both surfaces: in the panel every strip open made a five-track band ~60 rows long.
const open = ref(new Set<string>())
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
const addRole = ref<Role>('lead')
function add() {
  if (props.modelValue.length >= MAX_TRACKS) return
  emit('update:modelValue', [...props.modelValue, newTrack(addRole.value, nextTrackId(props.modelValue))])
}
</script>

<template>
  <div
    ref="root"
    class="tracks nodrag"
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
      <TrackStrip
        v-for="(t, i) in modelValue"
        :key="t.id"
        :track="t"
        :name="trackName(modelValue, t)"
        :style-id="styleId"
        :glow="wired ? 0 : (activity[i] ?? 0)"
        :step="nowStep"
        :open="open.has(t.id)"
        :compact="compact"
        :removable="modelValue.length > 1"
        @change="(change) => patch(t, change)"
        @toggle="toggleOpen(t)"
        @remove="remove(t)"
      />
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

<style scoped src="./trackControls.css"></style>
<style scoped>
.tracks {
  display: flex;
  flex: 1 1 auto;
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

.toggle-all {
  align-self: flex-end;
  margin-bottom: var(--space-1);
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
