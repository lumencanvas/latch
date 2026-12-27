<script setup lang="ts">
/** Asks about changes before they're left behind. It goes inside the dialog that asks it. */
import { Save } from '@lucide/vue'
import DialogFrame from './DialogFrame.vue'

defineProps<{
  open: boolean
  /** What has them. */
  name: string
  /** Why they can't be saved as they are. */
  error?: string | null
}>()
const emit = defineEmits<{ save: []; discard: []; stay: [] }>()
</script>

<template>
  <DialogFrame
    :open="open"
    title="Save your changes?"
    :icon="Save"
    :width="440"
    :layer="1"
    role="alertdialog"
    persistent
    small
    @close="emit('stay')"
  >
    {{ error ? `“${name}” has an error, so your changes can't be saved yet: ${error}` : `“${name}” has changes that aren't saved.` }}
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost"
        @click="emit('discard')"
      >
        Discard
      </button>
      <button
        type="button"
        class="btn btn-ghost"
        data-autofocus
        @click="emit('stay')"
      >
        Keep editing
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="!!error"
        @click="emit('save')"
      >
        Save
      </button>
    </template>
  </DialogFrame>
</template>
