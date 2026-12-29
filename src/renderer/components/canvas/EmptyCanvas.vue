<script setup lang="ts">
/** What an empty canvas offers: a few flows to start from, the examples, the full demo and the library. */
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { flowSnippets, REQUIREMENT_LABELS, STARTER_FLOW_IDS } from '@/data/flow-snippets'
import { nodeTypeColor } from '@/utils/nodeColor'
import FlowPreview from '@/components/preview/FlowPreview.vue'

const emit = defineEmits<{ start: [snippetId: string]; demo: [] }>()

const ui = useUIStore()
const nodes = useNodesStore()

/** `STARTER_FLOW_IDS` names them, in order (tests/unit/data/starter-flows.test.ts pins it). */
const starters = STARTER_FLOW_IDS.map((id) => flowSnippets.find((s) => s.id === id)).filter((s) => s !== undefined)

const colorOf = (nodeType: string) => nodeTypeColor(nodeType, (t) => nodes.getDefinition(t)?.category)
</script>

<template>
  <div class="empty-state canvas-empty-state">
    <h2 class="empty-title">
      Start from a template
    </h2>
    <p class="empty-hint">
      Pick a starter flow, or drag nodes from the sidebar to build your own.
    </p>
    <div class="starter-templates">
      <button
        v-for="starter in starters"
        :key="starter.id"
        class="starter-template"
        @click="emit('start', starter.id)"
      >
        <FlowPreview
          class="starter-thumb"
          :nodes="starter.nodes"
          :edges="starter.edges"
          :get-color="colorOf"
        />
        <span class="starter-name">{{ starter.name }}</span>
        <span
          class="starter-desc"
          :title="starter.description"
        >{{ starter.description }}</span>
        <span
          v-if="starter.requires?.length"
          class="starter-needs"
        >Needs: {{ starter.requires.map((r) => REQUIREMENT_LABELS[r]).join(' · ') }}</span>
      </button>
    </div>
    <div class="empty-actions">
      <button
        class="browse-examples"
        @click="ui.openNodeExplorer('snippets')"
      >
        Browse all {{ flowSnippets.length }} example flows →
      </button>
      <button
        class="open-starter-flow"
        @click="emit('demo')"
      >
        ✨ Open the full demo — live 3D, a playable synth, and hand tracking
      </button>
      <button
        class="browse-library"
        @click="ui.openNodeExplorer('nodes')"
      >
        Browse the node library
      </button>
    </div>
  </div>
</template>

<style scoped>
.empty-state {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  width: min(720px, 90vw);
  /* Taller than a phone's canvas: it scrolls, or its ends would be out of reach. */
  max-height: 100%;
  padding-block: var(--space-3);
  overflow-y: auto;
  text-align: center;
  color: var(--color-neutral-400);
  font-size: var(--font-size-base);
  /* The overlay itself stays click-through so empty canvas around the widget still
     pans; only the interactive controls below opt back into pointer events. */
  pointer-events: none;
}

.empty-title {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-600);
}

.empty-hint {
  margin: 0;
  font-size: var(--font-size-sm);
  /* neutral-600 (not the inherited neutral-400) so the first line a new user reads clears
     the WCAG AA 4.5:1 contrast floor on the light canvas. */
  color: var(--color-neutral-600);
}

.starter-templates {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
  width: 100%;
}

.starter-thumb {
  width: 100%;
  height: 48px;
  margin-bottom: var(--space-2);
  background: var(--color-neutral-50);
  border-radius: var(--radius-xs);
}

.starter-template {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-3);
  text-align: left;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
  cursor: pointer;
  pointer-events: auto;
  transition: border-color 0.1s, box-shadow 0.1s;
}

.starter-template:hover {
  border-color: var(--color-primary-400);
  box-shadow: 2px 2px 0 0 var(--color-neutral-200);
}

.starter-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-800);
}

.starter-desc {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
  line-height: 1.3;
  /* Long descriptions are cut (full text on hover) so the six cards stay one height. */
  display: -webkit-box;
  -webkit-line-clamp: 4;
  line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* Permission / hardware hint, so a camera or mic prompt is never a surprise. */
.starter-needs {
  margin-top: var(--space-1);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-600);
}

@media (max-width: 640px) {
  .starter-templates {
    grid-template-columns: repeat(2, 1fr);
  }
}

.browse-library {
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-size-sm);
  color: var(--color-primary-600);
  background: none;
  border: none;
  cursor: pointer;
  pointer-events: auto;
  text-decoration: underline;
}

.browse-library:hover {
  color: var(--color-primary-700);
}

.empty-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

.browse-examples {
  padding: 8px 16px;
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: #fff;
  background: var(--color-primary-600);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  pointer-events: auto;
}

.browse-examples:hover {
  background: var(--color-primary-700);
}

.open-starter-flow {
  padding: 8px 16px;
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: var(--color-primary-700);
  background: transparent;
  border: 1px solid var(--color-primary-600);
  border-radius: 6px;
  cursor: pointer;
  pointer-events: auto;
}

.open-starter-flow:hover {
  background: var(--color-primary-50);
}
</style>
