/**
 * Start the standalone player (roadmap decision 8′): read the flow from the URL fragment, scope
 * storage to it, and only then load the app code (which opens storage). Everything this file
 * imports statically must stay clear of the stores and the database.
 */
import { decodePayload, payloadHash, PayloadError } from '@/services/player/payload'
import { scopeStorageToFlow } from '@/services/storageScope'
import { prunePlayerStorage } from '@/services/player/prune'
import { showProblem } from './problem'

export async function bootPlayer(): Promise<void> {
  document.title = 'LATCH player'
  // A different link pasted into this tab: start again with it (storage is per flow).
  window.addEventListener('hashchange', () => location.reload())
  const fragment = location.hash
  let json: string
  try {
    json = decodePayload(fragment)
    const name = scopeStorageToFlow(await payloadHash(fragment))
    void prunePlayerStorage(name).catch(() => {})
  } catch (e) {
    showProblem('This link can’t be played', e instanceof PayloadError ? e.message : 'This link could not be read.')
    return
  }
  const [{ createApp }, { createPinia }, { default: PlayerApp }, { installEngine }] = await Promise.all([
    import('vue'),
    import('pinia'),
    import('./PlayerApp.vue'),
    import('@/services/engine'),
    import('@/engine/hybrid'), // the Rust core, one of the engines to choose from
    import('../assets/styles/base.css'),
    import('../assets/styles/components.css'),
  ])
  installEngine('rust')
  createApp(PlayerApp, { json }).use(createPinia()).mount('#app')
}
