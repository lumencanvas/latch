<script setup lang="ts">
/**
 * Mappings (2.4): the active flow's MIDI and key bindings. Each row says what moves what, picks the
 * MIDI device (a flow made with another controller is re-bound by choosing "Any device" or this
 * machine's), the press mode for keys and notes, and removes it. New ones come from right-clicking
 * a control.
 */
import { computed } from 'vue'
import { Trash2, AlertTriangle, Pause, Play } from 'lucide-vue-next'
import { useBindingsStore, type BindingRow } from '@/stores/bindings'
import { useMotionsStore, type MotionRow } from '@/stores/motions'
import type { PressMode } from '@/services/input/bindings'

const bindings = useBindingsStore()
const rows = computed<BindingRow[]>(() => bindings.rows())
const motions = useMotionsStore()
const motionRows = computed<MotionRow[]>(() => motions.rows())
const seconds = (s: number) => (s < 10 ? s.toFixed(1) : String(Math.round(s)))

function devicesFor(current: string): string[] {
  return [...new Set([current, ...bindings.devicesSeen].filter(Boolean))]
}

const isPress = (r: BindingRow) => !r.binding.action && (r.binding.source.kind === 'key' || r.binding.source.type === 'note')
</script>

<template>
  <div class="mappings">
    <p class="hint">
      Right-click a control or a node's button, then <strong>Learn MIDI</strong> or <strong>Learn key</strong>.
      Mappings are saved with the flow.
    </p>
    <p
      class="midi-state"
      role="status"
    >
      {{ bindings.listening ? 'MIDI: listening to every input.' : 'MIDI: not in use yet. Learn MIDI asks the browser for it.' }}
    </p>
    <p
      v-if="!bindings.midiOwnedHere"
      class="midi-state"
      role="status"
    >
      MIDI mappings are being applied in another LATCH tab (the one used last). Click into this tab to move them here.
    </p>

    <p
      v-if="!rows.length"
      class="empty"
    >
      No mappings in this flow.
    </p>

    <ul
      v-else
      class="rows"
      aria-label="Mappings"
    >
      <li
        v-for="r in rows"
        :key="r.binding.id"
        class="row"
        :class="{ missing: r.missing }"
      >
        <div class="what">
          <span class="source">{{ r.source }}</span>
          <span class="arrow">→</span>
          <span class="target">{{ r.node }} · {{ r.control }}</span>
          <span
            v-if="r.missing"
            class="missing-note"
          ><AlertTriangle :size="12" /> control not found</span>
        </div>
        <div class="options">
          <label
            v-if="r.binding.source.kind === 'midi'"
            class="opt"
          >
            <span>Device</span>
            <select
              :value="r.binding.source.device"
              @change="bindings.update(r.binding.id, { device: ($event.target as HTMLSelectElement).value })"
            >
              <option value="">Any device</option>
              <option
                v-for="d in devicesFor(r.binding.source.device)"
                :key="d"
                :value="d"
              >{{ d }}</option>
            </select>
          </label>
          <label
            v-if="isPress(r)"
            class="opt"
          >
            <span>Press</span>
            <select
              :value="r.binding.mode ?? 'toggle'"
              @change="bindings.update(r.binding.id, { mode: ($event.target as HTMLSelectElement).value as PressMode })"
            >
              <option value="toggle">Toggles</option>
              <option value="momentary">While held</option>
            </select>
          </label>
          <button
            type="button"
            class="remove"
            :aria-label="`Remove ${r.source} → ${r.node} · ${r.control}`"
            title="Remove mapping"
            @click="bindings.remove(r.binding.id)"
          >
            <Trash2 :size="13" />
          </button>
        </div>
      </li>
    </ul>

    <h3 class="section-title">
      Recorded motion
    </h3>
    <p
      v-if="!motionRows.length"
      class="empty"
    >
      None. Right-click a slider or a switch, then <strong>Record motion</strong>: move it, press Stop, and it loops while the flow plays.
    </p>
    <ul
      v-else
      class="rows"
      aria-label="Recorded motion"
    >
      <li
        v-for="r in motionRows"
        :key="r.motion.id"
        class="row"
        :class="{ missing: r.missing }"
      >
        <div class="what">
          <span class="source">{{ seconds(r.motion.length) }} s loop</span>
          <span class="arrow">→</span>
          <span>{{ r.node }} · {{ r.control }}</span>
          <span
            v-if="r.missing"
            class="missing-note"
          ><AlertTriangle :size="12" /> control not found</span>
        </div>
        <div class="options">
          <button
            type="button"
            class="remove"
            :aria-label="`${r.motion.paused ? 'Play' : 'Pause'} the motion on ${r.node} · ${r.control}`"
            :title="r.motion.paused ? 'Play' : 'Pause'"
            @click="motions.togglePause(r.motion.id)"
          >
            <Play
              v-if="r.motion.paused"
              :size="13"
            />
            <Pause
              v-else
              :size="13"
            />
          </button>
          <button
            type="button"
            class="remove"
            :aria-label="`Remove the motion on ${r.node} · ${r.control}`"
            title="Remove motion"
            @click="motions.remove(r.motion.id)"
          >
            <Trash2 :size="13" />
          </button>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.mappings {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  overflow-y: auto;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700);
}

.section-title {
  margin: var(--space-2) 0 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-800);
}
.hint,
.midi-state,
.empty {
  margin: 0;
  line-height: 1.5;
}

.midi-state {
  color: var(--color-neutral-600);
}

.rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2);
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-sm);
}

.row.missing {
  border-style: dashed;
}

.what {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  font-family: var(--font-mono);
}

.source {
  color: var(--color-primary-700);
  font-weight: var(--font-weight-semibold);
}

.missing-note {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--color-error-700);
}

.options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.opt {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.opt select {
  max-width: 150px;
  font: inherit;
}

.remove {
  margin-left: auto;
  padding: 2px;
  color: var(--color-neutral-600);
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.remove:hover {
  color: var(--color-error-700);
}

.remove:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}
</style>
