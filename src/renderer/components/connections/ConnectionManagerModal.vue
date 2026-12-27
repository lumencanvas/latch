<script setup lang="ts">
/** The connections: a list, and the settings of the one picked or of a new one. */
import { computed, ref, useTemplateRef } from 'vue'
import { CircleAlert, CircleCheck, Loader2, Play, Plug, Trash2 } from '@lucide/vue'
import { useConnectionForm } from '@/composables/useConnectionForm'
import { useConnectionsStore } from '@/stores/connections'
import { useFlowsStore } from '@/stores/flows'
import { connectionUses } from '@/utils/connectionUses'
import ConfirmDialog from '@/components/modals/ConfirmDialog.vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import UnsavedDialog from '@/components/modals/UnsavedDialog.vue'
import ConnectionEditor from './ConnectionEditor.vue'
import ConnectionList from './ConnectionList.vue'
import ProtocolSelector from './ProtocolSelector.vue'

const store = useConnectionsStore()
const flows = useFlowsStore()
const form = useConnectionForm()
const frame = useTemplateRef('frame')

/** Where to go once the changes in the form are saved or given up. */
const leaving = ref<(() => void) | null>(null)
function leaveTo(next: () => void): void {
  if (form.changed) leaving.value = next
  else next()
}
function leave(saving: boolean): void {
  const next = leaving.value
  leaving.value = null
  if (saving) form.save()
  next?.()
}
const close = () => leaveTo(store.closeModal)
function pick(id: string): void {
  if (id !== store.selectedConnectionId) leaveTo(() => store.selectConnection(id))
}
function pickType(id: string): void {
  store.selectedProtocol = id
  void frame.value?.focusFirst()
}

const deleting = ref(false)
const uses = computed(() => connectionUses(flows.flows.flatMap((f) => f.nodes), form.id))
function remove(): void {
  deleting.value = false
  store.removeConnection(form.id)
  void frame.value?.focusFirst()
}
</script>

<template>
  <DialogFrame
    ref="frame"
    :open="store.modalOpen"
    title="Connections"
    :icon="Plug"
    :width="960"
    close-label="Close connections"
    bare
    style="height: 760px"
    @close="close"
  >
    <div class="panes">
      <ConnectionList
        class="list"
        :selected-id="store.selectedConnectionId"
        @select="pick"
        @create="leaveTo(() => store.startCreate())"
      />
      <div class="pane">
        <ConnectionEditor
          v-if="form.type"
          :form="form"
        />
        <ProtocolSelector
          v-else-if="store.isCreating"
          @select="pickType($event.id)"
        />
        <p
          v-else
          class="nothing"
        >
          {{ store.connections.length ? 'Pick a connection to change it, or add one.' : 'Add a connection to reach other apps, servers and devices.' }}
        </p>
      </div>
    </div>

    <ConfirmDialog
      :open="deleting"
      :title="`Delete “${form.name}”?`"
      :layer="1"
      @cancel="deleting = false"
      @confirm="remove"
    >
      {{ uses ? `${uses === 1 ? 'One node uses' : `${uses} nodes use`} it, and will need another.` : 'No node uses it.' }}
    </ConfirmDialog>
    <UnsavedDialog
      :open="!!leaving"
      :name="form.name"
      @save="leave(true)"
      @discard="leave(false)"
      @stay="leaving = null"
    />

    <template
      v-if="form.type"
      #actions
    >
      <button
        v-if="!form.isNew"
        type="button"
        class="btn btn-ghost"
        @click="deleting = true"
      >
        <Trash2 /> Delete
      </button>
      <p
        class="said"
        :class="{ failed: form.said && !form.said.ok }"
        role="status"
      >
        <template v-if="form.said">
          <component
            :is="form.said.ok ? CircleCheck : CircleAlert"
            :size="14"
            aria-hidden="true"
          />
          {{ form.said.text }}
        </template>
      </p>
      <button
        type="button"
        class="btn btn-secondary"
        :disabled="form.testing"
        @click="form.test()"
      >
        <Loader2
          v-if="form.testing"
          class="spin"
        />
        <Play v-else />
        {{ form.testing ? 'Testing…' : 'Test' }}
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="!form.isNew && !form.changed"
        @click="form.save()"
      >
        {{ form.isNew ? 'Create' : 'Save' }}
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

.list {
  flex: 0 0 280px;
  height: auto;
  border-right: 2px solid var(--color-neutral-800);
}

.pane {
  flex: 1;
  min-width: 0;
  padding: var(--space-4);
  overflow-y: auto;
}

.nothing {
  margin: var(--space-6) 0;
  color: var(--color-neutral-500);
  font-size: var(--font-size-sm);
  text-align: center;
}

.said {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  color: var(--color-success-700);
  font-size: var(--font-size-xs);
  overflow-wrap: anywhere;
}

.said.failed {
  color: var(--color-error-700);
}

.said > svg {
  flex-shrink: 0;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 800px) {
  .panes {
    flex-direction: column;
  }

  .list {
    flex: none;
    max-height: 35%;
    border-right: none;
    border-bottom: 2px solid var(--color-neutral-800);
  }

  .said {
    flex-basis: 100%;
    order: -1;
  }
}
</style>
