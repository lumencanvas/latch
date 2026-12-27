<script setup lang="ts">
/**
 * What a port's colour, line and sign say. The swatch is drawn as the port is: filled for a solid wire, a
 * ring for a dotted or dashed one, so its type doesn't go by colour alone (WCAG 1.4.1).
 */
import { dataTypeMeta, type DataType } from '@/stores/nodes'

const TYPES: DataType[] = ['trigger', 'number', 'string', 'boolean', 'audio', 'video', 'texture', 'array', 'data', 'any']
const types = TYPES.map((id) => ({ id, ...dataTypeMeta[id] }))
</script>

<template>
  <section class="legend">
    <h3 class="legend-title">
      Port types
    </h3>
    <ul>
      <li
        v-for="t in types"
        :key="t.id"
      >
        <span
          class="swatch"
          :style="t.lineStyle === 'solid' ? { background: t.color } : { border: `2px ${t.lineStyle} ${t.color}` }"
        />
        <span
          class="glyph"
          :style="{ color: t.color }"
        >{{ t.glyph }}</span>
        {{ t.label }}
      </li>
    </ul>
  </section>
</template>

<style scoped>
.legend {
  flex-shrink: 0;
  padding: var(--space-3);
  border-top: 1px solid var(--color-neutral-200);
  font-size: 10px;
  color: var(--color-neutral-600);
}

.legend-title {
  margin: 0 0 var(--space-2);
  font-size: inherit;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: 1px;
  color: var(--color-neutral-500);
}

ul {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.swatch {
  flex-shrink: 0;
  box-sizing: border-box;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.glyph {
  flex-shrink: 0;
  width: 10px;
  font-weight: var(--font-weight-bold);
  text-align: center;
}
</style>
