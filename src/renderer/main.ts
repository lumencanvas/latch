/**
 * Entry: the editor, the standalone player at /play (roadmap decision 8′), or a phone remote at
 * /remote. Those two must not load the editor's modules first: they open the library's storage,
 * which neither ever may.
 */
import { isPlayerPage } from './player/route'
import { isRemotePage } from './remote/route'

/** A part of the app didn't load (offline, or an old page after an update): say so, not a blank page. */
function failed(why: unknown): void {
  console.error(why)
  const root = document.getElementById('app') ?? document.body
  root.textContent = 'LATCH could not load. Check your connection and reload the page.'
  root.setAttribute('style', 'padding:24px;font:14px/1.5 ui-monospace,monospace;color:#eee;background:#111;min-height:100vh')
}

if (isPlayerPage()) void import('./player/boot').then((m) => m.bootPlayer()).catch(failed)
else if (isRemotePage()) void import('./remote/boot').then((m) => m.bootRemote()).catch(failed)
else void import('./appMain').then((m) => m.bootApp()).catch(failed)
