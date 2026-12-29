<script setup lang="ts">
import { ref } from 'vue'
import { AppWindow as AppIcon } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import { exportApp, type AppWindow, type NoApp } from '@/composables/useExportApp'

/** Export App, open while it has a flow: how its window shows, then where it goes (the system's own dialog). */
const props = defineProps<{ flow: { id: string; name: string; blocked?: NoApp | null } | null }>()
const emit = defineEmits<{ close: [] }>()

const WINDOWS: { id: AppWindow; label: string; what: string }[] = [
  { id: 'window', label: 'In a window', what: 'F or a double click fills the screen.' },
  { id: 'fullscreen', label: 'Full screen', what: 'Escape leaves full screen.' },
  { id: 'kiosk', label: 'Kiosk', what: 'Full screen, and visitors can’t close it. Hold Ctrl+Shift+Q (⌘⇧Q on a Mac) for two seconds to leave.' },
]
const DOWNLOAD = 'https://github.com/lumencanvas/latch/releases/latest'
const shown = ref<AppWindow>('window')
const busy = ref(false)

const close = () => { if (!busy.value) emit('close') }

async function start() {
  if (!props.flow) return
  busy.value = true
  try {
    if (await exportApp(props.flow.id, shown.value)) emit('close')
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
      Makes “{{ flow?.name }}” an app of its own, for computers like this one. It plays the flow’s
      Main Output with nothing else installed, and takes along the files, custom nodes and
      connections the flow uses.
    </p>
    <p
      v-if="flow?.blocked"
      class="blocked"
      role="note"
    >
      <template v-if="flow.blocked === 'browser'">
        A browser can’t make one: open this flow in the
        <a
          :href="DOWNLOAD"
          target="_blank"
          rel="noopener"
        >LATCH desktop app</a>
        (version 1.21 or later). <strong>Export flow file…</strong> takes it there. To share it from
        here, use <strong>Copy player link</strong>.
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
      v-if="!flow?.blocked"
      class="windows"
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
        {{ busy ? 'Exporting…' : 'Choose where…' }}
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
