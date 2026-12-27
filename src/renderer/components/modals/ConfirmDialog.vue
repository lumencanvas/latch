<script setup lang="ts">
/** Asks before something is deleted. The focus starts on Cancel; `actions` holds what to do instead. */
import { Trash2 } from '@lucide/vue'
import DialogFrame from './DialogFrame.vue'

defineProps<{ open: boolean; title: string; /** As the frame's: 1 when another dialog asks. */ layer?: 0 | 1 }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()
</script>

<template>
  <DialogFrame
    :open="open"
    :title="title"
    :icon="Trash2"
    :width="440"
    :layer="layer"
    role="alertdialog"
    small
    @close="emit('cancel')"
  >
    <slot />
    <template #actions>
      <slot name="actions" />
      <button
        type="button"
        class="btn btn-ghost"
        data-autofocus
        @click="emit('cancel')"
      >
        Cancel
      </button>
      <button
        type="button"
        class="btn btn-danger"
        @click="emit('confirm')"
      >
        Delete
      </button>
    </template>
  </DialogFrame>
</template>
