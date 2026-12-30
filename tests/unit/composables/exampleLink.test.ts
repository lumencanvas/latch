import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { openLinkedExample } from '@/composables/exampleLink'
import { useUIStore } from '@/stores/ui'

/** `/?example=<id>`: what the tutorials' pages link to. */
describe('a link to an example', () => {
  beforeEach(() => setActivePinia(createPinia()))
  const at = async (path: string) => {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<p />' } }] })
    await router.push(path)
    await openLinkedExample(router)
    return router.currentRoute.value.fullPath
  }

  it('opens it once, and keeps the rest of the address', async () => {
    expect(await at('/?example=tutorial-synth&engine=ts')).toBe('/?engine=ts')
    expect(useUIStore().openingSnippetId).toBe('tutorial-synth')
  })

  it('is nothing without one', async () => {
    expect(await at('/?engine=ts')).toBe('/?engine=ts')
    expect(useUIStore().openingSnippetId).toBeNull()
  })
})
