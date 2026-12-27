<script setup lang="ts">
/** Writes a Function node's JavaScript. */
import { useNodeCode } from '@/composables/useNodeCode'
import { useUIStore } from '@/stores/ui'
import CodeDialog from '@/components/editors/CodeDialog.vue'

const ui = useUIStore()
const { name, draft, changed, save, revert } = useNodeCode(() => ui.codeEditorNodeId)

function saveCode(): boolean {
  save()
  return true
}

const EXAMPLE = `// Smooth a value
const last = getState('smooth', inputs.a);
const next = lerp(last, inputs.a, 0.1);
setState('smooth', next);
return next;`
</script>

<template>
  <CodeDialog
    v-model:code="draft"
    :open="ui.codeEditorOpen"
    :name="name"
    language="javascript"
    :changed="changed"
    :save="saveCode"
    @revert="revert"
    @close="ui.closeCodeEditor()"
  >
    <template #help>
      <h3>What it's given</h3>
      <ul>
        <li><code>inputs.a</code> to <code>inputs.d</code>: what's wired in</li>
        <li><code>time</code>: seconds since Play</li>
        <li><code>deltaTime</code>: seconds since the last frame</li>
        <li><code>frame</code>: the frame's number</li>
      </ul>
      <h3>What it remembers</h3>
      <ul>
        <li><code>getState('key', first)</code>: what was kept, or <code>first</code></li>
        <li><code>setState('key', value)</code>: kept until Stop</li>
      </ul>
      <h3>What it gives</h3>
      <ul>
        <li>What it returns goes out of <code>result</code></li>
        <li>To give an object, wrap it: <code>return { result: { x: 1 } }</code></li>
        <li>What it throws goes out of <code>error</code></li>
      </ul>
      <h3>Helpers</h3>
      <ul>
        <li><code>lerp(a, b, t)</code>: from <code>a</code> to <code>b</code> as <code>t</code> goes from 0 to 1</li>
        <li><code>clamp(v, min, max)</code>: kept between the two</li>
        <li><code>map(v, inMin, inMax, outMin, outMax)</code>: from one range to another</li>
      </ul>
      <h3>For example</h3>
      <pre>{{ EXAMPLE }}</pre>
    </template>
  </CodeDialog>
</template>
