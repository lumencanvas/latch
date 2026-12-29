/** Start the phone's page of a phone remote: read the link, then load the panel. */
import { readFragment } from '@/services/remote/keys'
import { showProblem } from '@/player/problem'

export async function bootRemote(): Promise<void> {
  document.title = 'LATCH remote'
  // Another computer's link opened in this tab: start again with it.
  window.addEventListener('hashchange', () => location.reload())
  const secret = readFragment(location.hash)
  if (!secret) {
    showProblem('This link can’t be used', 'Part of it is missing, or it’s for another version of LATCH. On the computer, open the Control Panel, then Phone, and scan the code there.')
    return
  }
  const [{ createApp }, { createPinia }, { default: RemoteApp }] = await Promise.all([
    import('vue'),
    import('pinia'),
    import('./RemoteApp.vue'),
    import('../assets/styles/base.css'),
    import('../assets/styles/components.css'),
  ])
  createApp(RemoteApp, { secret }).use(createPinia()).mount('#app')
}
