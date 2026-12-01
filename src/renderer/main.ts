/**
 * Entry: the editor, or the standalone player at /play (roadmap decision 8′). The player must not
 * load the editor's modules first: they open the library's storage, which the player never may.
 */
import { isPlayerPage } from './player/route'

/** A part of the app didn't load (offline, or an old page after an update): say so, not a blank page. */
function failed(): void {
  const root = document.getElementById('app') ?? document.body
  root.textContent = 'LATCH could not load. Check your connection and reload the page.'
  root.setAttribute('style', 'padding:24px;font:14px/1.5 ui-monospace,monospace;color:#eee;background:#111;min-height:100vh')
}

if (isPlayerPage()) void import('./player/boot').then((m) => m.bootPlayer()).catch(failed)
else void import('./appMain').then((m) => m.bootApp()).catch(failed)
