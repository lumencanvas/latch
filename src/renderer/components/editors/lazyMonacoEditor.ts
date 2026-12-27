/**
 * MonacoEditor, fetched when an editor window first opens: Monaco is over a megabyte, and a visitor
 * who writes no code never needs it.
 */
import { defineAsyncComponent, h } from 'vue'

const note = (text: string) => () => h('p', { class: 'editor-note', role: 'status', style: 'padding: var(--space-4); color: var(--color-neutral-400)' }, text)

export default defineAsyncComponent({
  loader: () => import('./MonacoEditor.vue'),
  delay: 200,
  loadingComponent: note('Loading the editor…'),
  errorComponent: note("The editor couldn't be loaded. Check the connection, then open it again."),
})
