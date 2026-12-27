<script setup lang="ts">
/**
 * The Control Panel's bar in the app: LIVE, the scenes, and what changes the panel (Phone, Map, Edit
 * Layout). The app's header above it has the flow's name, Play and Stop and the Editor tab, so the bar
 * doesn't repeat them. The slot is for Edit Layout's Add menu.
 */
import { LayoutGrid, Piano, Settings } from '@lucide/vue'
import ScenesBar from '@/components/presets/ScenesBar.vue'
import LiveBadge from './LiveBadge.vue'
import PanelButton from './PanelButton.vue'
import PhoneRemote from './PhoneRemote.vue'

defineProps<{
  editMode: boolean
  /** The layout was made on a wider screen, and is packed again for this one. */
  reflowed: boolean
  /** There's something on the panel to map. */
  canMap: boolean
}>()
const mapping = defineModel<boolean>('mapping', { required: true })
const emit = defineEmits<{ edit: []; autoLayout: [] }>()
</script>

<template>
  <header class="cp-toolbar">
    <LiveBadge fps />
    <ScenesBar
      class="cp-scenes"
      :player="false"
    />
    <div class="header-right">
      <span
        v-if="reflowed"
        class="note reflow-note"
        title="This layout was made on a wider screen"
      >Re-packed for this screen</span>
      <PhoneRemote v-if="!editMode" />
      <span
        v-if="mapping"
        class="note map-hint"
      >Press a control, then move a knob or press a key</span>
      <PanelButton
        v-if="!editMode && canMap"
        :icon="Piano"
        :label="mapping ? 'Done' : 'Map'"
        :pressed="mapping"
        title="Map controls to a MIDI controller or to keys, one after another"
        @click="mapping = !mapping"
      />
      <slot />
      <PanelButton
        v-if="editMode || reflowed"
        :icon="LayoutGrid"
        label="Auto Layout"
        tone="green"
        :title="reflowed ? 'Re-pack and save the layout for this screen width' : 'Auto-arrange all controls'"
        @click="emit('autoLayout')"
      />
      <PanelButton
        :icon="Settings"
        :label="editMode ? 'Done' : 'Edit Layout'"
        :pressed="editMode"
        :title="reflowed && !editMode ? 'This layout was made on a wider screen and is shown re-packed; editing saves the re-packed layout for this width' : 'Move and resize tiles (keyboard: focus a tile, arrows move, Shift+arrows resize)'"
        @click="emit('edit')"
      />
    </div>
  </header>
</template>

<style scoped>
/* It wraps on a phone. */
.cp-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  padding: 6px 12px;
  background: #111;
  border-bottom: 1px solid #222;
  flex-shrink: 0;
}

.cp-toolbar .cp-scenes {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border-bottom: none;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.note {
  font-family: var(--font-mono);
  font-size: 10px;
  white-space: nowrap;
}

.reflow-note {
  color: #f59e0b;
}

.map-hint {
  color: #a78bfa;
}

@media (max-width: 520px) {
  .map-hint {
    display: none; /* each control says it can be pressed */
  }
}
</style>
