<script setup lang="ts">
/** The Info tab: what a node is for, tips, and the nodes it works well with. */
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import PanelSection from './PanelSection.vue'

defineProps<{ info: NonNullable<NodeDefinition['info']> }>()
/** Show this type of node in the palette. */
const emit = defineEmits<{ find: [type: string] }>()

const nodes = useNodesStore()
</script>

<template>
  <div class="node-info-tab">
    <PanelSection title="Overview">
      <p class="info-overview">
        {{ info.overview }}
      </p>
    </PanelSection>
    <PanelSection
      v-if="info.tips?.length"
      title="Tips"
    >
      <ul class="info-tips">
        <li
          v-for="(tip, i) in info.tips"
          :key="i"
        >
          {{ tip }}
        </li>
      </ul>
    </PanelSection>
    <PanelSection
      v-if="info.pairsWith?.length"
      title="Works Well With"
    >
      <div class="info-pairs">
        <button
          v-for="id in info.pairsWith"
          :key="id"
          class="paired-node-chip"
          :title="nodes.getDefinition(id)?.description"
          @click="emit('find', id)"
        >
          {{ nodes.getDefinition(id)?.name ?? id }}
        </button>
      </div>
    </PanelSection>
  </div>
</template>

<style scoped>
.node-info-tab {
  flex: 1;
  overflow-y: auto;
}

.info-overview,
.info-tips li {
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  line-height: var(--line-height-relaxed);
}

.info-overview {
  margin: 0;
  padding: var(--space-3) var(--space-4);
}

.info-tips {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-3) var(--space-4) var(--space-3) var(--space-8);
}

.info-pairs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
}

.paired-node-chip {
  padding: var(--space-1) var(--space-2);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-primary-600);
  background: var(--color-primary-50);
  border: 1px solid var(--color-primary-200);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.paired-node-chip:hover {
  background: var(--color-primary-100);
  border-color: var(--color-primary-300);
}
</style>
