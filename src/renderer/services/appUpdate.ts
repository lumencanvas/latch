/**
 * A tab left open across a deploy. The new build replaced the files, so the parts of the app this
 * page hasn't loaded yet (a dialog, a node's code) are gone and loading one fails. Vite reports each
 * failure as `vite:preloadError`. Before saying "LATCH was updated", this asks the server which build
 * it serves now: the same failure offline is a connection problem, not an update.
 *
 * It never reloads by itself: the tab may hold unsaved work. Reloading is the person's choice.
 */

export type ChunkFailure = 'updated' | 'not-loaded'

/** The entry script (`<script type="module" src>`) in a page's HTML, as a full URL. */
export function entryScriptOf(html: string, base: string): string | null {
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/\btype\s*=\s*["']module["']/i.test(tag)) continue
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    if (src) return new URL(src, base).href
  }
  return null
}

/**
 * Whether the server now serves a different build than this page runs: true or false, or null
 * when it can't tell (offline, or no entry script to compare).
 */
export async function newerBuildServed(doc: Document = document, fetchPage: typeof fetch = fetch): Promise<boolean | null> {
  const mine = entryScriptOf(doc.head?.innerHTML ?? '', doc.baseURI)
  if (!mine) return null
  try {
    const res = await fetchPage(new URL('/', doc.baseURI).href, { cache: 'no-store' })
    if (!res.ok) return null
    const served = entryScriptOf(await res.text(), doc.baseURI)
    return served ? served !== mine : null
  } catch {
    return null
  }
}

/**
 * Call `onFailure` when part of the app fails to load: once with 'updated' if a newer build is
 * served, else once with 'not-loaded'. Failures that come together (a flow loading several nodes)
 * make one check. Returns a function that stops listening.
 */
export function onAppChunkFailure(
  onFailure: (kind: ChunkFailure) => void,
  check: () => Promise<boolean | null> = () => newerBuildServed(),
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  const told = new Set<ChunkFailure>()
  let checking = false
  const listener = () => {
    if (told.has('updated') || checking) return
    checking = true
    void check()
      .then((newer) => {
        const kind: ChunkFailure = newer ? 'updated' : 'not-loaded'
        if (told.has(kind)) return
        told.add(kind)
        onFailure(kind)
      })
      .finally(() => { checking = false })
  }
  target.addEventListener('vite:preloadError', listener)
  return () => target.removeEventListener('vite:preloadError', listener)
}
