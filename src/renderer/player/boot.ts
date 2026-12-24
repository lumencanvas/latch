/**
 * Start the standalone player (roadmap decision 8′): read the flow from the URL fragment, scope
 * storage to it, and only then load the app code (which opens storage). Everything this file
 * imports statically must stay clear of the stores and the database.
 */
import { decodePayload, payloadHash, PayloadError } from '@/services/player/payload'
import { scopeStorageToFlow } from '@/services/storageScope'
import { prunePlayerStorage } from '@/services/player/prune'

export function showProblem(message: string): void {
  const root = document.getElementById('app') ?? document.body
  root.replaceChildren()
  const box = document.createElement('main')
  Object.assign(box.style, {
    position: 'fixed', inset: '0', display: 'grid', placeItems: 'center', padding: '24px',
    background: '#111', color: '#eee', font: '14px/1.5 ui-monospace, Menlo, monospace',
  })
  const text = document.createElement('div')
  text.style.maxWidth = '32rem'
  const h = document.createElement('h1')
  h.textContent = 'This link can’t be played'
  h.style.fontSize = '20px'
  const p = document.createElement('p')
  p.textContent = message
  const a = document.createElement('a')
  a.href = '/'
  a.textContent = 'Open LATCH'
  a.style.color = '#6cf'
  text.append(h, p, a)
  box.append(text)
  root.append(box)
}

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
    showProblem(e instanceof PayloadError ? e.message : 'This link could not be read.')
    return
  }
  const [{ createApp }, { createPinia }, { default: PlayerApp }, { useRustCoreIfAsked }] = await Promise.all([
    import('vue'),
    import('pinia'),
    import('./PlayerApp.vue'),
    import('@/engine/hybrid'),
    import('../assets/styles/base.css'),
    import('../assets/styles/components.css'),
  ])
  useRustCoreIfAsked()
  createApp(PlayerApp, { json }).use(createPinia()).mount('#app')
}
