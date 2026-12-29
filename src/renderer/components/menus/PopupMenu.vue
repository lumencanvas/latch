<script setup lang="ts">
/**
 * A menu, open while it has a place: a right-click's or a button's. The arrow keys move, and Escape,
 * Tab and a press elsewhere close it. It closes and hands the focus back before an item runs, so a
 * dialog the item opens hands it back to the same place.
 */
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import type { MenuItem, MenuPlace } from './menu'

const props = defineProps<{
  at: MenuPlace | null
  /** What it's for, to a screen reader. */
  label: string
  /** A line between each group; an empty one isn't shown. */
  groups: MenuItem[][]
}>()
const emit = defineEmits<{ close: [] }>()

const EDGE = 8
const shown = computed(() => props.groups.filter((g) => g.length))
const menu = useTemplateRef('menu')
const position = ref({ left: '0px', top: '0px' })

function close(giveBack = true): void {
  const from = props.at?.from
  emit('close')
  if (giveBack) from?.focus()
}
function pick(item: MenuItem): void {
  close()
  item.run()
}

function onKeydown(e: KeyboardEvent): void {
  const items = [...menu.value!.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  const i = items.indexOf(document.activeElement as HTMLElement)
  const to = ({ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 } as Record<string, number | undefined>)[e.key]
  if (to !== undefined) items.at(to % items.length)!.focus()
  else if (e.key === 'Escape' || e.key === 'Tab') close()
  else return
  e.preventDefault()
  e.stopPropagation()
}

function onPointerDown(e: PointerEvent): void {
  const on = e.target as Node
  if (menu.value?.contains(on) || (props.at?.toggles && props.at.from?.contains(on))) return
  close(false)
}

watch(() => props.at, async (at) => {
  document.removeEventListener('pointerdown', onPointerDown, true)
  if (!at) return
  document.addEventListener('pointerdown', onPointerDown, true)
  await nextTick()
  const el = menu.value
  if (!el) return
  const inside = (v: number, size: number, room: number) => `${Math.max(EDGE, Math.min(v, room - size - EDGE))}px`
  position.value = { left: inside(at.x, el.offsetWidth, window.innerWidth), top: inside(at.y, el.offsetHeight, window.innerHeight) }
  el.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
}, { immediate: true })
onUnmounted(() => document.removeEventListener('pointerdown', onPointerDown, true))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="at"
      ref="menu"
      class="popup-menu"
      role="menu"
      tabindex="-1"
      :aria-label="label"
      :style="position"
      @keydown="onKeydown"
      @contextmenu.prevent
    >
      <template
        v-for="(group, g) in shown"
        :key="g"
      >
        <div
          v-if="g"
          class="line"
          role="separator"
        />
        <button
          v-for="(item, i) in group"
          :key="i"
          type="button"
          role="menuitem"
          tabindex="-1"
          :class="{ danger: item.danger }"
          :title="item.title"
          @click="pick(item)"
        >
          <component
            :is="item.icon"
            v-if="item.icon"
            :size="14"
            aria-hidden="true"
          />
          {{ item.label }}
        </button>
      </template>
      <slot name="footer" />
    </div>
  </Teleport>
</template>

<style scoped>
.popup-menu {
  position: fixed;
  z-index: 10000;
  min-width: 180px;
  max-height: calc(100vh - 16px);
  padding: var(--space-1) 0;
  overflow-y: auto;
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 4px 4px 0 0 var(--color-neutral-800);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-800);
  -webkit-app-region: no-drag; /* it can lie over the header, which drags the window on the desktop */
}

button {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2) var(--space-3);
  background: none;
  border: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

button:hover,
button:focus-visible {
  background: var(--color-neutral-100);
}

button:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: -2px;
}

.danger {
  color: var(--color-error-600);
}

.line {
  height: 1px;
  margin: var(--space-1) 0;
  background: var(--color-neutral-200);
}
</style>
