<script setup lang="ts">
/**
 * Audio Code's node: the shared code-node shell (the Function node's editor, disabled banner and
 * Enable button), which reads its title, ports and starter code from this node's definition.
 */
import type { NodeProps } from '@vue-flow/core'
import FunctionNode from '../../code/function/FunctionNode.vue'

const props = defineProps<NodeProps>()
</script>

<template>
  <FunctionNode v-bind="props" />
</template>
