<script setup lang="ts">
/** Makes or changes one of an HTTP connection's request templates. */
import { computed, ref, useId, watch } from 'vue'
import { Globe, Trash2 } from '@lucide/vue'
import type { HttpConnectionConfig, HttpEndpointTemplate, HttpTemplateParameter } from '@/services/connections/types'
import { headerRow, parameterRow, useHttpTemplateForm } from '@/composables/useHttpTemplateForm'
import ConfirmDialog from '@/components/modals/ConfirmDialog.vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import TemplateRows from './TemplateRows.vue'
import TemplateTest from './TemplateTest.vue'

const props = defineProps<{
  open: boolean
  connection?: HttpConnectionConfig
  /** The one to change; a new one without. */
  template?: HttpEndpointTemplate
}>()
const emit = defineEmits<{ close: []; save: [template: HttpEndpointTemplate]; delete: [id: string] }>()

const METHODS: HttpEndpointTemplate['method'][] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const TYPES: HttpTemplateParameter['type'][] = ['string', 'number', 'boolean', 'json']

const { form, load, toTemplate, test, testing, result } = useHttpTemplateForm()
const deleting = ref(false)
const isNew = computed(() => !props.template)
const id = useId()

watch(() => props.open, () => {
  deleting.value = false
  load(props.template) // on closing too: a test still running is dropped
}, { immediate: true })
</script>

<template>
  <DialogFrame
    :open="open"
    :title="isNew ? 'New template' : 'Edit template'"
    :icon="Globe"
    :width="640"
    close-label="Close template editor"
    persistent
    @close="emit('close')"
  >
    <div class="form">
      <div class="pair">
        <div class="input-wrapper name">
          <label
            class="input-label"
            :for="`${id}-name`"
          >Name</label>
          <input
            :id="`${id}-name`"
            v-model="form.name"
            type="text"
            class="input input-sm"
            data-autofocus
            placeholder="Get User, Create Order..."
          >
        </div>
        <div class="input-wrapper">
          <label
            class="input-label"
            :for="`${id}-method`"
          >Method</label>
          <select
            :id="`${id}-method`"
            v-model="form.method"
            class="input input-sm select"
          >
            <option
              v-for="m in METHODS"
              :key="m"
            >
              {{ m }}
            </option>
          </select>
        </div>
      </div>

      <div class="input-wrapper">
        <label
          class="input-label"
          :for="`${id}-path`"
        >Path</label>
        <input
          :id="`${id}-path`"
          v-model="form.path"
          type="text"
          class="input input-sm"
          :aria-describedby="`${id}-path-hint`"
          placeholder="/users/{{userId}}"
        >
        <span
          v-pre
          :id="`${id}-path-hint`"
          class="hint"
        >Use {{paramName}} for dynamic values, here, in headers and in the body</span>
      </div>

      <div class="input-wrapper">
        <label
          class="input-label"
          :for="`${id}-description`"
        >Description</label>
        <input
          :id="`${id}-description`"
          v-model="form.description"
          type="text"
          class="input input-sm"
          placeholder="Optional description..."
        >
      </div>

      <TemplateRows
        v-slot="{ row }"
        v-model="form.headers"
        title="Headers"
        what="header"
        empty="No custom headers"
        :make="headerRow"
      >
        <input
          v-model="row.name"
          type="text"
          class="input input-sm name"
          aria-label="Header name"
          placeholder="Header name"
        >
        <input
          v-model="row.value"
          type="text"
          class="input input-sm value"
          aria-label="Header value"
          placeholder="Value"
        >
      </TemplateRows>

      <div
        v-if="form.method !== 'GET'"
        class="input-wrapper"
      >
        <label
          class="input-label"
          :for="`${id}-body`"
        >Body</label>
        <textarea
          :id="`${id}-body`"
          v-model="form.bodyTemplate"
          class="input input-sm"
          rows="5"
          placeholder="{&quot;key&quot;: &quot;{{value}}&quot;}"
        />
      </div>

      <TemplateRows
        v-slot="{ row }"
        v-model="form.parameters"
        title="Parameters"
        what="parameter"
        empty="No parameters defined"
        :make="parameterRow"
      >
        <input
          v-model="row.name"
          type="text"
          class="input input-sm name"
          aria-label="Parameter name"
          placeholder="name"
        >
        <select
          v-model="row.type"
          class="input input-sm select"
          aria-label="Parameter type"
        >
          <option
            v-for="t in TYPES"
            :key="t"
          >
            {{ t }}
          </option>
        </select>
        <input
          v-model="row.own"
          type="text"
          class="input input-sm value"
          aria-label="Value when none is given"
          placeholder="default"
        >
        <label class="required">
          <input
            v-model="row.required"
            type="checkbox"
          >
          Required
        </label>
      </TemplateRows>

      <TemplateTest
        v-model:parameters="form.parameters"
        :testing="testing"
        :result="result"
        @run="test(connection)"
      />
    </div>

    <!-- In here, so it goes with the editor and leaves the focus to it. -->
    <ConfirmDialog
      :open="deleting"
      :title="`Delete “${template?.name}”?`"
      :layer="1"
      @cancel="deleting = false"
      @confirm="template && emit('delete', template.id)"
    >
      Nodes that use this template stop sending requests until you choose another.
    </ConfirmDialog>

    <template #actions>
      <button
        v-if="!isNew"
        type="button"
        class="btn btn-ghost delete"
        @click="deleting = true"
      >
        <Trash2 /> Delete
      </button>
      <button
        type="button"
        class="btn btn-ghost"
        @click="emit('close')"
      >
        Cancel
      </button>
      <button
        type="button"
        class="btn btn-primary"
        @click="emit('save', toTemplate())"
      >
        {{ isNew ? 'Create Template' : 'Save Changes' }}
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.input-wrapper {
  gap: var(--space-1);
}

.pair {
  display: flex;
  gap: var(--space-3);
}

.pair .name {
  flex: 1;
  min-width: 0;
}

.input {
  min-width: 0;
}

input.name {
  width: 150px;
}

input.value {
  flex: 1 1 100px;
}

.select {
  padding-right: 32px;
  background-position: right 8px center;
}

.hint {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.required {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}

.delete {
  margin-right: auto;
  color: var(--color-error-600);
}
</style>
