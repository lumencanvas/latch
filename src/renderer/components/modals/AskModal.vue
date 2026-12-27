<script setup lang="ts">
/** The dialog for `ask()`: a question from code that has no component of its own. */
import { MessageCircleQuestionMark } from '@lucide/vue'
import { openQuestion } from '@/services/ask'
import DialogFrame from './DialogFrame.vue'
</script>

<template>
  <DialogFrame
    :open="!!openQuestion"
    :title="openQuestion?.title ?? ''"
    :icon="MessageCircleQuestionMark"
    :width="480"
    :layer="1"
    role="alertdialog"
    small
    @close="openQuestion?.answer(false)"
  >
    {{ openQuestion?.text }}
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost"
        data-autofocus
        @click="openQuestion?.answer(false)"
      >
        Cancel
      </button>
      <button
        type="button"
        class="btn btn-primary"
        @click="openQuestion?.answer(true)"
      >
        {{ openQuestion?.yes }}
      </button>
    </template>
  </DialogFrame>
</template>
