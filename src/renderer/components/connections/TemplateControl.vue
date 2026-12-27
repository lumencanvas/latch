<script setup lang="ts">
/** A control that picks one of an HTTP connection's request templates, and edits them. */
import { computed, ref } from 'vue'
import { useConnectionsStore } from '@/stores/connections'
import type { HttpConnectionConfig, HttpEndpointTemplate } from '@/services/connections/types'
import HttpTemplateEditor from './HttpTemplateEditor.vue'
import TemplateSelect from './TemplateSelect.vue'

const props = defineProps<{ modelValue: string | undefined; connectionId: string; allowInline?: boolean; placeholder?: string }>()
const emit = defineEmits<{ 'update:modelValue': [id: string] }>()

const connections = useConnectionsStore()
const connection = computed(() => connections.connections.find((c) => c.id === props.connectionId) as HttpConnectionConfig | undefined)

/** The editor is open: on this template, or on a new one (null). */
const editing = ref<{ id: string | null } | null>(null)

function change(edit: (templates: HttpEndpointTemplate[]) => HttpEndpointTemplate[]): void {
  if (connection.value) {
    const templates = edit(connection.value.templates ?? [])
    connections.updateConnection(props.connectionId, { templates } as Partial<HttpConnectionConfig>)
  }
  editing.value = null
}
const save = (template: HttpEndpointTemplate) => change((all) => (
  all.some((t) => t.id === template.id) ? all.map((t) => (t.id === template.id ? template : t)) : [...all, template]))
const remove = (id: string) => change((all) => all.filter((t) => t.id !== id))
</script>

<template>
  <TemplateSelect
    :model-value="modelValue"
    :connection-id="connectionId"
    :allow-inline="allowInline"
    :placeholder="placeholder"
    @update:model-value="emit('update:modelValue', $event)"
    @edit-template="editing = { id: $event }"
    @add-template="editing = { id: null }"
  />
  <HttpTemplateEditor
    :visible="!!editing"
    :connection-id="connectionId"
    :template-id="editing?.id ?? null"
    @close="editing = null"
    @save="save"
    @delete="remove"
  />
</template>
