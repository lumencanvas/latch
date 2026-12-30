import type { Router } from 'vue-router'
import { useUIStore } from '@/stores/ui'

/**
 * A link to an example: `/?example=<id>` opens it as a new flow, which the tutorials' pages use. Only the
 * examples LATCH comes with, never a flow from the address. Once: the address goes back, so a reload
 * doesn't open another.
 */
export async function openLinkedExample(router: Router): Promise<void> {
  const { example, ...query } = router.currentRoute.value.query
  if (typeof example !== 'string' || !example) return
  await router.replace({ query })
  useUIStore().requestOpenSnippet(example)
}
