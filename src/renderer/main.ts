/**
 * Entry: the editor, or the standalone player at /play (roadmap decision 8′). The player must not
 * load the editor's modules first: they open the library's storage, which the player never may.
 */
import { isPlayerPage } from './player/route'

if (isPlayerPage()) void import('./player/boot').then((m) => m.bootPlayer())
else void import('./appMain').then((m) => m.bootApp())
