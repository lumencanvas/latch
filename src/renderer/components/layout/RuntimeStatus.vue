<script setup lang="ts">
/** Over the top of the canvas: the AI models the running flow is missing, and what's loading. */
import LoadingPill from './LoadingPill.vue'
import ModelPrompt from './ModelPrompt.vue'
</script>

<template>
  <div class="runtime-status">
    <ModelPrompt class="panel" />
    <LoadingPill class="panel" />
  </div>
</template>

<style scoped>
.runtime-status {
  position: fixed;
  top: calc(var(--header-height) + 44px);
  left: 50%;
  z-index: 900;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  max-width: min(440px, calc(100vw - 24px));
  transform: translateX(-50%);
  pointer-events: none;
}

.panel {
  border: 2px solid var(--color-neutral-800);
  background: var(--color-neutral-0);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18);
  font-family: var(--font-mono);
  pointer-events: auto;
}
</style>
