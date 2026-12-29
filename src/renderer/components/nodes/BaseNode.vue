<script setup lang="ts">
/** A node on the canvas, for every type without a face of its own. */
import { computed } from 'vue'
import type { NodeProps } from '@vue-flow/core'
import { useAgentStore } from '@/stores/agent'
import { categoryMeta } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import { getCategoryIcon } from '@/utils/categoryIcons'
import NodeConnectionStatus from '@/components/connections/NodeConnectionStatus.vue'
import NodeBody from './NodeBody.vue'
import NodeHeader from './NodeHeader.vue'
import NodePorts from './NodePorts.vue'
import NodeWarnings from './NodeWarnings.vue'
import { bodyPreview, hasTexture, nodeShape } from './nodeShape'
import { useNodeParts } from './useNodeParts'

const props = defineProps<NodeProps>()
const runtime = useRuntimeStore()
const agent = useAgentStore()

const { definition, controls, values, inputs, outputs, inlineControls, connections } = useNodeParts(props)

const label = computed<string>(() => props.data?.label ?? props.data?.nodeType ?? 'Node')
const color = computed(() => (definition.value && categoryMeta[definition.value.category]?.color) ?? 'var(--color-neutral-400)')
/** Why it last failed, until it runs again. */
const error = computed(() => runtime.getNodeMetrics(props.id)?.lastError ?? null)

// In its data, so it outlasts the component (which goes when it's off the screen), and can be undone.
const collapsed = computed(() => props.data?._collapsed === true)
const shape = computed(() => nodeShape(definition.value, controls.value))
const hasPreview = computed(() => !!definition.value && (hasTexture(definition.value) || !!bodyPreview(definition.value.id)))

const portCount = computed(() => Math.max(inputs.value.length, outputs.value.length, 1))
</script>

<template>
  <div
    class="base-node"
    :class="{
      selected,
      collapsed,
      'simple-node': shape === 'simple' && !collapsed,
      'compact-node': shape === 'compact' && !collapsed,
      'has-preview': hasPreview,
      'agent-touched': agent.touched.has(id),
      'has-error': !!error,
    }"
    :style="{ '--port-count': portCount, '--port-spacing': '20px' }"
  >
    <NodePorts
      :node-id="id"
      :inputs="inputs"
      :outputs="outputs"
      :selected="selected"
      :layout="collapsed ? 'stacked' : shape === 'simple' ? 'centered' : 'rows'"
      :header-offset="16"
    />

    <div class="node-content">
      <NodeHeader
        :node-id="id"
        :label="label"
        :definition="definition"
        :color="color"
        :error="error"
        :simple="shape === 'simple'"
        :collapsed="collapsed"
      />
      <template v-if="definition && !collapsed">
        <NodeConnectionStatus
          v-if="connections.length"
          :bindings="connections"
        />
        <NodeWarnings :definition="definition" />
        <div
          v-if="shape === 'compact'"
          class="compact-body"
          :style="{ background: color }"
        >
          <component
            :is="getCategoryIcon(definition.category)"
            :size="32"
            class="compact-icon"
          />
        </div>
        <NodeBody
          v-else-if="shape === 'full'"
          :node-id="id"
          :label="label"
          :data="data"
          :definition="definition"
          :controls="inlineControls"
          :values="values"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.base-node {
  position: relative;
  min-width: 100px;
  font-family: var(--font-mono);
  /* Dynamic min-height based on port count. The handle column starts 16px down
     and each slot is --port-spacing + a 2px gap, so past ~5 ports the old
     32px + n*20px under-sized the node and the last ports hung off its bottom. */
  min-height: max(
    calc(32px + (var(--port-count, 1) * var(--port-spacing, 20px))),
    calc(24px + (var(--port-count, 1) * (var(--port-spacing, 20px) + 2px)))
  );
  display: flex;
  flex-direction: column;
}

.base-node.has-preview {
  min-width: 160px;
}

/* The box that is seen: as tall as the node, so the ports line up with it. */
.node-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-default);
  box-shadow: 3px 3px 0 0 var(--color-neutral-300);
  transition: box-shadow var(--transition-fast), border-color var(--transition-fast);
  overflow: hidden;
}

.base-node.selected .node-content {
  border-color: var(--color-primary-400);
  box-shadow: 4px 4px 0 0 var(--color-primary-200);
}

.base-node.has-error .node-content {
  border-color: var(--color-error);
}

.base-node.has-error.selected .node-content {
  box-shadow: 4px 4px 0 0 var(--color-error);
}

.base-node:hover .node-content {
  box-shadow: 4px 4px 0 0 var(--color-neutral-400);
}

.base-node.simple-node .node-content {
  min-height: calc(32px + (var(--port-count, 1) - 1) * var(--port-spacing, 20px));
}

.base-node.compact-node {
  min-width: 80px;
}

.base-node.compact-node .node-content {
  /* Height based on port count like other nodes */
  min-height: calc(32px + var(--port-count, 1) * var(--port-spacing, 20px));
  display: flex;
  flex-direction: column;
}

.compact-body {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-2);
  min-height: 40px;
  margin: 0;
}

.compact-icon {
  color: white;
  opacity: 0.95;
  filter: drop-shadow(0 1px 2px rgba(0,0,0,0.2));
}

/* Collapsed, the ports stack on the header: room for them all would leave an empty box. */
.base-node.collapsed,
.base-node.collapsed .node-content {
  min-height: auto;
}

/* An agent just made or changed this node: a ring that fades. */
.base-node.agent-touched {
  animation: agent-touch 4s ease-out;
}

@keyframes agent-touch {
  0%, 30% { box-shadow: 0 0 0 3px var(--color-primary-400), 0 0 14px var(--color-primary-400); }
  100% { box-shadow: 0 0 0 0 transparent; }
}

@media (prefers-reduced-motion: reduce) {
  .base-node.agent-touched {
    animation: none;
    box-shadow: 0 0 0 3px var(--color-primary-400);
  }
}
</style>
