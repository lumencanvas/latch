<script setup lang="ts">
/**
 * The window a node's code is written in: the editor, help beside it, and whatever else its language
 * has to show (the default slot). Closing with changes asks about them. ⌘S / Ctrl+S saves and stays,
 * so code can be changed while the flow plays.
 */
import { ref } from 'vue'
import { CircleHelp, Code2, Undo2 } from '@lucide/vue'
import MonacoEditor from '@/components/editors/lazyMonacoEditor'
import DialogFrame from '@/components/modals/DialogFrame.vue'

const props = defineProps<{
  open: boolean
  /** The node's. */
  name: string
  language: 'glsl' | 'javascript'
  changed: boolean
  /** Why it can't be saved as it is. */
  error?: string | null
  /** Saves it, or says false when it can't be. */
  save: () => boolean
}>()
const code = defineModel<string>('code', { required: true })
const emit = defineEmits<{ close: []; revert: [] }>()

const showHelp = ref(false)
const asking = ref(false)

function close(): void {
  if (props.changed) asking.value = true
  else emit('close')
}
function discard(): void {
  asking.value = false
  emit('close')
}
function saveAndClose(): void {
  asking.value = false
  if (props.save()) emit('close')
}
function onKeydown(e: KeyboardEvent): void {
  if (e.key.toLowerCase() !== 's' || !(e.metaKey || e.ctrlKey)) return
  e.preventDefault()
  props.save()
}
</script>

<template>
  <DialogFrame
    :open="open"
    :title="`Edit “${name}”`"
    :icon="Code2"
    :width="1200"
    close-label="Close the editor"
    bare
    style="height: 860px"
    @close="close"
    @keydown="onKeydown"
  >
    <template #tools>
      <button
        type="button"
        class="btn btn-ghost btn-icon btn-sm"
        aria-label="Help"
        :aria-expanded="showHelp"
        @click="showHelp = !showHelp"
      >
        <CircleHelp />
      </button>
    </template>

    <div class="panes">
      <aside
        v-if="showHelp"
        class="help"
      >
        <slot name="help" />
      </aside>
      <div class="editor">
        <MonacoEditor
          v-model="code"
          :language="language"
          :label="`${name}'s code`"
          autofocus
        />
        <p
          v-if="error"
          class="error"
          role="status"
        >
          {{ error }}
        </p>
      </div>
      <slot />
    </div>

    <!-- In here, so it goes with the editor and leaves the focus to it. -->
    <DialogFrame
      :open="asking"
      title="Save your changes?"
      :icon="Code2"
      :width="440"
      :layer="1"
      role="alertdialog"
      persistent
      small
      @close="asking = false"
    >
      {{ error ? `“${name}” has an error, so your changes can't be saved yet: ${error}` : `“${name}” has changes that aren't saved.` }}
      <template #actions>
        <button
          type="button"
          class="btn btn-ghost"
          @click="discard"
        >
          Discard
        </button>
        <button
          type="button"
          class="btn btn-ghost"
          data-autofocus
          @click="asking = false"
        >
          Keep editing
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="!!error"
          @click="saveAndClose"
        >
          Save
        </button>
      </template>
    </DialogFrame>

    <template #actions>
      <button
        v-if="changed"
        type="button"
        class="btn btn-ghost revert"
        @click="emit('revert')"
      >
        <Undo2 /> Revert
      </button>
      <button
        type="button"
        class="btn btn-ghost"
        @click="close"
      >
        Close
      </button>
      <button
        type="button"
        class="btn btn-secondary"
        title="⌘S / Ctrl+S"
        :disabled="!changed || !!error"
        @click="save()"
      >
        Save
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="!changed || !!error"
        @click="saveAndClose"
      >
        Save &amp; close
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
.panes {
  display: flex;
  flex: 1;
  min-height: 0;
}

.editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  background: #1e1e1e; /* Monaco's own dark theme, for while it loads */
}

.editor > :first-child {
  flex: 1;
  min-height: 0;
}

.error {
  margin: 0;
  max-height: 96px;
  padding: var(--space-2) var(--space-3);
  overflow-y: auto;
  background: var(--color-error-700);
  color: var(--color-neutral-0);
  font-size: var(--font-size-xs);
  overflow-wrap: anywhere;
}

.help {
  flex: 0 0 280px;
  padding: var(--space-4);
  overflow-y: auto;
  border-right: 2px solid var(--color-neutral-800);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.help :deep(h3) {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.help :deep(p),
.help :deep(ul),
.help :deep(dl),
.help :deep(pre) {
  margin: 0 0 var(--space-4);
  padding: 0;
  list-style: none;
}

.help :deep(li),
.help :deep(dd) {
  margin: 0 0 var(--space-2);
}

.help :deep(code) {
  padding: 1px 4px;
  background: var(--color-neutral-100);
}

.help :deep(pre) {
  padding: var(--space-2);
  overflow-x: auto;
  background: var(--color-neutral-100);
  white-space: pre-wrap;
}

.revert {
  margin-right: auto;
}

@media (max-width: 800px) {
  .panes {
    flex-direction: column;
    overflow-y: auto;
  }

  .editor {
    flex: 1 0 260px;
  }

  .help {
    flex: none;
    max-height: 40%;
    border-right: none;
    border-bottom: 2px solid var(--color-neutral-800);
  }
}
</style>
