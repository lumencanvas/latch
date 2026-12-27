<script setup lang="ts" generic="Row extends { key: number; name: string }">
/** A list in the template editor that rows are added to and removed from; the focus stays with it. */
import { nextTick, useTemplateRef } from 'vue'
import { Plus, Trash2 } from '@lucide/vue'

const props = defineProps<{
  title: string
  /** One of them, for the buttons' names. */
  what: string
  /** Shown when there are none. */
  empty: string
  make: () => Row
}>()
const rows = defineModel<Row[]>({ required: true })

const list = useTemplateRef('list')
const addButton = useTemplateRef('addButton')

async function add() {
  rows.value.push(props.make())
  await nextTick()
  list.value?.lastElementChild?.querySelector('input')?.focus()
}
function remove(index: number) {
  rows.value.splice(index, 1)
  addButton.value?.focus() // the button pressed is gone, and the dialog's keys with it
}
</script>

<template>
  <section>
    <div class="head">
      <h3>{{ title }}</h3>
      <button
        ref="addButton"
        type="button"
        class="btn btn-ghost btn-sm"
        :aria-label="`Add ${what}`"
        @click="add"
      >
        <Plus /> Add
      </button>
    </div>
    <p
      v-if="!rows.length"
      class="empty"
    >
      {{ empty }}
    </p>
    <ul
      v-else
      ref="list"
    >
      <li
        v-for="(row, index) in rows"
        :key="row.key"
      >
        <slot
          :row="row"
          :index="index"
        />
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm"
          :aria-label="`Remove ${what} ${row.name || index + 1}`"
          @click="remove(index)"
        >
          <Trash2 />
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

h3 {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.empty {
  margin: 0;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-500);
}

ul {
  margin: var(--space-1) 0 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
</style>
