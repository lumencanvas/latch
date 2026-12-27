<script setup lang="ts">
/**
 * A node's ports: a handle on its edge for each, and beside it the port's name and type, shown while
 * it is hovered, the node is selected, or a wire is being made with it. Every node's, whether it has
 * a face of its own or BaseNode's, so none falls behind. The parent must be `position: relative`.
 */
import { computed, ref } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import { formatPortValue } from '@/utils/formatPortValue'
import { portHandleStyle, portLineClass, portSemanticLabel, portTypeColor, portTypeGlyph } from '@/utils/portMeta'

interface Port { id: string; type: string; label: string }
const props = withDefaults(defineProps<{
  nodeId: string
  inputs?: Port[]
  outputs?: Port[]
  selected?: boolean
  /** In rows down the side; around its middle (a node that is only a header); or all in one place. */
  layout?: 'rows' | 'centered' | 'stacked'
  /** Where the rows start, in pixels from the node's top. */
  headerOffset?: number
}>(), { inputs: () => [], outputs: () => [], layout: 'rows', headerOffset: 30 })

const runtime = useRuntimeStore()
const ui = useUIStore()

const sides = computed(() => [
  { name: 'input', type: 'target', position: Position.Left, at: 'left', ports: props.inputs },
  { name: 'output', type: 'source', position: Position.Right, at: 'right', ports: props.outputs },
] as const)
type Side = typeof sides.value[number]

const hovered = ref<string | null>(null)

/** The port of this side that a wire being made with the keyboard starts from, or would end at. */
function wired(side: Side): string | null {
  const wire = ui.wireDraft
  if (!wire) return null
  if (side.type === 'source') return wire.sourceId === props.nodeId ? wire.sourceHandle : null
  return wire.targetId === props.nodeId ? wire.targetHandle : null
}
const wiring = computed(() => !!ui.wireDraft && (ui.wireDraft.sourceId === props.nodeId || ui.wireDraft.targetId === props.nodeId))

/** What each output gives now, while the canvas shows values and the flow runs. */
const values = computed(() =>
  (ui.showPortValues && runtime.isRunning ? runtime.getNodeMetrics(props.nodeId)?.outputValues ?? {} : null))
const showsValue = (side: Side) => side.type === 'source' && !!values.value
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
        <Handle
          :id="port.id"
          :type="side.type"
          :position="side.position"
          :style="portHandleStyle(port.type)"
          class="port-handle"
          :class="[portLineClass(port.type), { [`wire-${side.type}-handle`]: wired(side) === port.id }]"
          :aria-label="`${port.label} ${side.name} (${portSemanticLabel(port.id, port.type)})`"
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

:deep(.port-handle) {
  width: var(--node-port-size, 10px) !important;
  height: var(--node-port-size, 10px) !important;
  border: 2px solid var(--color-neutral-0) !important;
  border-radius: 50% !important;
  position: absolute !important;
}

:deep(.port-handle:hover) {
  box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.1);
}

/* A type told without its colour (WCAG 1.4.1): dotted and dashed types are a ring in the type's
   colour, not a filled dot. Before the wiring glow, which wins. */
:deep(.port-handle.port-line-dotted) {
  background: var(--color-neutral-0) !important;
  border-color: var(--port-color, var(--color-neutral-400)) !important;
  border-style: dotted !important;
}

:deep(.port-handle.port-line-dashed) {
  background: var(--color-neutral-0) !important;
  border-color: var(--port-color, var(--color-neutral-400)) !important;
  border-style: dashed !important;
}

/* The two ends of a wire being made with the keyboard. */
:deep(.port-handle.wire-source-handle),
:deep(.port-handle.wire-target-handle) {
  border-color: var(--color-primary-400) !important;
  box-shadow: 0 0 0 3px var(--color-primary-400), 0 0 10px 3px var(--color-primary-400) !important;
  z-index: 20 !important;
}

:deep(.vue-flow__handle-left) {
  left: calc(var(--node-port-size, 10px) / -2) !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
}

:deep(.vue-flow__handle-right) {
  right: calc(var(--node-port-size, 10px) / -2) !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
}
</style>
