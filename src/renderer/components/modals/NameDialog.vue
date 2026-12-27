<script setup lang="ts">
/** Asks for a name, ready to type over. Enter or the action's button gives it; a blank one can't be. */
import { nextTick, useTemplateRef, watch } from 'vue'
import { Pencil } from '@lucide/vue'
import DialogFrame from './DialogFrame.vue'

const props = defineProps<{
  open: boolean
  title: string
  /** What the field holds. */
  label: string
  action: string
  /** Bumped each time it's asked for, so asking again while it's open goes back to the name. */
  request?: number
}>()
const name = defineModel<string>('name', { required: true })
const emit = defineEmits<{ confirm: []; cancel: [] }>()

const input = useTemplateRef('input')
watch([() => props.open, () => props.request], async ([open]) => {
  if (!open) return
  await nextTick()
  input.value?.focus()
  input.value?.select()
})
const confirm = () => { if (name.value.trim()) emit('confirm') }
</script>

<template>
  <DialogFrame
    :open="open"
    :title="title"
    :icon="Pencil"
    :width="400"
    @close="emit('cancel')"
  >
    <input
      ref="input"
      v-model="name"
      type="text"
      class="input input-sm"
      :aria-label="label"
      :placeholder="label"
      data-autofocus
      @keydown.enter.prevent="confirm"
    >
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost"
        @click="emit('cancel')"
      >
        Cancel
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="!name.trim()"
        @click="confirm"
      >
        {{ action }}
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
.input {
  width: 100%;
}
</style>
