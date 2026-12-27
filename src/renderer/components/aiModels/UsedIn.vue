<script setup lang="ts">
/** Which flows use a model; the nodes themselves are in its tooltip. */
import { computed } from 'vue'
import type { ModelUse } from '@/services/ai/modelInventory'

const props = defineProps<{ uses: readonly ModelUse[] }>()

const flows = computed(() => {
  const names = [...new Set(props.uses.map((u) => u.flowName))]
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ')
})
const nodes = computed(() => props.uses.map((u) => `${u.flowName}: ${u.label}`).join('\n'))
</script>

<template>
  <span :title="nodes">{{ uses.length ? `used in ${flows}` : 'no flow uses it' }}</span>
</template>
