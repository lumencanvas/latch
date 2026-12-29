<script setup lang="ts">
/**
 * Before a custom node is added: what it is, what it says it will use, and its code to read. Its code
 * isn't confined, so this is where someone else's is accepted or not.
 */
import { computed } from 'vue'
import { ShieldAlert } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import type { NodePackage } from '@/services/customNodes/packages'
import { formatBytes } from '@/utils/formatBytes'

const props = defineProps<{
  node: NodePackage | null
  /** What it's called now, if one with its id is here already. */
  replaces?: string
  /** The folder it's to be read from again as it's saved, if that's what was asked for. */
  linked?: string
  busy: boolean
  /** Why it couldn't be added. */
  error?: string
}>()
const emit = defineEmits<{ add: []; cancel: [] }>()

const about = computed(() => props.node?.checked)
const code = computed(() => props.node?.executor)
</script>

<template>
  <DialogFrame
    :open="node !== null"
    :title="`${replaces ? 'Replace' : 'Add'} ${replaces ?? about?.name}?`"
    :icon="ShieldAlert"
    :width="640"
    :layer="1"
    role="alertdialog"
    aria-describedby="review-node-warning"
    persistent
    small
    @close="busy || emit('cancel')"
  >
    <template v-if="node && about && code">
      <p class="about">
        <strong>{{ about.name }}</strong> {{ about.version }}<template v-if="about.description">
          · {{ about.description }}
        </template>
      </p>
      <p id="review-node-warning">
        <template v-if="code.wasm">
          It's {{ formatBytes(code.wasm.length) }} of WebAssembly, which can't be shown. It's confined: it gets
          its inputs and settings, gives back its outputs, and can't reach your flows or the network by itself.
        </template>
        <template v-else>
          Its code isn't confined: it can do anything LATCH can, such as read your flows and send them
          somewhere. Only add a node you wrote, or have read.
        </template>
      </p>
      <p v-if="linked">
        You're linking its folder, <strong>{{ linked }}</strong>. Whatever is saved there later runs too, without
        asking you again, so only link a folder that nobody else can change.
      </p>
      <template v-if="node.uses.length">
        <p>It says it will:</p>
        <ul>
          <li
            v-for="use in node.uses"
            :key="use"
          >
            {{ use }}
          </li>
        </ul>
      </template>
      <p v-if="node.elsewhere">
        It says it's for the desktop app, so it may not work here.
      </p>
      <template v-if="code.source !== undefined">
        <p class="file">
          {{ code.file }}
        </p>
        <pre
          class="code"
          tabindex="0"
          role="region"
          :aria-label="`The code of ${about.name}`"
        >{{ code.source }}</pre>
      </template>
      <p
        v-if="error"
        class="error"
        role="alert"
      >
        It can't be added: {{ error }}
      </p>
    </template>
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost"
        data-autofocus
        :disabled="busy"
        @click="emit('cancel')"
      >
        Cancel
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="busy"
        @click="emit('add')"
      >
        {{ replaces ? 'Replace it' : linked ? 'Link it' : 'Add it' }}
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
ul {
  margin: 0 0 var(--space-3);
  padding-left: var(--space-5);
  list-style: disc;
}

.file {
  margin-bottom: var(--space-1);
  font-weight: var(--font-weight-bold);
}

.code {
  max-height: 40vh;
  margin: 0;
  padding: var(--space-3);
  overflow: auto;
  border: 1px solid var(--color-neutral-200);
  background: var(--color-neutral-50);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  tab-size: 2;
}

.error {
  margin-top: var(--space-3);
  color: var(--color-error);
}
</style>
