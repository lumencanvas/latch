<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { AppWindow as AppIcon } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import type { AppSystem } from '@/services/exportApp'
import { exportApp, exportAppHere, type AppOffer, type AppWindow } from '@/composables/useExportApp'

/**
 * Export App, open while it has a flow: how its window shows, then where it goes (the system's own dialog).
 * In a browser it has a `plan`: which system it's for, and it's saved as a download.
 */
const props = defineProps<{ flow: ({ id: string; name: string } & AppOffer) | null }>()
const emit = defineEmits<{ close: [] }>()

const WINDOWS: { id: AppWindow; label: string; what: string }[] = [
  { id: 'window', label: 'In a window', what: 'F or a double click fills the screen.' },
  { id: 'fullscreen', label: 'Full screen', what: 'Escape leaves full screen.' },
  { id: 'kiosk', label: 'Kiosk', what: 'Full screen, and visitors can’t close it. Hold Ctrl+Shift+Q (⌘⇧Q on a Mac) for two seconds to leave.' },
]
const DOWNLOAD = 'https://github.com/lumencanvas/latch/releases/latest'
const shown = ref<AppWindow>('window')
const busy = ref(false)

const system = ref<AppSystem>('mac-arm64')
watch(() => props.flow?.plan, (plan) => {
  if (plan) system.value = (plan.choices.find((c) => c.system === plan.here) ?? plan.choices[0])?.system ?? plan.here
}, { immediate: true })
const choice = computed(() => props.flow?.plan?.choices.find((c) => c.system === system.value))
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`
/** How much of the player has arrived, in a browser. */
const come = ref(0)
const doing = computed(() => {
  if (!props.flow?.plan) return 'Exporting…'
  return come.value < 1 ? `Downloading ${Math.floor(come.value * 100)}%` : 'Making it…'
})

const close = () => { if (!busy.value) emit('close') }

async function start() {
  if (!props.flow) return
  busy.value = true
  come.value = 0
  try {
    const { id } = props.flow
    const made = choice.value ? await exportAppHere(id, shown.value, choice.value, (part) => { come.value = part }) : await exportApp(id, shown.value)
    if (made) emit('close')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <DialogFrame
    :open="flow !== null"
    title="Export App"
    :icon="AppIcon"
    :width="460"
    aria-describedby="export-app-desc"
    small
    @close="close"
  >
    <p id="export-app-desc">
      Makes “{{ flow?.name }}” an app of its own{{ flow?.plan ? '' : ', for computers like this one' }}. It plays the flow’s
      Main Output with nothing else installed, and takes along the files, custom nodes and
      connections the flow uses.
    </p>
    <p
      v-if="flow?.blocked"
      class="blocked"
      role="note"
    >
      <template v-if="flow.blocked === 'unreachable'">
        LATCH couldn’t reach the player an app is made from. Check your connection and try again, or
        make it in the
        <a
          :href="DOWNLOAD"
          target="_blank"
          rel="noopener"
        >LATCH desktop app</a>: <strong>Export flow file…</strong> takes this flow there.
      </template>
      <template v-else-if="flow.blocked === 'output'">
        This flow has nothing to show yet. Add a <strong>Main Output</strong> node, connect a picture
        to it, and try again.
      </template>
      <template v-else>
        This copy of LATCH came without its native player, which the app is made from.
        <a
          :href="DOWNLOAD"
          target="_blank"
          rel="noopener"
        >Download LATCH again</a> to get it.
      </template>
    </p>
    <fieldset
      v-if="flow?.plan"
      class="windows"
      :disabled="busy"
    >
      <legend>For</legend>
      <label
        v-for="c in flow.plan.choices"
        :key="c.system"
      >
        <input
          v-model="system"
          type="radio"
          name="export-app-system"
          :value="c.system"
        >
        <span>{{ c.label }}</span>
      </label>
    </fieldset>
    <fieldset
      v-if="!flow?.blocked"
      class="windows"
      :disabled="busy"
    >
      <legend>Show it</legend>
      <label
        v-for="w in WINDOWS"
        :key="w.id"
      >
        <input
          v-model="shown"
          type="radio"
          name="export-app-window"
          :value="w.id"
        >
        <span>
          {{ w.label }}
          <span class="what">{{ w.what }}</span>
        </span>
      </label>
    </fieldset>
    <p
      v-if="!flow?.blocked"
      class="what"
    >
      AI models aren’t in it: it downloads the ones it uses the first time it needs them.
    </p>
    <template v-if="flow?.plan">
      <p
        v-if="choice"
        class="what"
      >
        LATCH’s player downloads first: about {{ megabytes(choice.bytes) }}, kept for next time.
      </p>
      <p
        v-if="choice?.without.length"
        class="blocked"
        role="note"
      >
        These won’t run there: {{ choice.without.join(', ') }}.
      </p>
      <p
        v-if="flow.plan.tooNew.length"
        class="blocked"
        role="note"
      >
        These are newer than the released player, and won’t run in the app yet: {{ flow.plan.tooNew.join(', ') }}.
      </p>
    </template>
    <template #actions>
      <button
        class="btn btn-ghost"
        :disabled="busy"
        @click="close"
      >
        {{ flow?.blocked ? 'Close' : 'Cancel' }}
      </button>
      <button
        v-if="!flow?.blocked"
        class="btn btn-primary"
        data-autofocus
        :disabled="busy"
        @click="start"
      >
        {{ busy ? doing : flow?.plan ? 'Export' : 'Choose where…' }}
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
p {
  margin: 0;
}

.blocked {
  margin-top: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--color-neutral-300);
}

.windows {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: var(--space-3) 0;
  padding: var(--space-3);
  border: 1px solid var(--color-neutral-300);
}

.windows legend {
  padding: 0 var(--space-1);
  font-weight: var(--font-weight-bold);
}

.windows label {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  cursor: pointer;
}

.windows input {
  flex: none;
  margin: 2px 0 0 0;
}

.what {
  color: var(--color-neutral-600);
}

.windows .what {
  display: block;
}
</style>
