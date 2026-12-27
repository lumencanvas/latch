<script setup lang="ts">
/**
 * A node's controls on the Properties tab: its `ui` as NodeView draws it, or each control in turn.
 * Every edit is recorded for undo, a burst of them as one step.
 */
import { computed } from 'vue'
import type { Node } from '@vue-flow/core'
import { Check, Crosshair } from '@lucide/vue'
import { useControlPanelStore } from '@/stores/controlPanel'
import { useFlowsStore } from '@/stores/flows'
import type { ControlDefinition, NodeDefinition, WhenSchema } from '@/stores/nodes'
import { evaluateWhen } from '@/composables/useControlHelpers'
import { useFlowHistory } from '@/composables/useFlowHistory'
import type { SampleKind } from '@/services/assets/samples'
import PairDeviceButton from '@/registry/connectivity/PairDeviceButton.vue'
import ConnectionSelect from '@/components/connections/ConnectionSelect.vue'
import TemplateControl from '@/components/connections/TemplateControl.vue'
import AssetPickerControl from '@/components/controls/AssetPickerControl.vue'
import ControlRenderer from '@/components/controls/ControlRenderer.vue'
import NodeView from '@/components/controls/NodeView.vue'

const props = defineProps<{ node: Node; definition: NodeDefinition; controls: ControlDefinition[] }>()

const flows = useFlowsStore()
const controlPanel = useControlPanelStore()
const { recordParamEdit } = useFlowHistory()

/** The types ControlRenderer draws; the others have their own below. */
const PRIMITIVES = new Set(['number', 'slider', 'toggle', 'select', 'text', 'color', 'gradient', 'curve', 'vec2', 'vec3'])

const values = computed<Record<string, unknown>>(() =>
  Object.fromEntries(props.controls.map((c) => [c.id, props.node.data?.[c.id] ?? c.default])))

function update(id: string, value: unknown): void {
  const { data } = props.node
  recordParamEdit(props.node.id, `Change ${data?.label ?? data?.nodeType ?? 'node'}`, () => flows.updateNodeData(props.node.id, { [id]: value }))
}

const isShown = (c: ControlDefinition) => evaluateWhen(c.when ?? (c.props?.showWhen as WhenSchema | undefined), values.value)
const isExposed = (id: string) => controlPanel.isControlExposed(props.node.id, id)
function toggleExposed(c: ControlDefinition): void {
  if (isExposed(c.id)) controlPanel.unexposeControl(props.node.id, c.id)
  else controlPanel.exposeControl(props.node.id, c.id, c.label)
}

// Here rather than in the template, where a `|` in a cast reads as a Vue 2 filter to the linter.
const text = (id: string) => values.value[id] as string | undefined
const asset = (id: string) => (values.value[id] ?? null) as string | null
const prop = <T>(c: ControlDefinition, name: string) => c.props?.[name] as T | undefined
type AssetType = 'image' | 'video' | 'audio' | 'all'
const assetType = (c: ControlDefinition) => prop<AssetType>(c, 'assetType')
</script>

<template>
  <NodeView
    v-if="definition.ui"
    :node-id="node.id"
    :definition="definition"
    :values="values"
    surface="panel"
    class="controls-list"
    @update="update"
  />

  <div
    v-else
    class="controls-list"
  >
    <div
      v-for="control in controls"
      v-show="isShown(control)"
      :key="control.id"
      class="control-item"
      :class="{ exposed: isExposed(control.id) }"
      :data-bind-node="node.id"
      :data-bind-control="control.id"
    >
      <div class="control-header">
        <label class="control-label">{{ control.label }}</label>
        <button
          class="expose-btn"
          :class="{ active: isExposed(control.id) }"
          :aria-pressed="isExposed(control.id)"
          :aria-label="`${control.label} on the Control Panel`"
          :title="isExposed(control.id) ? 'Remove from Control Panel' : 'Expose to Control Panel'"
          @click="toggleExposed(control)"
        >
          <Check
            v-if="isExposed(control.id)"
            :size="12"
          />
          <Crosshair
            v-else
            :size="12"
          />
        </button>
      </div>

      <ControlRenderer
        v-if="PRIMITIVES.has(control.type)"
        :control="control"
        :model-value="values[control.id]"
        context="panel"
        @update="(v) => update(control.id, v)"
      />
      <ConnectionSelect
        v-else-if="control.type === 'connection'"
        :model-value="text(control.id)"
        :protocol="prop<string>(control, 'protocol') ?? 'websocket'"
        :placeholder="prop<string>(control, 'placeholder')"
        @update:model-value="update(control.id, $event)"
      />
      <TemplateControl
        v-else-if="control.type === 'template-select'"
        :model-value="text(control.id)"
        :connection-id="text(prop<string>(control, 'connectionControlId') ?? 'connectionId') ?? ''"
        :allow-inline="prop<boolean>(control, 'allowInline') ?? false"
        :placeholder="prop<string>(control, 'placeholder')"
        @update:model-value="update(control.id, $event)"
      />
      <AssetPickerControl
        v-else-if="control.type === 'asset-picker'"
        :model-value="asset(control.id)"
        :asset-type="assetType(control)"
        :samples="prop<SampleKind>(control, 'samples')"
        @update:model-value="update(control.id, $event)"
      />
      <!-- Code opens in its editor: here, only how it starts -->
      <div
        v-else-if="control.type === 'code'"
        class="control-code"
      >
        <span class="code-preview">{{ text(control.id)?.slice(0, 50) }}...</span>
      </div>
      <!-- Paired, rather than a device's raw id typed in -->
      <PairDeviceButton
        v-else-if="control.type === 'ble-pair'"
        :node-id="node.id"
        :node-type="definition.id"
        :label="definition.name"
        :bound="!!values[control.id]"
      />
    </div>
  </div>
</template>

<style scoped>
.controls-list {
  padding: var(--space-3) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.control-item {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  transition: background var(--transition-fast);
}

.control-item.exposed {
  background: var(--color-primary-50);
  border: 1px solid var(--color-primary-200);
}

.control-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.control-label {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-600);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.expose-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  color: var(--color-neutral-400);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.expose-btn:hover {
  background: var(--color-neutral-200);
  color: var(--color-neutral-600);
}

.expose-btn.active {
  background: var(--color-primary-500);
  border-color: var(--color-primary-500);
  color: white;
}

.expose-btn.active:hover {
  background: var(--color-primary-600);
  border-color: var(--color-primary-600);
}

.control-code {
  padding: var(--space-2);
  background: var(--color-neutral-800);
  border-radius: var(--radius-xs);
}

.code-preview {
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-300);
}
</style>
