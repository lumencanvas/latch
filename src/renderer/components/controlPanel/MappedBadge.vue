<script setup lang="ts">
/**
 * What plays a Control Panel tile besides the pointer: its MIDI control or key. Pressing it opens the
 * mapping menu (ControlBindMenu), as a right-click on the control does.
 */
import { computed } from 'vue'
import { useBindingsStore } from '@/stores/bindings'
import { shortSource } from '@/services/input/bindings'

/** `controlId`: the tile is that one control; without it, the tile is the whole node. */
const props = defineProps<{ nodeId: string; controlId?: string; label: string }>()

const bindings = useBindingsStore()
const rows = computed(() => bindings.rows().filter(({ binding: b, missing }) =>
  !missing && b.nodeId === props.nodeId && (props.controlId === undefined || b.controlId === props.controlId)))
const first = computed(() => rows.value[0]?.binding)
const all = computed(() => rows.value.map((r) => `${r.control}: ${r.source}`).join('\n'))

function openMenu(e: MouseEvent): void {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  e.currentTarget!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }))
}
</script>

<template>
  <button
    v-if="first"
    type="button"
    class="mapped"
    :data-bind-node="nodeId"
    :data-bind-control="first.controlId"
    :data-bind-action="first.action ? '' : undefined"
    :title="all"
    :aria-label="`${label} is mapped. ${all.replace(/\n/g, '. ')}. Change it`"
    aria-haspopup="menu"
    @click="openMenu"
  >
    {{ shortSource(first.source) }}{{ rows.length > 1 ? ` +${rows.length - 1}` : '' }}
  </button>
</template>

<style scoped>
/* Beside the tile's name, no taller than its line. */
.mapped {
  flex-shrink: 0;
  margin: -2px 0;
  padding: 0 3px;
  font-family: var(--font-mono);
  font-size: 8px;
  line-height: 12px;
  color: #9ca3af;
  background: none;
  border: 1px solid #333;
  border-radius: 2px;
  cursor: pointer;
}

.mapped:hover {
  color: #fff;
  border-color: #666;
}

.mapped:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}
</style>
