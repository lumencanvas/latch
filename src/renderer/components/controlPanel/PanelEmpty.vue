<script setup lang="ts">
/** A Control Panel with no tiles: what goes on it, or how to show them again when each is hidden. */
import { Sliders } from '@lucide/vue'
import PanelButton from './PanelButton.vue'

defineProps<{
  /** The flow has tiles, and each is hidden. */
  allHidden: boolean
  /** No editor to go to, and no layout to edit. */
  player: boolean
}>()
const emit = defineEmits<{ editor: [] }>()
</script>

<template>
  <div class="empty-state">
    <Sliders
      :size="48"
      class="empty-icon"
    />
    <h2>{{ allHidden ? 'Every tile is hidden' : 'No Controls in Flow' }}</h2>
    <template v-if="player" />
    <p v-else-if="allHidden">
      Edit Layout, then Add, shows them again.
    </p>
    <template v-else>
      <p>Control and monitor nodes appear here automatically. Add any of these in the editor:</p>
      <ul>
        <li>Slider, Knob, Trigger, XY Pad, LFO</li>
        <li>Keyboard, Synth, Wavetable, Envelope</li>
        <li>Monitor, Oscilloscope, Main Output</li>
      </ul>
      <p>Or expose any single control from a node's Properties panel (the crosshair button).</p>
      <PanelButton
        class="to-editor"
        label="Go to Editor"
        @click="emit('editor')"
      />
    </template>
  </div>
</template>

<style scoped>
.empty-state {
  text-align: center;
  padding: 48px;
  color: #666;
}

.empty-icon {
  margin: 0 auto 16px;
  opacity: 0.3;
}

h2 {
  font-family: var(--font-mono);
  font-size: 14px;
  text-transform: uppercase;
  color: #888;
  margin-bottom: 8px;
}

ul {
  list-style: none;
  padding: 0;
  margin: 16px 0;
}

li {
  padding: 4px 0;
  font-family: var(--font-mono);
  font-size: 11px;
}

.to-editor {
  margin: 16px auto 0;
}
</style>
