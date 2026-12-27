<script setup lang="ts">
/**
 * A node's ports: a handle on its edge for each, and beside it the port's name and type, shown while
 * it is hovered, the node is selected, or a wire is being made with it. Every node's, whether it has
 * a face of its own or BaseNode's, so none falls behind. The parent must be `position: relative`.
 */
import { computed, ref } from 'vue'
import { useNodesStore } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import { formatPortValue } from '@/utils/formatPortValue'
import { portSemanticLabel, portTypeColor, portTypeGlyph } from '@/utils/portMeta'
import PortHandle from './PortHandle.vue'

interface Port { id: string; type: string; label: string }
const props = withDefaults(defineProps<{
  nodeId: string
  /** The type whose definition says what the ports are, unless `inputs` and `outputs` do. */
  nodeType?: string
  inputs?: Port[]
  outputs?: Port[]
  selected?: boolean
  /** In rows down the side; around its middle (a node that is only a header); or all in one place. */
  layout?: 'rows' | 'centered' | 'stacked'
  /** Where the rows start, in pixels from the node's top. */
  headerOffset?: number
}>(), { nodeType: undefined, inputs: undefined, outputs: undefined, layout: 'rows', headerOffset: 30 })

const runtime = useRuntimeStore()
const ui = useUIStore()

const definition = computed(() => (props.nodeType ? useNodesStore().getDefinition(props.nodeType) : undefined))
const sides = computed(() => [
  { name: 'input', at: 'left', ports: props.inputs ?? definition.value?.inputs ?? [] },
  { name: 'output', at: 'right', ports: props.outputs ?? definition.value?.outputs ?? [] },
] as const)

const hovered = ref<string | null>(null)

/** A wire is being made, with the keyboard, from or to this node. */
const wiring = computed(() => !!ui.wireDraft && (ui.wireDraft.sourceId === props.nodeId || ui.wireDraft.targetId === props.nodeId))

/** What each output gives now, while the canvas shows values and the flow runs. */
const values = computed(() =>
  (ui.showPortValues && runtime.isRunning ? runtime.getNodeMetrics(props.nodeId)?.outputValues ?? {} : null))
const showsValue = (side: { name: 'input' | 'output' }) => side.name === 'output' && !!values.value
</script>

<template>
  <div
    class="node-ports"
    :class="layout"
  >
    <div
      v-for="side in sides"
      :key="side.at"
      class="handles-column"
      :class="`handles-${side.at}`"
      :style="layout === 'rows' ? { paddingTop: `${headerOffset}px` } : undefined"
    >
      <div
        v-for="port in side.ports"
        :key="port.id"
        class="handle-slot"
        @mouseenter="hovered = `${side.name}:${port.id}`"
        @mouseleave="hovered = null"
      >
        <PortHandle
          :node-id="nodeId"
          :port="port"
          :side="side.name"
        />
        <div
          class="port-label"
          :class="[`port-label-${side.at}`, { visible: hovered === `${side.name}:${port.id}` || selected || wiring || showsValue(side) }]"
        >
          <span
            class="port-glyph"
            :style="{ color: portTypeColor(port.type) }"
            aria-hidden="true"
          >{{ portTypeGlyph(port.type) }}</span>
          <span class="label-text">{{ port.label }}</span>
          <span
            class="label-type"
            :style="{ color: portTypeColor(port.type) }"
          >{{ portSemanticLabel(port.id, port.type) }}</span>
          <span
            v-if="showsValue(side)"
            class="port-value"
          >{{ formatPortValue(values?.[port.id]) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Over the whole node, but only the ports themselves take the pointer. */
.node-ports {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.handles-column {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 2px;
  z-index: 10;
}

.handle-slot {
  position: relative;
  height: var(--port-spacing, 20px);
  display: flex;
  align-items: center;
  pointer-events: auto;
}

.centered .handles-column,
.stacked .handles-column {
  justify-content: center;
}

/* A collapsed node: every wire meets at its header, and no names. */
.stacked .handles-column {
  gap: 0;
}

.stacked .handle-slot {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  height: auto;
}

.stacked .port-label {
  display: none;
}

.handles-left {
  left: 0;
}

.handles-right {
  right: 0;
}

.port-label {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  font-size: 9px;
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-600);
  background: var(--color-neutral-0);
  padding: 2px 6px;
  border-radius: 3px;
  border: 1px solid var(--color-neutral-200);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
  z-index: 1000;
}

.port-label.visible {
  opacity: 1;
}

.port-label-left {
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
}

.port-label-right {
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
}

.label-text {
  color: var(--color-neutral-600);
}

.label-type {
  font-weight: var(--font-weight-bold);
  text-transform: lowercase;
  opacity: 0.85;
}

.port-value {
  font-family: var(--font-mono);
  font-weight: var(--font-weight-bold);
  color: var(--color-neutral-900);
  background: var(--color-primary-100, var(--color-neutral-100));
  border-radius: 3px;
  padding: 0 4px;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Monospace, so the symbols (#, ", ~, [ …) stay legible. */
.port-glyph {
  font-family: var(--font-mono);
  font-weight: var(--font-weight-bold);
  line-height: 1;
}
</style>
